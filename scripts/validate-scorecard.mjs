#!/usr/bin/env node
/**
 * Assurance Depth — Deterministic scorecard validator, floor-gate enforcer,
 * strict NDA-safe benchmark payload stripper, and local batch portfolio summarizer.
 *
 * Runs 100% locally with zero network calls and zero external dependencies.
 *
 * Usage:
 *   node scripts/validate-scorecard.mjs --input scorecard.json [--write-benchmark benchmark.json]
 *   node scripts/validate-scorecard.mjs --batch scorecards.json [--write-benchmark batch-benchmark.json] [--write-portfolio portfolio.md]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUBRIC_PATH = path.resolve(__dirname, "..", "rubric.json");

export function loadRubric() {
  return JSON.parse(fs.readFileSync(RUBRIC_PATH, "utf8"));
}

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function assertIntInRange(value, min, max, fieldName) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid integer for '${fieldName}': expected ${min}..${max}, got ${JSON.stringify(value)}`);
  }
}

/**
 * Deterministically evaluate a raw scorecard against rubric.json:
 * - Validates all 6 dimension scores against their max_points.
 * - Recomputes total_score.
 * - Computes uncapped score-band level and enforces all hard floor gates (D1–D4).
 * - Preserves private fields on the returned local object while building a strictly stripped benchmark payload.
 */
