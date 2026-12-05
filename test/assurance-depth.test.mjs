import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildSoc2Digest } from "../scripts/extract-soc2.mjs";
import {
  loadRubric,
  evaluateScorecard,
  validateBenchmarkPayload,
  summarizePortfolio,
} from "../scripts/validate-scorecard.mjs";
import { prepareBenchmarkRequest } from "../scripts/submit-benchmark.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");

test("rubric.json dimensions sum to exactly 100 and define D4..D1", () => {
  const rubric = loadRubric();
  const sum = rubric.dimensions.reduce((acc, d) => acc + d.max_points, 0);
  assert.equal(sum, 100);
  assert.equal(rubric.max_score, 100);
  assert.deepEqual(
    rubric.levels.map((l) => l.level),
    ["D4", "D3", "D2", "D1"],
  );
});

test("extract-soc2.mjs classifies D1 check-the-box fixture deterministically", () => {
  const digest = buildSoc2Digest(path.join(PKG_ROOT, "fixtures", "d1-mill-report.txt"));
  assert.equal(digest.metadata.report_type, "soc2_type2");
  assert.equal(digest.metadata.observation_window_days, 90);
  assert.deepEqual(digest.metadata.criteria_in_scope, ["security"]);

  const t = digest.section4_telemetry;
  assert.equal(t.total_tests, 7);
  assert.equal(t.obs_reperform_pct, 0);
  assert.equal(t.primary_log_pct, 0);
  assert.equal(t.cc6_cc8_inquiry_or_screenshot_only, true);
  assert.ok(t.grc_dashboard_mentions >= 3, `expected >=3 GRC mentions, got ${t.grc_dashboard_mentions}`);
  assert.equal(t.ipe_populations_verified, 0);
  assert.equal(t.exceptions_count, 0);
  assert.ok(t.no_occurrence_count >= 2, `expected >=2 no-occurrence hits, got ${t.no_occurrence_count}`);
  assert.equal(t.bypass_signals.backup_restore_executed, false);
  assert.equal(t.bypass_signals.change_mgmt_bypass_tested, false);
});

test("extract-soc2.mjs classifies D2 standard sampled fixture deterministically", () => {
  const digest = buildSoc2Digest(path.join(PKG_ROOT, "fixtures", "d2-standard-report.txt"));
  assert.equal(digest.metadata.report_type, "soc2_type2");
  assert.equal(digest.metadata.observation_window_days, 181);
  assert.deepEqual(digest.metadata.criteria_in_scope.sort(), ["availability", "security"]);

  const t = digest.section4_telemetry;
  assert.equal(t.total_tests, 6);
  assert.equal(t.cc6_cc8_inquiry_or_screenshot_only, false);
  assert.ok(t.ipe_populations_verified >= 1 && t.ipe_populations_verified <= 3);
  assert.equal(t.exceptions_count, 1);
  assert.equal(t.bypass_signals.cve_sla_and_pentest_tested, true);
  assert.equal(t.bypass_signals.backup_restore_executed, false);
});

test("extract-soc2.mjs classifies D4 verifiable full-population fixture deterministically", () => {
  const digest = buildSoc2Digest(path.join(PKG_ROOT, "fixtures", "d4-verifiable-report.txt"));
  assert.equal(digest.metadata.report_type, "soc2_type2");
  assert.equal(digest.metadata.observation_window_days, 365);
  assert.deepEqual(digest.metadata.criteria_in_scope.sort(), ["availability", "security"]);

  const t = digest.section4_telemetry;
  assert.equal(t.total_tests, 7);
  assert.equal(t.cc6_cc8_inquiry_or_screenshot_only, false);
  assert.ok(t.obs_reperform_pct >= 70, `expected >=70% obs/reperform, got ${t.obs_reperform_pct}`);
  assert.equal(t.ipe_populations_verified, 5);
  assert.equal(t.exceptions_count, 1);
  assert.equal(t.grc_dashboard_mentions, 0);
  assert.deepEqual(t.bypass_signals, {
    change_mgmt_bypass_tested: true,
    mfa_beyond_sso_tested: true,
    cve_sla_and_pentest_tested: true,
    backup_restore_executed: true,
    continuous_endpoint_posture_tested: true,
  });
});

