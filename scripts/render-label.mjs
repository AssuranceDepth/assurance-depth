#!/usr/bin/env node
/**
 * Assurance Depth — Local Zero-Dependency Assurance Facts Card Renderer.
 *
 * Renders the standardized Assurance Facts Nutrition Label (Tufte bullet bars,
 * D3/D4 hard floor gate notches, Section 4 evidence mix, and key audit facts)
 * and optional Polar/Radar Profile as standalone SVGs or a self-contained HTML
 * report — 100% locally with zero network calls and zero external dependencies.
 *
 * Usage:
 *   node scripts/render-label.mjs <benchmark-or-scorecard.json> --out ./assurance-facts.svg
 *   node scripts/render-label.mjs <scorecard.json> --html ./assurance-facts.html --polar ./polar.svg
 *   node scripts/render-label.mjs <benchmark.json> --benchmark ./benchmark-res.json --theme light --out ./card.svg
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateScorecard,
  loadRubric,
  validateBenchmarkPayload,
} from "./validate-scorecard.mjs";

const LEVEL_LABELS = {
  D4: "Verifiable / Full-Population",
  D3: "High-Signal",
  D2: "Standard Sampled",
  D1: "Baseline / Point-in-Time",
};

const DIM_META = [
  { id: "testing_depth", name: "Testing Depth", short: "Testing", max: 25, d3Floor: 15, d4Floor: 20 },
  {
    id: "population_completeness",
    name: "Population / IPE",
    short: "IPE",
    max: 20,
    d3Floor: 12,
    d4Floor: 16,
  },
  { id: "bypass_closure", name: "Bypass Closure", short: "Bypasses", max: 15, d3Floor: null, d4Floor: 12 },
  { id: "scoping_specificity", name: "Scoping & Arch", short: "Scoping", max: 15, d3Floor: null, d4Floor: null },
  {
    id: "negative_path_credibility",
    name: "Negative-Path",
    short: "Neg-Path",
    max: 15,
    d3Floor: null,
    d4Floor: null,
  },
  { id: "governance_grounding", name: "Governance", short: "Gov", max: 10, d3Floor: null, d4Floor: null },
];

const SHORT_CATEGORY = {
  ai_llm: "AI / LLM",
  cloud_infra: "Cloud Infra",
  crm_sales: "CRM & Sales",
  data_analytics: "Data / BI",
  devtools_infra: "DevTools",
  fintech_payments: "Fintech",
  healthtech: "Healthtech",
  hr_payroll: "HR & Payroll",
  productivity_collab: "Productivity",
  security_identity: "Security / ID",
  support_ops: "Support Ops",
  other: "Other",
};

function escapeXml(input) {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function naturalLevel(score) {
  if (score >= 85) return "D4";
  if (score >= 70) return "D3";
  if (score >= 45) return "D2";
  return "D1";
}

function describeCap(sub, earned, cappedBy) {
  const uncapped = naturalLevel(sub.total_score);
  const reasons = [];
  for (const token of cappedBy) {
    if (token === "type1_only") {
      reasons.push("SOC 2 Type I is point-in-time (max D1)");
    } else if (token === "cc6_cc8_inquiry_or_screenshot_only") {
      reasons.push("CC6/CC8 relied solely on inquiry/screenshots (max D1)");
    } else {
      const dm = DIM_META.find((d) => d.id === token);
      if (dm) {
        const score = sub.dimensions[dm.id];
        const targetFloor =
          uncapped === "D4" && earned === "D3" ? dm.d4Floor : dm.d3Floor ?? dm.d4Floor;
        const targetLvl = uncapped === "D4" && earned === "D3" ? "D4" : "D3";
        if (targetFloor != null) {
          reasons.push(`${dm.name} scored ${score}/${dm.max} (${targetLvl} floor requires ≥ ${targetFloor}/${dm.max})`);
        } else {
          reasons.push(`${dm.name} (${score}/${dm.max})`);
        }
      } else {
        reasons.push(token);
      }
    }
  }
  return `Capped ${uncapped} → ${earned}: ${reasons.join("; ")}`;
}

function buildThemeStyle(theme) {
  const lightVars = `
    --ad-bg: #ffffff;
    --ad-fg: #111318;
    --ad-muted: #5b6270;
    --ad-rule: #111318;
    --ad-border: #d8dce3;
    --ad-track: #eef0f4;
    --ad-band: #cbd5e1;
    --ad-tick: #111318;
    --ad-bar: #2563eb;
    --ad-bar-warn: #d97706;
    --ad-bar-d4: #15803d;
    --ad-gate: #dc2626;
    --ad-cap-bg: #fffbeb;
    --ad-cap-border: #f59e0b;
    --ad-cap-fg: #92400e;
    --ad-d4: #15803d;
    --ad-d3: #1d4ed8;
    --ad-d2: #b45309;
    --ad-d1: #525866;
    --ad-grid: #d4d8e0;
    --ad-poly-fill: rgba(37, 99, 235, 0.16);
    --ad-poly-stroke: #2563eb;
    --ad-median-stroke: #64748b;
  `;
  const darkVars = `
    --ad-bg: #13161c;
    --ad-fg: #f1f3f6;
    --ad-muted: #98a0b0;
    --ad-rule: #d5dae3;
    --ad-border: #2a303c;
    --ad-track: #1f242e;
    --ad-band: #364154;
    --ad-tick: #f8fafc;
    --ad-bar: #3b82f6;
    --ad-bar-warn: #f59e0b;
    --ad-bar-d4: #22c55e;
    --ad-gate: #f87171;
    --ad-cap-bg: rgba(245, 158, 11, 0.12);
    --ad-cap-border: rgba(245, 158, 11, 0.45);
    --ad-cap-fg: #fcd34d;
    --ad-d4: #4ade80;
    --ad-d3: #60a5fa;
    --ad-d2: #fbbf24;
    --ad-d1: #9ca3af;
    --ad-grid: #2c3340;
    --ad-poly-fill: rgba(59, 130, 246, 0.22);
    --ad-poly-stroke: #60a5fa;
    --ad-median-stroke: #94a3b8;
  `;

  if (theme === "light") {
    return `<style>svg { ${lightVars} font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; } .mono { font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace; }</style>`;
  }
  if (theme === "dark") {
    return `<style>svg { ${darkVars} font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; } .mono { font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace; }</style>`;
  }
  return `<style>svg { ${lightVars} font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif; } @media (prefers-color-scheme: dark) { svg { ${darkVars} } } .mono { font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace; }</style>`;
}

/**
 * Normalize either a stripped `assurance-depth.benchmark.v1` JSON, a submit
 * envelope (`{ mode: "single_report", submission }`), or a local raw scorecard
 * into `{ submission, defaultTitle }`.
 */