export function evaluateScorecard(raw, rubric = loadRubric()) {
  if (!isPlainObject(raw)) {
    throw new Error("Scorecard must be a JSON object.");
  }

  const reportType = raw.report_type;
  if (!["soc2_type1", "soc2_type2", "unknown"].includes(reportType)) {
    throw new Error(`Invalid report_type '${reportType}'. Expected 'soc2_type1', 'soc2_type2', or 'unknown'.`);
  }

  const observationWindowDays = raw.observation_window_days ?? 0;
  assertIntInRange(observationWindowDays, 0, 1500, "observation_window_days");

  const criteria = Array.isArray(raw.criteria_in_scope) ? raw.criteria_in_scope : [];
  const validCriteria = criteria.filter((c) => rubric.allowed_criteria.includes(c));
  if (validCriteria.length === 0) {
    throw new Error(`criteria_in_scope must contain at least one of: ${rubric.allowed_criteria.join(", ")}`);
  }

  const vendorCategory = rubric.vendor_categories.includes(raw.vendor_category) ? raw.vendor_category : "other";

  if (!isPlainObject(raw.dimensions)) {
    throw new Error("Scorecard missing 'dimensions' object.");
  }

  const dimensions = {};
  let totalScore = 0;
  for (const dim of rubric.dimensions) {
    const score = raw.dimensions[dim.id];
    assertIntInRange(score, 0, dim.max_points, `dimensions.${dim.id}`);
    dimensions[dim.id] = score;
    totalScore += score;
  }

  if (!isPlainObject(raw.procedure_mix)) {
    throw new Error("Scorecard missing 'procedure_mix' object.");
  }
  const pm = raw.procedure_mix;
  assertIntInRange(pm.total_tests, 0, 5000, "procedure_mix.total_tests");
  assertIntInRange(pm.inquiry_only_pct, 0, 100, "procedure_mix.inquiry_only_pct");
  assertIntInRange(pm.screenshot_policy_pct, 0, 100, "procedure_mix.screenshot_policy_pct");
  assertIntInRange(pm.primary_log_pct, 0, 100, "procedure_mix.primary_log_pct");
  assertIntInRange(pm.obs_reperform_pct, 0, 100, "procedure_mix.obs_reperform_pct");
  assertIntInRange(pm.ipe_populations_verified, 0, 5, "procedure_mix.ipe_populations_verified");
  assertIntInRange(pm.exceptions_count, 0, 5000, "procedure_mix.exceptions_count");

  const pctSum = pm.inquiry_only_pct + pm.screenshot_policy_pct + pm.primary_log_pct + pm.obs_reperform_pct;
  if (pm.total_tests > 0 && (pctSum < 98 || pctSum > 102)) {
    throw new Error(`procedure_mix percentages must sum to ~100 (got ${pctSum}).`);
  }

  const activeFlags = new Set(Array.isArray(raw.flags) ? raw.flags : []);
  if (reportType === "soc2_type1") {
    activeFlags.add("type1_only");
  }
  if (raw.cc6_cc8_inquiry_or_screenshot_only === true) {
    activeFlags.add("cc6_cc8_inquiry_or_screenshot_only");
  }

  // Evaluate levels from highest (D4) to lowest (D1)
  const scoreOnlyLevel =
    rubric.levels.find((lvl) => totalScore >= lvl.min_score)?.level || "D1";

  let finalLevel = rubric.levels[rubric.levels.length - 1];
  const cappedReasons = [];

  for (const lvl of rubric.levels) {
    if (totalScore < lvl.min_score) {
      continue;
    }
    const blockers = [];
    if (lvl.requires_type2 && reportType !== "soc2_type2") {
      blockers.push("type1_only");
    }
    for (const flag of lvl.disallowed_flags || []) {
      if (activeFlags.has(flag) && !blockers.includes(flag)) {
        blockers.push(flag);
      }
    }
    for (const [dimId, minVal] of Object.entries(lvl.min_dimensions || {})) {
      if (dimensions[dimId] < minVal) {
        blockers.push(dimId);
      }
    }
    if (blockers.length === 0) {
      finalLevel = lvl;
      break;
    } else if (lvl.level === scoreOnlyLevel) {
      cappedReasons.push(...blockers);
    }
  }

  const uniqueCappedBy = [...new Set(cappedReasons)];

  const benchmarkPayload = {
    schema: rubric.benchmark_schema,
    rubric_version: rubric.rubric_version,
    report_type: reportType,
    observation_window_days: observationWindowDays,
    criteria_in_scope: [...new Set(validCriteria)],
    vendor_category: vendorCategory,
    depth_level: finalLevel.level,
    total_score: totalScore,
    capped_by: uniqueCappedBy,
    dimensions,
    procedure_mix: {
      total_tests: pm.total_tests,
      inquiry_only_pct: pm.inquiry_only_pct,
      screenshot_policy_pct: pm.screenshot_policy_pct,
      primary_log_pct: pm.primary_log_pct,
      obs_reperform_pct: pm.obs_reperform_pct,
      ipe_populations_verified: pm.ipe_populations_verified,
      exceptions_count: pm.exceptions_count,
    },
  };

  validateBenchmarkPayload(benchmarkPayload, rubric);

  return {
    local_scorecard: {
      vendor_label: typeof raw.vendor_label === "string" ? raw.vendor_label : undefined,
      source_file: typeof raw.source_file === "string" ? raw.source_file : undefined,
      depth_level: finalLevel.level,
      depth_label: finalLevel.label,
      uncapped_level: scoreOnlyLevel,
      total_score: totalScore,
      capped_by: uniqueCappedBy,
      report_type: reportType,
      observation_window_days: observationWindowDays,
      criteria_in_scope: [...new Set(validCriteria)],
      vendor_category: vendorCategory,
      dimensions,
      procedure_mix: benchmarkPayload.procedure_mix,
      red_flags: Array.isArray(raw.red_flags) ? raw.red_flags : [],
      follow_up_questions: Array.isArray(raw.follow_up_questions) ? raw.follow_up_questions : [],
    },
    benchmark_payload: benchmarkPayload,
  };
}

/**
 * Strict allowlist validator for outbound benchmark payloads.
 * Fails closed on ANY unknown/private field (e.g. vendor name, CPA firm, PDF quotes, file paths).
 */
