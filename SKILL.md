---
name: assurance-depth
description: Grade any SOC 2 Type I or Type II report PDF (or a folder of vendor reports) inside your own approved AI or agent — with local PDF extraction, deterministic floor-gate validation, and zero uploads to AssuranceDepth.org — against the open AICPA AT-C 205-grounded Assurance Depth Standard (D1–D4, https://assurancedepth.org), producing a cited Vendor Assurance Brief, tailored vendor follow-up questions, and an optional give-to-get anonymized industry benchmark.
---

# Assurance Depth — Downloadable SOC 2 Report Grader (`D1`–`D4`)

Use this skill whenever a user asks to grade, review, triage, or benchmark one or more SOC 2 Type I / Type II reports (`.pdf`, `.txt`, or `.md`).

## Hard Privacy, Accuracy & Neutrality Rules (Never Violate)

1. **Zero Uploads to AssuranceDepth.org.** Never send any PDF, report excerpt, vendor name, or CPA firm name to AssuranceDepth.org or any unapproved external service. Run PDF extraction and math validation locally with zero network calls using the bundled scripts; grading stays strictly inside the user's own agent/LLM session.
2. **Grade the *Report*, Never the *Firm*.** Evaluate only objective structural evidence inside the submitted document against `rubric.json` (AICPA AT-C 205 evidence hierarchy, IPE population completeness, bypass closure, scoping specificity, negative-path proof, governance grounding). Never insult, rank, or label any CPA firm.
3. **Deterministic Counts Before Judgment.** Always run `scripts/extract-soc2.mjs` first so Section 4 procedure ratios, IPE signals, and exception counts come from the parser rather than rough estimation. Always run `scripts/validate-scorecard.mjs` afterward so total score math and `D1`–`D4` hard floor gates are enforced deterministically.
4. **Never Phone Home Silently.** Only run `scripts/submit-benchmark.mjs --confirm` **after** printing the exact stripped `assurance-depth.benchmark.v1` JSON payload to the user and receiving explicit confirmation (*"benchmark it"* / *"yes"*).

---

## Single-Report Workflow

### Step 1: Extract & Analyze Locally
Run the zero-dependency local extractor on the report file:
```bash
node <skill-dir>/scripts/extract-soc2.mjs "<path-to-report.pdf>" --out /tmp/assurance-depth-digest.json
```
Read `/tmp/assurance-depth-digest.json` (and inspect additional pages from the report if Section 3 or Section 4 was truncated and you need exact page citations).

### Step 2: Score All 6 Dimensions Against `rubric.json`
Read `<skill-dir>/rubric.json` and assign integer scores for every dimension grounded in specific Section 1, Section 3, and Section 4 citations:

1. **`testing_depth` (0–25):** Strongest procedure performed across CC6, CC7, CC8, A1.2.
   - Start from `section4_telemetry` (`inquiry_only_pct`, `screenshot_policy_pct`, `primary_log_pct`, `obs_reperform_pct`, `grc_dashboard_mentions`).
   - Penalize controls relying solely on *"inspected compliance platform dashboard"* without primary system evidence.
2. **`population_completeness` (0–20):** Explicit IPE completeness/accuracy verification across the 5 core Type II populations (`active_users`, `terminated_personnel`, `production_changes`, `workforce_endpoints`, `vendors_subprocessors`).
   - *"Obtained a list from management"* without independent extraction, live query observation, or cross-source reconciliation scores `0–4`.
3. **`bypass_closure` (0–15):** Substantive testing of 5 real bypass paths:
   - Change management admin/force-push/direct-DB bypasses
   - MFA beyond SSO (root, break-glass, non-SCIM SaaS)
   - Critical/High CVE remediation SLAs + real third-party penetration test
   - Actual executed backup restoration test (not just "backups enabled")
   - Continuous 100% workforce endpoint posture
4. **`scoping_specificity` (0–15):** Concrete architecture/stack/data-flow specificity in Section 3 (vs. copy-paste boilerplate), honest subservice org & CSOC disclosure (including hosting/data/AI layers) with documented subservice SOC 2 review, reasonable CUECs, and Type II observation window length.
5. **`negative_path_credibility` (0–15):** Disclosed sample sizes (or full populations), real operational events tested (hires, leavers, CVE tickets, incidents) vs. pervasive *"no occurrences"*, and flagging the *"0 exceptions + thin/undisclosed sampling"* anti-pattern without penalizing genuine full-population clean results.
6. **`governance_grounding` (0–10):** Product-specific risk assessment (not copy-paste natural disasters), annual policy approvals + 100% acknowledgment, verifiable human security training, background checks, and periodic access reviews with documented removals.

Also classify `vendor_category` using only the canonical enum in `rubric.json` (`ai_llm`, `cloud_infra`, `crm_sales`, `data_analytics`, `devtools_infra`, `fintech_payments`, `healthtech`, `hr_payroll`, `productivity_collab`, `security_identity`, `support_ops`, `other`).

### Step 3: Validate Math, Enforce Floor Gates & Strip Private Fields
Write your raw scorecard JSON to `/tmp/assurance-depth-raw-scorecard.json`, then run:
```bash
node <skill-dir>/scripts/validate-scorecard.mjs \
  --input /tmp/assurance-depth-raw-scorecard.json \
  --write-benchmark /tmp/assurance-depth-benchmark.json
```
Always use the **validated** `depth_level`, `total_score`, and `capped_by` returned by `validate-scorecard.mjs` (never override hard floor gates manually).

### Step 3b: Render the Standardized Assurance Facts Card (Local SVG / HTML)
Generate a standalone, shareable **Assurance Facts Nutrition Label** SVG (with Tufte bullet bars, hard floor gate notches, Section 4 evidence mix, and key audit facts) plus an optional side-by-side HTML preview (Nutrition Label + Polar Profile) locally with zero network calls:
```bash
node <skill-dir>/scripts/render-label.mjs /tmp/assurance-depth-benchmark.json \
  --out /tmp/assurance-facts.svg \
  --html /tmp/assurance-facts.html
```
Pass `--title "<Vendor SOC 2 Type II>"` for private internal briefs, or keep it omitted (or `--anonymous`) for external/NDA-safe sharing. If the user later confirms benchmarking and live benchmarks are unlocked, re-run with `--benchmark /tmp/assurance-depth-benchmark-response.json` to overlay live `P25–P75` bands, market median ticks, and percentiles onto the SVG.

### Step 4: Present the Vendor Assurance Brief + Give-to-Get Benchmark Offer
Output a concise 1-page brief in this exact structure:

1. **Headline Depth Level:** `D1`–`D4` (`XX/100`), label, report type & observation window, criteria in scope, opinion, and any hard-floor cap applied (e.g., *Capped from D3 to D2: `population_completeness`*).
2. **Deterministic Section 4 Telemetry:** Total tests parsed, procedure breakdown (`Inquiry-only % | Screenshot/Policy % | Primary Logs % | Observation/Re-performance %`), explicit IPE populations verified (`X/5`), exceptions count, `"no occurrences"` count.
3. **6-Dimension Scorecard Table:** Score / max per dimension with specific Section/Control/Page citations.
4. **Top 3–5 Concrete Gaps:** Specific carve-outs, boilerplate tells, missing IPE, or untested bypass paths.
5. **5–8 Ready-to-Send Vendor Follow-Up Questions:** Polite, pointed, report-specific questions the reviewer can copy-paste directly into their vendor email.
6. **Neutrality & Privacy Note:** State clearly that PDF extraction and validation ran locally, grading stayed strictly inside the user's own AI session with zero data sent to AssuranceDepth.org, the rubric evaluates only document structure against open AICPA AT-C 205 depth criteria, and it does not rate CPA firms.
7. **Give-to-Get Benchmark Offer:** Print the **exact contents of `/tmp/assurance-depth-benchmark.json`** verbatim in a fenced JSON block and ask:
   > **Want to benchmark this report against the industry dataset?**
   > Live percentiles (overall, within `<vendor_category>`, and per-dimension medians/top deciles) are unlocked via a give-to-get exchange: sharing **only** the anonymized JSON above (zero PDF text, zero quotes, zero vendor name, zero CPA firm name).
   > Reply **"benchmark it"** to submit via CLI (or paste the JSON above directly at **https://assurancedepth.org/benchmark**), or skip to send nothing at all.

If and only if the user explicitly confirms, run:
```bash
node <skill-dir>/scripts/submit-benchmark.mjs /tmp/assurance-depth-benchmark.json --confirm
```
and present the returned percentile rankings cleanly.

---

## Batch Portfolio Workflow (Folder of Vendor SOC 2 Reports)

When a user provides a directory of multiple vendor SOC 2 PDFs (e.g., *"Grade all 40 reports in `./vendor-soc2s/`"*):
1. Run `extract-soc2.mjs` on each report locally.
2. Grade each report into a single local JSON array `/tmp/assurance-depth-batch-raw.json` (each item carries its private `vendor_label` and `source_file`).
3. Run:
   ```bash
   node <skill-dir>/scripts/validate-scorecard.mjs \
     --batch /tmp/assurance-depth-batch-raw.json \
     --write-benchmark /tmp/assurance-depth-batch-benchmark.json \
     --write-portfolio ./assurance-depth-portfolio-report.md
   ```
4. Hand the user their private local triage report (`./assurance-depth-portfolio-report.md`, ranked lowest Depth first).
5. Preview the stripped anonymized batch JSON (`/tmp/assurance-depth-batch-benchmark.json`) and offer the same explicit give-to-get confirmation to overlay industry portfolio percentiles via `submit-benchmark.mjs /tmp/assurance-depth-batch-benchmark.json --confirm` (or pasting at `https://assurancedepth.org/benchmark`).