export function normalizeRenderInput(raw, rubric = loadRubric()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Input must be a single benchmark JSON or local scorecard JSON object.");
  }

  // CLI submit envelope
  if (raw.mode === "single_report" && raw.submission) {
    validateBenchmarkPayload(raw.submission, rubric);
    return { submission: raw.submission, defaultTitle: null };
  }

  // Already a validated benchmark payload?
  if (raw.schema === rubric.benchmark_schema && !("vendor_label" in raw)) {
    validateBenchmarkPayload(raw, rubric);
    return { submission: raw, defaultTitle: null };
  }

  // Local raw scorecard (may include vendor_label, citations, etc.)
  const evaluated = evaluateScorecard(raw, rubric);
  return {
    submission: evaluated.benchmark_payload,
    defaultTitle: typeof raw.vendor_label === "string" && raw.vendor_label.trim() ? raw.vendor_label.trim() : null,
  };
}

export function renderAssuranceFactsSvg(rawInput, options = {}) {
  const rubric = options.rubric || loadRubric();
  const { submission, defaultTitle } = normalizeRenderInput(rawInput, rubric);

  const theme = options.theme || "auto";
  const title = options.anonymous ? null : options.title ?? defaultTitle;
  const depth = submission.depth_level;
  const depthLabel = LEVEL_LABELS[depth] || depth;
  const cappedBy = Array.isArray(submission.capped_by) ? submission.capped_by : [];
  const agg = options.aggregates ?? options.benchmark?.aggregates ?? null;
  const placement = options.placement ?? options.benchmark?.placement ?? null;

  const hasLiveBench = Boolean(
    agg &&
      agg.overall_unlocked &&
      agg.dimension_medians &&
      agg.dimension_p25 &&
      agg.dimension_p75
  );

  const W = 420;
  const L = 20;
  const R = 400;
  const BAR_W = R - L;
  const depthColorVar = `var(--ad-${depth.toLowerCase()})`;

  const reportTypeLabel = submission.report_type === "soc2_type2" ? "SOC 2 Type II" : "SOC 2 Type I";
  const windowLabel =
    submission.report_type === "soc2_type2" && submission.observation_window_days > 0
      ? `${submission.observation_window_days} days`
      : "Point-in-Time";
  const criteriaCount = submission.criteria_in_scope.length;
  const metaLine = `${reportTypeLabel} · ${windowLabel} · ${criteriaCount}/5 TSC`;

  let y = 20;
  const parts = [];

  parts.push(
    `<text x="${L}" y="${y + 18}" fill="var(--ad-fg)" font-size="20" font-weight="800" letter-spacing="-0.4">Assurance Facts</text>`
  );
  parts.push(
    `<text x="${R}" y="${y + 12}" text-anchor="end" class="mono" fill="var(--ad-muted)" font-size="10">AT-C 205</text>`
  );
  parts.push(
    `<text x="${R}" y="${y + 26}" text-anchor="end" class="mono" fill="var(--ad-muted)" font-size="10">v${escapeXml(submission.rubric_version)}</text>`
  );

  if (title && title.trim()) {
    parts.push(
      `<text x="${L}" y="${y + 34}" fill="var(--ad-fg)" font-size="11.5" font-weight="600">${escapeXml(title.trim().slice(0, 56))}</text>`
    );
    parts.push(
      `<text x="${L}" y="${y + 49}" class="mono" fill="var(--ad-muted)" font-size="10.5">${escapeXml(metaLine)}</text>`
    );
    y += 58;
  } else {
    parts.push(
      `<text x="${L}" y="${y + 35}" class="mono" fill="var(--ad-muted)" font-size="10.5">${escapeXml(metaLine)}</text>`
    );
    y += 45;
  }

  parts.push(`<rect x="${L}" y="${y}" width="${BAR_W}" height="4.5" rx="1" fill="var(--ad-rule)"/>`);
  y += 12;

  parts.push(
    `<text x="${L}" y="${y + 28}" fill="${depthColorVar}" font-size="32" font-weight="800" letter-spacing="-1">${depth}</text>`
  );
  parts.push(
    `<text x="${L + 50}" y="${y + 25}" fill="var(--ad-fg)" font-size="13.5" font-weight="600">${escapeXml(depthLabel)}</text>`
  );

  parts.push(
    `<text x="${R}" y="${y + 25}" text-anchor="end" fill="var(--ad-fg)" font-size="27" font-weight="800" letter-spacing="-0.6">${submission.total_score}<tspan fill="var(--ad-muted)" font-size="13" font-weight="500">/100</tspan></text>`
  );

  let benchLine = "Absolute score · Live %iles unlock at n=25";
  if (hasLiveBench && placement?.score_percentile_overall != null && agg?.overall_median_score != null) {
    benchLine = `${ordinal(placement.score_percentile_overall)} %ile (vs. P50: ${agg.overall_median_score})`;
  } else if (agg && !agg.overall_unlocked) {
    benchLine = `Founding pool: ${agg.total_reports}/${agg.overall_unlock_threshold} reports`;
  }
  parts.push(
    `<text x="${R}" y="${y + 41}" text-anchor="end" class="mono" fill="var(--ad-muted)" font-size="10">${escapeXml(benchLine)}</text>`
  );

  y += 50;
  parts.push(`<rect x="${L}" y="${y}" width="${BAR_W}" height="2.2" rx="1" fill="var(--ad-rule)"/>`);
  y += 11;

  if (cappedBy.length > 0) {
    const capText = describeCap(submission, depth, cappedBy);
    const lines = wrapText(capText, 56).slice(0, 3);
    const boxH = 16 + lines.length * 14;
    parts.push(
      `<rect x="${L}" y="${y}" width="${BAR_W}" height="${boxH}" rx="6" fill="var(--ad-cap-bg)" stroke="var(--ad-cap-border)" stroke-width="1"/>`
    );
    lines.forEach((line, idx) => {
      parts.push(
        `<text x="${L + 10}" y="${y + 18 + idx * 14}" fill="var(--ad-cap-fg)" font-size="11" font-weight="500">${escapeXml(line)}</text>`
      );
    });
    y += boxH + 12;
  }

  parts.push(
    `<text x="${L}" y="${y + 9}" class="mono" fill="var(--ad-muted)" font-size="9.5" letter-spacing="0.4">DIMENSION (ABSOLUTE SCORE)</text>`
  );
  parts.push(
    `<text x="${R}" y="${y + 9}" text-anchor="end" class="mono" fill="var(--ad-muted)" font-size="9.5" letter-spacing="0.4">${hasLiveBench ? "SCORE · BENCHMARK" : "SCORE / MAX"}</text>`
  );
  y += 16;

  const showD4GateOnBypass =
    submission.total_score >= 85 || cappedBy.includes("bypass_closure");

  for (let i = 0; i < DIM_META.length; i++) {
    const dim = DIM_META[i];
    const score = submission.dimensions[dim.id];
    const isCappedDim = cappedBy.includes(dim.id);
    const barColor = isCappedDim
      ? "var(--ad-bar-warn)"
      : depth === "D4"
      ? "var(--ad-bar-d4)"
      : "var(--ad-bar)";
    const barW = Math.max(0, Math.min(BAR_W, (score / dim.max) * BAR_W));

    parts.push(
      `<text x="${L}" y="${y + 13}" fill="var(--ad-fg)" font-size="12" font-weight="600">${escapeXml(dim.name)}</text>`
    );

    const pctVal = hasLiveBench ? placement?.dimension_percentiles?.[dim.id] ?? null : null;
    if (pctVal != null) {
      parts.push(
        `<text x="${R}" y="${y + 13}" text-anchor="end" class="mono" fill="var(--ad-fg)" font-size="11.5" font-weight="700">${score}/${dim.max}<tspan fill="var(--ad-muted)" font-weight="400">  P${pctVal}</tspan></text>`
      );
    } else {
      parts.push(
        `<text x="${R}" y="${y + 13}" text-anchor="end" class="mono" fill="var(--ad-fg)" font-size="11.5" font-weight="700">${score}<tspan fill="var(--ad-muted)" font-weight="400">/${dim.max}</tspan></text>`
      );
    }

    const barY = y + 20;
    parts.push(
      `<rect x="${L}" y="${barY}" width="${BAR_W}" height="7" rx="3.5" fill="var(--ad-track)"/>`
    );

    if (hasLiveBench && agg?.dimension_p25 && agg?.dimension_p75) {
      const p25 = agg.dimension_p25[dim.id];
      const p75 = agg.dimension_p75[dim.id];
      const bx = L + (p25 / dim.max) * BAR_W;
      const bw = Math.max(2, ((p75 - p25) / dim.max) * BAR_W);
      parts.push(
        `<rect x="${bx.toFixed(1)}" y="${barY - 2}" width="${bw.toFixed(1)}" height="11" rx="2.5" fill="var(--ad-band)" opacity="0.72"/>`
      );
    }

    if (barW > 0) {
      parts.push(
        `<rect x="${L}" y="${barY}" width="${barW.toFixed(1)}" height="7" rx="3.5" fill="${barColor}"/>`
      );
    }

    const gateVal =
      dim.d3Floor != null
        ? dim.d3Floor
        : dim.id === "bypass_closure" && showD4GateOnBypass
        ? dim.d4Floor
        : null;
    if (gateVal != null) {
      const gx = L + (gateVal / dim.max) * BAR_W;
      parts.push(
        `<line x1="${gx.toFixed(1)}" y1="${barY - 3.5}" x2="${gx.toFixed(1)}" y2="${barY + 10.5}" stroke="var(--ad-gate)" stroke-width="1.5" stroke-dasharray="2.5 2"/>`
      );
    }

    if (hasLiveBench && agg?.dimension_medians) {
      const p50 = agg.dimension_medians[dim.id];
      const mx = L + (p50 / dim.max) * BAR_W;
      parts.push(
        `<line x1="${mx.toFixed(1)}" y1="${barY - 3.5}" x2="${mx.toFixed(1)}" y2="${barY + 10.5}" stroke="var(--ad-tick)" stroke-width="2" stroke-linecap="round"/>`
      );
    }

    y += 35;
    if (i < DIM_META.length - 1) {
      parts.push(
        `<line x1="${L}" y1="${y}" x2="${R}" y2="${y}" stroke="var(--ad-border)" stroke-width="0.75" opacity="0.65"/>`
      );
      y += 4;
    }
  }

  y += 10;
  let lx = L;
  parts.push(`<rect x="${lx}" y="${y - 6}" width="10" height="5" rx="2.5" fill="var(--ad-bar)"/>`);
  parts.push(`<text x="${lx + 14}" y="${y}" fill="var(--ad-muted)" font-size="9.5">This Report</text>`);
  lx += 82;

  if (hasLiveBench) {
    parts.push(`<rect x="${lx}" y="${y - 7}" width="10" height="7" rx="1.5" fill="var(--ad-band)"/>`);
    parts.push(`<text x="${lx + 14}" y="${y}" fill="var(--ad-muted)" font-size="9.5">P25–P75</text>`);
    lx += 68;

    parts.push(
      `<line x1="${lx + 2}" y1="${y - 8}" x2="${lx + 2}" y2="${y + 1}" stroke="var(--ad-tick)" stroke-width="2"/>`
    );
    parts.push(`<text x="${lx + 9}" y="${y}" fill="var(--ad-muted)" font-size="9.5">Median</text>`);
    lx += 54;
  }

  parts.push(
    `<line x1="${lx + 2}" y1="${y - 8}" x2="${lx + 2}" y2="${y + 1}" stroke="var(--ad-gate)" stroke-width="1.5" stroke-dasharray="2.5 2"/>`
  );
  parts.push(`<text x="${lx + 9}" y="${y}" fill="var(--ad-muted)" font-size="9.5">D3 Floor Gate</text>`);

  y += 13;
  parts.push(`<rect x="${L}" y="${y}" width="${BAR_W}" height="2" rx="1" fill="var(--ad-rule)"/>`);
  y += 16;

  const pm = submission.procedure_mix;
  parts.push(
    `<text x="${L}" y="${y}" class="mono" fill="var(--ad-muted)" font-size="9.5" letter-spacing="0.4">SECTION 4 EVIDENCE MIX</text>`
  );
  parts.push(
    `<text x="${R}" y="${y}" text-anchor="end" class="mono" fill="var(--ad-muted)" font-size="9.5">${pm.total_tests} tests parsed</text>`
  );
  y += 8;

  const segs = [
    { pct: pm.inquiry_only_pct, color: "#ef4444", label: `Inq ${pm.inquiry_only_pct}%` },
    { pct: pm.screenshot_policy_pct, color: "#f59e0b", label: `Shot/Pol ${pm.screenshot_policy_pct}%` },
    { pct: pm.primary_log_pct, color: "#2563eb", label: `Logs/Cfg ${pm.primary_log_pct}%` },
    { pct: pm.obs_reperform_pct, color: "#16a34a", label: `Obs/Rep ${pm.obs_reperform_pct}%` },
  ];

  const clipId = "ad-mix-clip";
  parts.push(
    `<defs><clipPath id="${clipId}"><rect x="${L}" y="${y}" width="${BAR_W}" height="10" rx="5"/></clipPath></defs>`
  );
  parts.push(`<rect x="${L}" y="${y}" width="${BAR_W}" height="10" rx="5" fill="var(--ad-track)"/>`);
  let sx = L;
  parts.push(`<g clip-path="url(#${clipId})">`);
  for (const s of segs) {
    if (s.pct <= 0) continue;
    const sw = (s.pct / 100) * BAR_W;
    parts.push(`<rect x="${sx.toFixed(2)}" y="${y}" width="${sw.toFixed(2)}" height="10" fill="${s.color}"/>`);
    sx += sw;
  }
  parts.push(`</g>`);

  y += 23;
  const colPositions = [L, L + 74, L + 178, L + 286];
  segs.forEach((s, idx) => {
    const cx = colPositions[idx];
    parts.push(`<rect x="${cx}" y="${y - 7}" width="7" height="7" rx="1.5" fill="${s.color}"/>`);
    parts.push(
      `<text x="${cx + 11}" y="${y}" class="mono" fill="var(--ad-muted)" font-size="9.5">${escapeXml(s.label)}</text>`
    );
  });

  y += 12;
  parts.push(
    `<line x1="${L}" y1="${y}" x2="${R}" y2="${y}" stroke="var(--ad-border)" stroke-width="0.9"/>`
  );
  y += 18;

  const catShort = SHORT_CATEGORY[submission.vendor_category] || submission.vendor_category;
  const facts = [
    { val: String(pm.total_tests), label: "Controls tested" },
    { val: String(pm.ipe_populations_verified), sub: " / 5", label: "IPE verified" },
    { val: String(pm.exceptions_count), label: "Exceptions" },
    {
      val: submission.report_type === "soc2_type2" ? `${submission.observation_window_days}d` : "Type I",
      label: "Obs. window",
    },
    { val: String(criteriaCount), sub: " / 5", label: "Criteria in scope" },
    { val: catShort, label: "Category" },
  ];

  const factCols = [L, L + 132, L + 264];
  facts.forEach((f, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const fx = factCols[col];
    const fy = y + row * 36;
    parts.push(
      `<text x="${fx}" y="${fy}" class="mono" fill="var(--ad-fg)" font-size="13" font-weight="700">${escapeXml(f.val)}${
        f.sub ? `<tspan fill="var(--ad-muted)" font-weight="400">${escapeXml(f.sub)}</tspan>` : ""
      }</text>`
    );
    parts.push(
      `<text x="${fx}" y="${fy + 14}" fill="var(--ad-muted)" font-size="10">${escapeXml(f.label)}</text>`
    );
  });

  y += 76;
  parts.push(
    `<line x1="${L}" y1="${y}" x2="${R}" y2="${y}" stroke="var(--ad-border)" stroke-width="0.75"/>`
  );
  y += 16;
  parts.push(
    `<text x="${L}" y="${y}" class="mono" fill="var(--ad-muted)" font-size="8.8">assurancedepth.org · Open Standard · Grades report, not CPA firm</text>`
  );

  const H = y + 14;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Assurance Facts: ${depth} ${submission.total_score} out of 100">`,
    buildThemeStyle(theme),
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="10" fill="var(--ad-bg)" stroke="var(--ad-rule)" stroke-width="1.5"/>`,
    ...parts,
    `</svg>`,
  ].join("\n");
}

export function renderPolarSvg(rawInput, options = {}) {
  const rubric = options.rubric || loadRubric();
  const { submission } = normalizeRenderInput(rawInput, rubric);
  const theme = options.theme || "auto";
  const agg = options.aggregates ?? options.benchmark?.aggregates ?? null;
  const hasLiveBench = Boolean(agg && agg.overall_unlocked && agg.dimension_medians);

  const W = 320;
  const H = 276;
  const cx = 160;
  const cy = 138;
  const R = 82;
  const axes = DIM_META;

  function point(idx, ratio) {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / axes.length;
    return [cx + Math.cos(angle) * R * ratio, cy + Math.sin(angle) * R * ratio];
  }

  const parts = [];

  for (const r of [0.25, 0.5, 0.75, 1.0]) {
    const pts = axes
      .map((_, i) => point(i, r).map((v) => v.toFixed(1)).join(","))
      .join(" ");
    parts.push(
      `<polygon points="${pts}" fill="none" stroke="var(--ad-grid)" stroke-width="${r === 1 ? 1.1 : 0.7}" opacity="${r === 1 ? 0.9 : 0.65}"/>`
    );
  }

  axes.forEach((dim, i) => {
    const [x2, y2] = point(i, 1);
    parts.push(
      `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="var(--ad-grid)" stroke-width="0.7" opacity="0.75"/>`
    );

    const [lx, ly] = point(i, 1.27);
    const anchor = Math.abs(lx - cx) < 10 ? "middle" : lx > cx ? "start" : "end";
    const pct = Math.round((submission.dimensions[dim.id] / dim.max) * 100);
    parts.push(
      `<text x="${lx.toFixed(1)}" y="${(ly - 2).toFixed(1)}" text-anchor="${anchor}" fill="var(--ad-fg)" font-size="10.5" font-weight="600">${escapeXml(dim.short)}</text>`
    );
    parts.push(
      `<text x="${lx.toFixed(1)}" y="${(ly + 11).toFixed(1)}" text-anchor="${anchor}" class="mono" fill="var(--ad-muted)" font-size="9.5">${pct}%</text>`
    );
  });

  if (hasLiveBench && agg?.dimension_medians) {
    const medPts = axes
      .map((dim, i) =>
        point(i, agg.dimension_medians[dim.id] / dim.max)
          .map((v) => v.toFixed(1))
          .join(",")
      )
      .join(" ");
    parts.push(
      `<polygon points="${medPts}" fill="none" stroke="var(--ad-median-stroke)" stroke-width="1.5" stroke-dasharray="4 3"/>`
    );
  }

  const repCoords = axes.map((dim, i) => point(i, submission.dimensions[dim.id] / dim.max));
  const repPts = repCoords.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
  parts.push(
    `<polygon points="${repPts}" fill="var(--ad-poly-fill)" stroke="var(--ad-poly-stroke)" stroke-width="2" stroke-linejoin="round"/>`
  );
  for (const [px, py] of repCoords) {
    parts.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.4" fill="var(--ad-poly-stroke)"/>`);
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Assurance Depth Polar Profile">`,
    buildThemeStyle(theme),
    ...parts,
    `</svg>`,
  ].join("\n");
}