export function validateBenchmarkPayload(payload, rubric = loadRubric()) {
  if (!isPlainObject(payload)) {
    throw new Error("Benchmark payload must be a plain object.");
  }
  const allowedTop = new Set(rubric.benchmark_submission_allowed_keys);
  for (const key of Object.keys(payload)) {
    if (!allowedTop.has(key)) {
      throw new Error(`Forbidden or unknown field in benchmark payload: '${key}'`);
    }
  }
  for (const key of allowedTop) {
    if (!(key in payload)) {
      throw new Error(`Missing required field in benchmark payload: '${key}'`);
    }
  }

  if (payload.schema !== rubric.benchmark_schema) {
    throw new Error(`Unexpected schema '${payload.schema}'.`);
  }
  if (payload.rubric_version !== rubric.rubric_version) {
    throw new Error(`Unexpected rubric_version '${payload.rubric_version}'.`);
  }
  if (!["soc2_type1", "soc2_type2", "unknown"].includes(payload.report_type)) {
    throw new Error(`Invalid report_type '${payload.report_type}'.`);
  }
  assertIntInRange(payload.observation_window_days, 0, 1500, "observation_window_days");
  if (!rubric.vendor_categories.includes(payload.vendor_category)) {
    throw new Error(`Invalid vendor_category '${payload.vendor_category}'.`);
  }
  if (!Array.isArray(payload.criteria_in_scope) || payload.criteria_in_scope.length === 0) {
    throw new Error("criteria_in_scope must be a non-empty array.");
  }
  for (const c of payload.criteria_in_scope) {
    if (!rubric.allowed_criteria.includes(c)) {
      throw new Error(`Invalid criterion '${c}' in criteria_in_scope.`);
    }
  }

  const validLevels = new Set(rubric.levels.map((l) => l.level));
  if (!validLevels.has(payload.depth_level)) {
    throw new Error(`Invalid depth_level '${payload.depth_level}'.`);
  }

  const allowedCapReasons = new Set([
    ...rubric.dimensions.map((d) => d.id),
    "type1_only",
    "cc6_cc8_inquiry_or_screenshot_only",
  ]);
  if (!Array.isArray(payload.capped_by)) {
    throw new Error("capped_by must be an array.");
  }
  for (const r of payload.capped_by) {
    if (!allowedCapReasons.has(r)) {
      throw new Error(`Invalid capped_by reason '${r}'.`);
    }
  }

  if (!isPlainObject(payload.dimensions)) {
    throw new Error("dimensions must be an object.");
  }
  const allowedDims = new Set(rubric.dimensions.map((d) => d.id));
  for (const k of Object.keys(payload.dimensions)) {
    if (!allowedDims.has(k)) {
      throw new Error(`Forbidden field in dimensions: '${k}'`);
    }
  }
  let sum = 0;
  for (const dim of rubric.dimensions) {
    assertIntInRange(payload.dimensions[dim.id], 0, dim.max_points, `dimensions.${dim.id}`);
    sum += payload.dimensions[dim.id];
  }
  if (payload.total_score !== sum) {
    throw new Error(`total_score (${payload.total_score}) does not match sum of dimensions (${sum}).`);
  }

  if (!isPlainObject(payload.procedure_mix)) {
    throw new Error("procedure_mix must be an object.");
  }
  const allowedPm = new Set(rubric.procedure_mix_allowed_keys);
  for (const k of Object.keys(payload.procedure_mix)) {
    if (!allowedPm.has(k)) {
      throw new Error(`Forbidden field in procedure_mix: '${k}'`);
    }
  }
  for (const k of allowedPm) {
    if (!(k in payload.procedure_mix)) {
      throw new Error(`Missing required field in procedure_mix: '${k}'`);
    }
  }
  const pm = payload.procedure_mix;
  assertIntInRange(pm.total_tests, 0, 5000, "procedure_mix.total_tests");
  assertIntInRange(pm.inquiry_only_pct, 0, 100, "procedure_mix.inquiry_only_pct");
  assertIntInRange(pm.screenshot_policy_pct, 0, 100, "procedure_mix.screenshot_policy_pct");
  assertIntInRange(pm.primary_log_pct, 0, 100, "procedure_mix.primary_log_pct");
  assertIntInRange(pm.obs_reperform_pct, 0, 100, "procedure_mix.obs_reperform_pct");
  assertIntInRange(pm.ipe_populations_verified, 0, 5, "procedure_mix.ipe_populations_verified");
  assertIntInRange(pm.exceptions_count, 0, 5000, "procedure_mix.exceptions_count");
  const pctSum = pm.inquiry_only_pct + pm.screenshot_policy_pct + pm.primary_log_pct + pm.obs_reperform_pct;
  if (pm.total_tests > 0 && (pctSum < 98 || pctSum > 102)) {
    throw new Error(`procedure_mix percentages must sum to ~100 (got ${pctSum}).`);
  }

  return true;
}

/**
 * Aggregate multiple validated local scorecards into a private local portfolio Markdown report.
 */