test("evaluateScorecard enforces D1–D4 hard floor gates and records capped_by reasons", () => {
  const basePm = {
    total_tests: 40,
    inquiry_only_pct: 5,
    screenshot_policy_pct: 25,
    primary_log_pct: 30,
    obs_reperform_pct: 40,
    ipe_populations_verified: 4,
    exceptions_count: 1,
  };

  // 1. Type I report with high raw score -> capped to D1
  const type1 = evaluateScorecard({
    vendor_label: "SecretVendor Co",
    report_type: "soc2_type1",
    observation_window_days: 0,
    criteria_in_scope: ["security"],
    vendor_category: "devtools_infra",
    dimensions: {
      testing_depth: 22,
      population_completeness: 18,
      bypass_closure: 13,
      scoping_specificity: 12,
      negative_path_credibility: 12,
      governance_grounding: 9,
    },
    procedure_mix: basePm,
  });
  assert.equal(type1.local_scorecard.total_score, 86);
  assert.equal(type1.local_scorecard.depth_level, "D1");
  assert.ok(type1.local_scorecard.capped_by.includes("type1_only"));

  // 2. High total (76) but IPE < 12 -> capped from D3 to D2
  const cappedIpe = evaluateScorecard({
    report_type: "soc2_type2",
    observation_window_days: 365,
    criteria_in_scope: ["security"],
    vendor_category: "ai_llm",
    dimensions: {
      testing_depth: 18,
      population_completeness: 8,
      bypass_closure: 12,
      scoping_specificity: 14,
      negative_path_credibility: 14,
      governance_grounding: 10,
    },
    procedure_mix: basePm,
  });
  assert.equal(cappedIpe.local_scorecard.total_score, 76);
  assert.equal(cappedIpe.local_scorecard.uncapped_level, "D3");
  assert.equal(cappedIpe.local_scorecard.depth_level, "D2");
  assert.deepEqual(cappedIpe.local_scorecard.capped_by, ["population_completeness"]);

  // 3. Score >= 85 but bypass_closure < 12 -> capped from D4 to D3
  const cappedBypass = evaluateScorecard({
    report_type: "soc2_type2",
    observation_window_days: 365,
    criteria_in_scope: ["security", "availability"],
    vendor_category: "cloud_infra",
    dimensions: {
      testing_depth: 22,
      population_completeness: 18,
      bypass_closure: 9,
      scoping_specificity: 14,
      negative_path_credibility: 14,
      governance_grounding: 9,
    },
    procedure_mix: basePm,
  });
  assert.equal(cappedBypass.local_scorecard.total_score, 86);
  assert.equal(cappedBypass.local_scorecard.depth_level, "D3");
  assert.deepEqual(cappedBypass.local_scorecard.capped_by, ["bypass_closure"]);

  // 4. CC6/CC8 Inquiry/Screenshot-only flag -> capped to D1 regardless of score
  const weakCc6Cc8 = evaluateScorecard({
    report_type: "soc2_type2",
    observation_window_days: 180,
    criteria_in_scope: ["security"],
    vendor_category: "crm_sales",
    cc6_cc8_inquiry_or_screenshot_only: true,
    dimensions: {
      testing_depth: 10,
      population_completeness: 8,
      bypass_closure: 8,
      scoping_specificity: 12,
      negative_path_credibility: 10,
      governance_grounding: 9,
    },
    procedure_mix: basePm,
  });
  assert.equal(weakCc6Cc8.local_scorecard.total_score, 57);
  assert.equal(weakCc6Cc8.local_scorecard.depth_level, "D1");
  assert.ok(weakCc6Cc8.local_scorecard.capped_by.includes("cc6_cc8_inquiry_or_screenshot_only"));

  // 5. True D4 passes all floors cleanly
  const trueD4 = evaluateScorecard({
    report_type: "soc2_type2",
    observation_window_days: 365,
    criteria_in_scope: ["security", "availability"],
    vendor_category: "devtools_infra",
    dimensions: {
      testing_depth: 24,
      population_completeness: 19,
      bypass_closure: 14,
      scoping_specificity: 14,
      negative_path_credibility: 13,
      governance_grounding: 9,
    },
    procedure_mix: basePm,
  });
  assert.equal(trueD4.local_scorecard.total_score, 93);
  assert.equal(trueD4.local_scorecard.depth_level, "D4");
  assert.deepEqual(trueD4.local_scorecard.capped_by, []);
});