export function renderComparisonHtml(rawInput, options = {}) {
  const rubric = options.rubric || loadRubric();
  const { submission, defaultTitle } = normalizeRenderInput(rawInput, rubric);
  const title = options.anonymous ? null : options.title ?? defaultTitle;
  const labelSvg = renderAssuranceFactsSvg(rawInput, { ...options, rubric });
  const polarSvg = renderPolarSvg(rawInput, { ...options, rubric });
  const pageTitle = title ? `Assurance Facts — ${title}` : `Assurance Facts — ${submission.depth_level} (${submission.total_score}/100)`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeXml(pageTitle)}</title>
<style>
  :root { --bg:#fafafa; --card:#fff; --fg:#111318; --muted:#5b6270; --border:#e3e6ec; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0c0e12; --card:#13161c; --fg:#f1f3f6; --muted:#98a0b0; --border:#262b36; }
  }
  * { box-sizing: border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Inter","Segoe UI",Roboto,sans-serif; }
  .wrap { max-width:820px; margin:0 auto; display:grid; grid-template-columns:minmax(0,420px) minmax(0,1fr); gap:20px; align-items:start; }
  @media (max-width:740px) { .wrap { grid-template-columns:1fr; } }
  .panel { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:18px; display:flex; flex-direction:column; align-items:center; gap:12px; }
  .eyebrow { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11px; letter-spacing:0.08em; text-transform:uppercase; color:var(--muted); align-self:flex-start; }
  svg { max-width:100%; height:auto; display:block; }
</style>
</head>
<body>
  <div class="wrap">
    <div>${labelSvg}</div>
    <div class="panel">
      <div class="eyebrow">Polar / Radar Profile</div>
      ${polarSvg}
    </div>
  </div>
</body>
</html>
`;
}

function parseArgs(argv) {
  const opts = {
    input: null,
    out: null,
    polar: null,
    html: null,
    benchmark: null,
    title: undefined,
    theme: "auto",
    anonymous: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" && argv[i + 1]) opts.out = argv[++i];
    else if (a === "--polar" && argv[i + 1]) opts.polar = argv[++i];
    else if (a === "--html" && argv[i + 1]) opts.html = argv[++i];
    else if (a === "--benchmark" && argv[i + 1]) opts.benchmark = argv[++i];
    else if (a === "--title" && argv[i + 1]) opts.title = argv[++i];
    else if (a === "--theme" && argv[i + 1]) opts.theme = argv[++i];
    else if (a === "--anonymous") opts.anonymous = true;
    else if (!a.startsWith("--") && !opts.input) opts.input = a;
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.input) {
    console.error(
      "Usage: node scripts/render-label.mjs <benchmark-or-scorecard.json> [--out card.svg] [--polar polar.svg] [--html card.html] [--benchmark stats.json] [--title 'Label'] [--theme auto|light|dark] [--anonymous]"
    );
    process.exit(1);
  }
  if (!["auto", "light", "dark"].includes(opts.theme)) {
    console.error(`Invalid --theme "${opts.theme}". Expected auto, light, or dark.`);
    process.exit(1);
  }

  const rawInput = JSON.parse(fs.readFileSync(path.resolve(opts.input), "utf8"));
  const benchmark = opts.benchmark
    ? JSON.parse(fs.readFileSync(path.resolve(opts.benchmark), "utf8"))
    : null;

  const renderOpts = {
    theme: opts.theme,
    title: opts.title,
    anonymous: opts.anonymous,
    benchmark,
  };

  if (opts.out) {
    const svg = renderAssuranceFactsSvg(rawInput, renderOpts);
    fs.writeFileSync(path.resolve(opts.out), `${svg}\n`, "utf8");
    console.log(`Wrote Assurance Facts SVG: ${path.resolve(opts.out)}`);
  }
  if (opts.polar) {
    const polar = renderPolarSvg(rawInput, renderOpts);
    fs.writeFileSync(path.resolve(opts.polar), `${polar}\n`, "utf8");
    console.log(`Wrote Polar Profile SVG: ${path.resolve(opts.polar)}`);
  }
  if (opts.html) {
    const html = renderComparisonHtml(rawInput, renderOpts);
    fs.writeFileSync(path.resolve(opts.html), html, "utf8");
    console.log(`Wrote HTML visualization: ${path.resolve(opts.html)}`);
  }
  if (!opts.out && !opts.polar && !opts.html) {
    process.stdout.write(`${renderAssuranceFactsSvg(rawInput, renderOpts)}\n`);
  }
}