export function summarizePortfolio(evaluatedList, rubric = loadRubric()) {
  if (!Array.isArray(evaluatedList) || evaluatedList.length === 0) {
    throw new Error("Portfolio summary requires at least one evaluated scorecard.");
  }
  const counts = { D1: 0, D2: 0, D3: 0, D4: 0 };
  const scores = evaluatedList.map((e) => e.local_scorecard.total_score).sort((a, b) => a - b);
  for (const e of evaluatedList) {
    counts[e.local_scorecard.depth_level] += 1;
  }
  const avg = Math.round(scores.reduce((s, n) => s + n, 0) / scores.length);
  const median = scores[Math.floor(scores.length / 2)];

  const dimAvgs = {};
  for (const dim of rubric.dimensions) {
    const sum = evaluatedList.reduce((s, e) => s + e.local_scorecard.dimensions[dim.id], 0);
    dimAvgs[dim.id] = Number((sum / evaluatedList.length).toFixed(1));
  }

  const sortedByScore = evaluatedList
    .slice()
    .sort((a, b) => a.local_scorecard.total_score - b.local_scorecard.total_score);

  const lines = [
    "# Private Assurance Depth Portfolio Report (Local Only)",
    "",
    `- **Reports graded:** ${evaluatedList.length}`,
    `- **Average / Median score:** ${avg}/100 average · ${median}/100 median`,
    `- **Depth distribution:** D1: ${counts.D1} | D2: ${counts.D2} | D3: ${counts.D3} | D4: ${counts.D4}`,
    "",
    "## Dimension Averages",
    "| Dimension | Portfolio Avg | Max |",
    "|---|---:|---:|",
    ...rubric.dimensions.map((d) => `| ${d.name} | ${dimAvgs[d.id]} | ${d.max_points} |`),
    "",
    "## Vendor Triage Order (Lowest Depth First)",
    "| Vendor / File | Category | Depth | Score | Capped By | IPE (of 5) | Exceptions |",
    "|---|---|---|---:|---|---:|---:|",
    ...sortedByScore.map((e) => {
      const s = e.local_scorecard;
      const name = s.vendor_label || s.source_file || "Unnamed report";
      const cap = s.capped_by.length > 0 ? s.capped_by.join(", ") : "—";
      return `| ${name} | ${s.vendor_category} | **${s.depth_level}** | ${s.total_score}/100 | ${cap} | ${s.procedure_mix.ipe_populations_verified}/5 | ${s.procedure_mix.exceptions_count} |`;
    }),
    "",
    "_Generated 100% locally. Keep this file private; only stripped `assurance-depth.benchmark.v1` JSON is eligible for opt-in benchmarking._",
  ];

  return {
    stats: { count: evaluatedList.length, average_score: avg, median_score: median, counts, dimension_averages: dimAvgs },
    markdown: lines.join("\n"),
    benchmark_batch: evaluatedList.map((e) => e.benchmark_payload),
  };
}

// CLI entrypoint
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 ? args[i + 1] : null;
  };
  const inputPath = getArg("--input");
  const batchPath = getArg("--batch");
  const writeBenchmark = getArg("--write-benchmark");
  const writePortfolio = getArg("--write-portfolio");

  try {
    if (inputPath) {
      const raw = JSON.parse(fs.readFileSync(path.resolve(inputPath), "utf8"));
      const evaluated = evaluateScorecard(raw);
      if (writeBenchmark) {
        fs.writeFileSync(path.resolve(writeBenchmark), `${JSON.stringify(evaluated.benchmark_payload, null, 2)}\n`, "utf8");
      }
      process.stdout.write(`${JSON.stringify(evaluated, null, 2)}\n`);
    } else if (batchPath) {
      const rawList = JSON.parse(fs.readFileSync(path.resolve(batchPath), "utf8"));
      if (!Array.isArray(rawList)) {
        throw new Error("--batch input must be a JSON array of raw scorecards.");
      }
      const evaluatedList = rawList.map((item) => evaluateScorecard(item));
      const summary = summarizePortfolio(evaluatedList);
      if (writeBenchmark) {
        fs.writeFileSync(path.resolve(writeBenchmark), `${JSON.stringify(summary.benchmark_batch, null, 2)}\n`, "utf8");
      }
      if (writePortfolio) {
        fs.writeFileSync(path.resolve(writePortfolio), `${summary.markdown}\n`, "utf8");
      }
      process.stdout.write(`${JSON.stringify(summary.stats, null, 2)}\n`);
    } else {
      console.error(
        "Usage:\n  node scripts/validate-scorecard.mjs --input scorecard.json [--write-benchmark benchmark.json]\n  node scripts/validate-scorecard.mjs --batch scorecards.json [--write-benchmark batch-benchmark.json] [--write-portfolio portfolio.md]",
      );
      process.exit(1);
    }
  } catch (err) {
    console.error(`Validation error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