test("benchmark payload strictly strips private fields and rejects NDA leaks fail-closed", () => {
  const evaluated = evaluateScorecard({
    vendor_label: "Confidential Vendor Inc.",
    cpa_firm: "Private CPA LLP",
    source_file: "/Users/ciso/nda/confidential-vendor-2026.pdf",
    red_flags: ["Carved out analytics DB"],
    follow_up_questions: ["How is IPE verified?"],
    report_type: "soc2_type2",
    observation_window_days: 365,
    criteria_in_scope: ["security"],
    vendor_category: "fintech_payments",
    dimensions: {
      testing_depth: 16,
      population_completeness: 12,
      bypass_closure: 10,
      scoping_specificity: 12,
      negative_path_credibility: 11,
      governance_grounding: 9,
    },
    procedure_mix: {
      total_tests: 60,
      inquiry_only_pct: 10,
      screenshot_policy_pct: 30,
      primary_log_pct: 40,
      obs_reperform_pct: 20,
      ipe_populations_verified: 3,
      exceptions_count: 1,
    },
  });

  const serialized = JSON.stringify(evaluated.benchmark_payload);
  assert.equal(serialized.includes("Confidential Vendor"), false);
  assert.equal(serialized.includes("Private CPA"), false);
  assert.equal(serialized.includes("/Users/ciso"), false);
  assert.equal(serialized.includes("Carved out"), false);

  assert.equal(validateBenchmarkPayload(evaluated.benchmark_payload), true);

  // Injecting ANY private or unknown field must fail closed in both validator and submitter
  assert.throws(() =>
    validateBenchmarkPayload({
      ...evaluated.benchmark_payload,
      vendor_name: "Confidential Vendor Inc.",
    }),
  );
  assert.throws(() =>
    prepareBenchmarkRequest({
      ...evaluated.benchmark_payload,
      cpa_firm: "Private CPA LLP",
    }),
  );
  assert.throws(() =>
    validateBenchmarkPayload({
      ...evaluated.benchmark_payload,
      total_score: 99, // mismatched sum
    }),
  );
});

test("summarizePortfolio aggregates batch scores and orders lowest Depth first", () => {
  const pm = {
    total_tests: 20,
    inquiry_only_pct: 10,
    screenshot_policy_pct: 30,
    primary_log_pct: 30,
    obs_reperform_pct: 30,
    ipe_populations_verified: 3,
    exceptions_count: 0,
  };
  const a = evaluateScorecard({
    vendor_label: "StrongVendor",
    report_type: "soc2_type2",
    observation_window_days: 365,
    criteria_in_scope: ["security"],
    vendor_category: "devtools_infra",
    dimensions: {
      testing_depth: 22,
      population_completeness: 18,
      bypass_closure: 13,
      scoping_specificity: 14,
      negative_path_credibility: 13,
      governance_grounding: 9,
    },
    procedure_mix: pm,
  });
  const b = evaluateScorecard({
    vendor_label: "WeakVendor",
    report_type: "soc2_type2",
    observation_window_days: 90,
    criteria_in_scope: ["security"],
    vendor_category: "crm_sales",
    cc6_cc8_inquiry_or_screenshot_only: true,
    dimensions: {
      testing_depth: 5,
      population_completeness: 2,
      bypass_closure: 3,
      scoping_specificity: 4,
      negative_path_credibility: 4,
      governance_grounding: 4,
    },
    procedure_mix: { ...pm, ipe_populations_verified: 0 },
  });

  const summary = summarizePortfolio([a, b]);
  assert.equal(summary.stats.count, 2);
  assert.equal(summary.stats.counts.D4, 1);
  assert.equal(summary.stats.counts.D1, 1);
  assert.equal(summary.benchmark_batch.length, 2);
  assert.ok(summary.markdown.indexOf("WeakVendor") < summary.markdown.indexOf("StrongVendor"));
  // Batch benchmark submission must validate cleanly with zero vendor names
  const req = prepareBenchmarkRequest(summary.benchmark_batch);
  assert.equal(req.mode, "portfolio_batch");
  assert.equal(JSON.stringify(req).includes("WeakVendor"), false);
});

