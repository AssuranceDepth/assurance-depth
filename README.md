# Assurance Depth Standard (`D1`–`D4`)

**An open, AICPA AT-C 205-grounded rubric and downloadable Agent Skill — runs in your own approved AI or agent with zero uploads to us — for measuring how much real assurance is inside a SOC 2 Type II report.**

Website: **[AssuranceDepth.org](https://assurancedepth.org)** · Instant Chat Prompt: **[assurancedepth.org/grade.md](https://assurancedepth.org/grade.md)**

> *"Drop `https://assurancedepth.org/grade.md` into your AI chat alongside a SOC 2 PDF and ask what Depth Level it actually is."*

All SOC 2 reports carry a CPA signature and cite the same AICPA Trust Services Criteria—yet underneath the cover page, assurance depth ranges from copy-paste screenshot compilations to full-population, primary-evidence verification. **Assurance Depth** gives security engineers, CISOs, and Third-Party Risk Management (TPRM) teams a fast, reproducible, downloadable workflow to grade any SOC 2 PDF in 60 seconds inside their own approved AI or agent (enterprise Claude, ChatGPT, Gemini, Bedrock/Vertex, or a local model) without ever uploading an NDA-protected report to a new third-party SaaS.

---

## Try It in 10 Seconds

### Option 1: Drop a Link in Claude, ChatGPT, or Gemini (Fastest)
Attach your vendor's SOC 2 PDF in your own AI chat and type:
> *"Follow `https://assurancedepth.org/grade.md` and grade this SOC 2 report."*

*(Using a locked-down corporate ChatGPT Enterprise / Claude workspace with web access disabled? Copy [`grade.md`](./grade.md) directly and paste it alongside the PDF.)*

### Option 2: Install the Local Agent Skill (Best for 100+ Page PDFs & Vendor Folders)
Works in Claude Code, Cursor, Codex, Antigravity, and Claude Desktop with **zero npm dependencies** (pure Node 20+ ESM):
```bash
git clone https://github.com/AssuranceDepth/assurance-depth.git
```
Point your agent at [`SKILL.md`](./SKILL.md) and ask:
- *"Grade `./vendor-soc2-type2.pdf` on the Assurance Depth Standard."*
- *"Grade all SOC 2 reports in `./vendor-soc2s/` and generate our local portfolio triage report."*

### Option 3: Direct CLI Usage (Deterministic Extractor & Validator)
```bash
# 1. Extract Sections 1–5 + deterministic Section 4 procedure/IPE/exception telemetry (100% offline)
node scripts/extract-soc2.mjs ./vendor-soc2-type2.pdf --out /tmp/digest.json

# 2. Deterministically verify scorecard math, enforce D1–D4 floor gates, and strip all private fields
node scripts/validate-scorecard.mjs \
  --input /tmp/raw-scorecard.json \
  --write-benchmark /tmp/benchmark.json

# 3. Render a standalone Assurance Facts Nutrition Label SVG (and optional Polar/HTML preview) locally
node scripts/render-label.mjs /tmp/benchmark.json \
  --out ./assurance-facts.svg \
  --html ./assurance-facts.html

# 4. Inspect exact anonymized JSON (dry-run default — nothing sent)
node scripts/submit-benchmark.mjs /tmp/benchmark.json

# 5. Opt-in give-to-get: submit strictly anonymized score JSON to fetch live industry percentiles
node scripts/submit-benchmark.mjs /tmp/benchmark.json --confirm > /tmp/benchmark-res.json

# 6. Re-render the SVG with live P25–P75 bands & market median ticks once unlocked
node scripts/render-label.mjs /tmp/benchmark.json \
  --benchmark /tmp/benchmark-res.json \
  --out ./assurance-facts.svg
```

---

## Depth Levels (`D1`–`D4`)

| Level | Label | Score & Hard Floors | What It Means in Practice |
|---|---|---|---|
| **D1** | **Baseline / Point-in-Time** | `< 45`, or Type I only, or Inquiry/Screenshot-only on CC6/CC8 | Point-in-time design readiness or policy/screenshot-led testing; suitable for low-risk, non-sensitive tools. |
| **D2** | **Standard Sampled** | `45–69` *(or capped here if Dim 1 or Dim 2 misses D3 floor)* | Standard AICPA-compliant sampled Type II engagement with mixed inspection and partial primary log/IPE evidence; suitable for routine B2B SaaS. |
| **D3** | **High-Signal** | `70–84` **and** Testing Depth ≥ 15/25 **and** IPE ≥ 12/20 | Strong, defensible assurance: explicit IPE population verification, raw primary evidence beyond screenshots, honest data-flow scoping, and real negative-path testing. Fully achievable via rigorous traditional auditing without special software. |
| **D4** | **Verifiable / Full-Population** | `85–100` **and** Testing Depth ≥ 20/25 **and** IPE ≥ 16/20 **and** Bypass Closure ≥ 12/15 | Full-population continuous re-performance across core technical controls, primary/cryptographic evidence, verified bypass closure, and crisp architectural scoping. |

Every scoring dimension in [`rubric.json`](./rubric.json) maps directly to **AICPA SSAE 18 / AT-C Section 205** (Evidence Hierarchy, IPE Completeness, Control Design & Bypass Closure, Scoping Honesty, Negative-Path Credibility, and Governance Grounding). Any well-run organization—manual or automated—can achieve `D3`–`D4`.

---

## Privacy, NDA & Neutrality Guarantees

1. **Zero Uploads to AssuranceDepth.org:** PDF parsing (macOS native `PDFKit`, `pdftotext`, or local Python `pypdf`) and floor-gate validation run locally with zero network calls; grading runs strictly inside your own approved AI workspace or local model — no account, no new SaaS vendor, and zero PDFs ever uploaded to us.
2. **Give-to-Get Benchmark Sends Zero Confidential Data:** Live industry percentiles (overall, by coarse vendor category, and per dimension) are unlocked only when you explicitly submit a ~25-line `assurance-depth.benchmark.v1` JSON object—either via `submit-benchmark.mjs --confirm` or by pasting the JSON at **[assurancedepth.org/benchmark](https://assurancedepth.org/benchmark)**. It contains **only integer scores, procedure percentages, observation window days, criteria, and coarse category**. `validate-scorecard.mjs` and `submit-benchmark.mjs` enforce a strict key allowlist and fail closed if any vendor name, CPA firm name, file path, or text excerpt is present.
3. **Grade Reports, Never Firms:** The standard evaluates only structural evidence inside a specific report. It never rates, ranks, or shames CPA firms.
4. **Opt-In Verified Directory Only:** Vendor-named scorecards appear publicly *only* when a vendor voluntarily self-publishes their own verified scorecard on their Trust Center—never from buyer NDA reports.

---

## Running Tests

Zero external packages required (uses Node's built-in `node:test`):
```bash
npm test
```

---

## Governance & Contributing

Initiated by [Gimble](https://gimble.io) and released under the MIT License. Independent CPAs, CISOs, and TPRM leaders are warmly invited to open PRs or issues proposing refinements to [`rubric.json`](./rubric.json), [`grade.md`](./grade.md), and the deterministic extractors.