test("standalone mirror hygiene: zero npm deps, zero parent-repo imports, and grade.md synced to rubric.json", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);

  const rubric = loadRubric();
  const gradeMd = fs.readFileSync(path.join(PKG_ROOT, "grade.md"), "utf8");
  assert.ok(gradeMd.includes(rubric.benchmark_schema), "grade.md must reference canonical benchmark_schema");
  assert.ok(gradeMd.includes(rubric.rubric_version), "grade.md must reference canonical rubric_version");
  assert.ok(gradeMd.includes("https://assurancedepth.org/benchmark"), "grade.md must include web paste-in benchmark CTA");

  const scriptFiles = fs
    .readdirSync(path.join(PKG_ROOT, "scripts"))
    .map((f) => path.join(PKG_ROOT, "scripts", f));
  for (const file of scriptFiles) {
    const src = fs.readFileSync(file, "utf8");
    assert.equal(/\.\.\/\.\.\//.test(src), false, `Found parent-repo import in ${file}`);
    assert.equal(/from\s+["']@\//.test(src), false, `Found monorepo alias import in ${file}`);
  }
});

test("extract-soc2.mjs handles Big-4 TOC dot-leaders, DD Month YYYY dates, swapped Section I/II, and numbered controls", async () => {
  const { splitSoc2Sections, detectReportMetadata, analyzeSection4 } = await import(
    "../scripts/extract-soc2.mjs"
  );
  const sample = `
System and Organization Controls (SOC) 2 Type II Report
For the Period 01 August 2025 to 31 July 2026

Table of Contents
SECTION I - Management's Assertion ............................................ 1
SECTION II - Independent Service Auditor's Report ............................. 3
SECTION III - Description of the Platform System .............................. 8
SECTION IV - Description of Criteria, Controls, Tests and Results of Tests ... 41
SECTION V - Other Information Provided by Example Corp ....................... 188

SECTION I - Management's Assertion
We confirm controls operated throughout the period 01 August 2025 to 31 July 2026 based on the trust services criteria relevant to security, availability, and confidentiality set forth in TSP section 100, 2017 Trust Services Criteria for Security, Availability, Processing Integrity, Confidentiality, and Privacy.

SECTION II - Independent Service Auditor's Report
Opinion
In our opinion, in all material respects, the controls operated effectively throughout the period 01 August 2025 to 31 July 2026.

SECTION III - Description of the Platform System
Architecture and operations overview.

SECTION IV - Description of Criteria, Controls, Tests and Results of Tests
1. Personnel access requires two-factor authentication with a security key. CC6.1, CC6.6
Inquired of the Program Manager. No deviations noted.
Observed a user attempt to sign in with and without a valid security key. No deviations noted.
2. Critical access groups are reviewed periodically and inappropriate access is removed. CC6.2, CC6.3
Inspected the code configuration and determined tools generated complete and accurate critical access group listings. No deviations noted.
Inspected a sample of reviews. Deviations noted. For one (1) of fifty (50) critical access groups, the review exceeded the SLO.
Management's Response: Management acknowledges the delayed review.
3. Changes to production systems are tested and failed releases are blocked. CC7.1, CC8.1
Inspected applicable code for the release tool and determined a failed release candidate was automatically blocked for deployment. No deviations noted.
4. Restore tests are periodically performed to recover user data. A1.2
Inspected automated restore tests for production services. No deviations noted.

Criteria to Controls Mapping
CC6.1 -> 1

SECTION V - Other Information Provided by Example Corp
Unaudited supplemental info.
`;

  const sections = splitSoc2Sections(sample);
  assert.ok(sections.section4.includes("1. Personnel access"), "section4 must skip TOC dot-leader");
  assert.ok(!sections.section4.includes("Unaudited supplemental info"), "section4 must stop at Section V");

  const meta = detectReportMetadata(sample, sections);
  assert.equal(meta.report_type, "soc2_type2");
  assert.equal(meta.observation_window_days, 365);
  assert.equal(meta.period_start, "2025-08-01");
  assert.equal(meta.period_end, "2026-07-31");
  assert.equal(meta.opinion, "unqualified");
  assert.deepEqual(meta.criteria_in_scope, ["security", "availability", "confidentiality"]);

  const sec4 = analyzeSection4(sections.section4);
  assert.equal(sec4.total_tests, 4);
  assert.equal(sec4.exceptions_count, 1);
  assert.equal(sec4.ipe_populations_verified, 1);
  assert.equal(sec4.bypass_signals.mfa_beyond_sso_tested, true);
  assert.equal(sec4.bypass_signals.change_mgmt_bypass_tested, true);
  assert.equal(sec4.bypass_signals.backup_restore_executed, true);
});

test("extract-soc2.mjs handles Sensiba/Drata numbered sections, 2-dot TOCs, inline section 4 prose, CC1.1.1 rows, and exception dedupe", async () => {
  const { splitSoc2Sections, detectReportMetadata, analyzeSection4 } = await import(
    "../scripts/extract-soc2.mjs"
  );
  const sample = `
SYSTEM AND ORGANIZATION CONTROLS (SOC) 2 TYPE 2
For the period April 23, 2025 to April 22, 2026

Table of Contents
1. Independent Service Auditors' Report......................................... 1
2. Assertion of Example Management ............................................. 5
3. Description of the Example Platform .......................................... 7
4. Description of Criteria, Controls, Tests and Results of Tests .. 27
5. Other Information Provided by Management .......................... 89

1. Independent Service Auditors' Report
We have examined controls based on the trust services criteria relevant to Security, Availability,
Confidentiality, Privacy, and
Processing Integrity (applicable trust services criteria) set forth in TSP section 100.
Tests of controls are described in
section 4.
Opinion
In our opinion, in all material respects, the controls operated effectively throughout the period April 23, 2025 to April 22, 2026.

2. Assertion of Example Management
Management confirms controls operated throughout the period April 23, 2025 to April 22, 2026.

3. Description of the Example Platform
Continuous compliance monitoring is performed through Drata.

4. Description of Criteria, Controls, Tests and Results of Tests
CC1.1.1 Inspected the Code of Conduct and acknowledgements for a sample of new hires. No exceptions noted.
CC6.1.2 Inspected system configurations to determine that MFA was required. No exceptions noted.
CC7.1.2 Inspected the annual penetration test performed on production and remediated within SLAs. No exceptions noted.
CC8.1.4 Inspected the change tickets for a sample of changes. No exceptions noted.
CC3.2.4 Inspected the annual vendor review. Exception noted: For 2 out of 5 critical vendors, evidence of vendor review was not available. Please see management's response in Section 5
CC9.2.1 Inspected the annual vendor review. Exception noted: For 2 out of 5 critical vendors, evidence of vendor review was not available. Please see management's response in Section 5

5. Other Information Provided by Management
Management's Response to Exceptions Noted.
`;

  const sections = splitSoc2Sections(sample);
  assert.ok(sections.section4.includes("CC1.1.1"), "section4 must skip 2-dot TOC and lowercase 'section 4.' in Opinion");
  assert.ok(!sections.section4.includes("Management's Response to Exceptions Noted"), "section4 must stop at Section 5");

  const meta = detectReportMetadata(sample, sections);
  assert.equal(meta.report_type, "soc2_type2");
  assert.equal(meta.observation_window_days, 365);
  assert.equal(meta.opinion, "unqualified");
  assert.deepEqual(meta.criteria_in_scope, [
    "security",
    "availability",
    "processing_integrity",
    "confidentiality",
    "privacy",
  ]);

  const sec4 = analyzeSection4(sections.section4);
  assert.equal(sec4.total_tests, 6);
  assert.equal(sec4.unique_tests, 5);
  assert.equal(sec4.exceptions_count, 1, "identical repeated exception across criteria rows must deduplicate to 1");
  assert.equal(sec4.sampled_tests_count, 2);
  assert.equal(sec4.sample_sizes_disclosed_count, 0);
  assert.equal(sec4.bypass_signals.cve_sla_and_pentest_tested, true);
});

test("render-label.mjs renders Assurance Facts SVG, Polar SVG, and HTML with XML escaping and benchmark gating", async () => {
  const { renderAssuranceFactsSvg, renderPolarSvg, renderComparisonHtml } = await import(
    "../scripts/render-label.mjs"
  );

  const rawScorecard = {
    vendor_label: "Acme <Prod> & Co",
    report_type: "soc2_type2",
    observation_window_days: 365,
    criteria_in_scope: ["security", "availability", "confidentiality", "privacy"],
    vendor_category: "productivity_collab",
    dimensions: {
      testing_depth: 19,
      population_completeness: 10,
      bypass_closure: 12,
      scoping_specificity: 13,
      negative_path_credibility: 12,
      governance_grounding: 9,
    },
    procedure_mix: {
      total_tests: 147,
      inquiry_only_pct: 0,
      screenshot_policy_pct: 37,
      primary_log_pct: 35,
      obs_reperform_pct: 28,
      ipe_populations_verified: 2,
      exceptions_count: 6,
    },
  };

  // Local scorecard mode: preserves XML-escaped vendor title, enforces D3 -> D2 cap, omits fake benchmarks
  const svgLocked = renderAssuranceFactsSvg(rawScorecard, {
    theme: "light",
    benchmark: {
      aggregates: {
        total_reports: 2,
        overall_unlock_threshold: 25,
        overall_unlocked: false,
      },
    },
  });
  assert.match(svgLocked, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svgLocked, /Acme &lt;Prod&gt; &amp; Co/);
  assert.match(svgLocked, /Capped D3 → D2/);
  assert.match(svgLocked, /Founding pool: 2\/25 reports/);
  assert.doesNotMatch(svgLocked, /P25–P75/);

  // Anonymous flag must omit vendor_label
  const svgAnon = renderAssuranceFactsSvg(rawScorecard, { anonymous: true });
  assert.doesNotMatch(svgAnon, /Acme/);

  // Unlocked live benchmark lights up P25-P75 band, median tick, and percentiles
  const unlockedBench = {
    aggregates: {
      total_reports: 42,
      overall_unlock_threshold: 25,
      overall_unlocked: true,
      overall_median_score: 54,
      dimension_medians: {
        testing_depth: 13,
        population_completeness: 6,
        bypass_closure: 7,
        scoping_specificity: 11,
        negative_path_credibility: 9,
        governance_grounding: 8,
      },
      dimension_p25: {
        testing_depth: 10,
        population_completeness: 3,
        bypass_closure: 5,
        scoping_specificity: 8,
        negative_path_credibility: 6,
        governance_grounding: 6,
      },
      dimension_p75: {
        testing_depth: 17,
        population_completeness: 10,
        bypass_closure: 10,
        scoping_specificity: 13,
        negative_path_credibility: 12,
        governance_grounding: 9,
      },
    },
    placement: {
      score_percentile_overall: 82,
      dimension_percentiles: {
        testing_depth: 88,
        population_completeness: 72,
        bypass_closure: 86,
        scoping_specificity: 84,
        negative_path_credibility: 82,
        governance_grounding: 90,
      },
    },
  };

  const svgUnlocked = renderAssuranceFactsSvg(rawScorecard, {
    theme: "dark",
    benchmark: unlockedBench,
  });
  assert.match(svgUnlocked, /82nd %ile \(vs\. P50: 54\)/);
  assert.match(svgUnlocked, /P25–P75/);
  assert.match(svgUnlocked, /Median/);

  const polarUnlocked = renderPolarSvg(rawScorecard, { benchmark: unlockedBench });
  assert.match(polarUnlocked, /stroke-dasharray="4 3"/);

  const html = renderComparisonHtml(rawScorecard, { anonymous: true, benchmark: unlockedBench });
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /Polar \/ Radar Profile/);
  assert.doesNotMatch(html, /Acme/);
});
