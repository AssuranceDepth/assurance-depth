#!/usr/bin/env node
/**
 * Assurance Depth — Local, zero-dependency PDF/text extractor & deterministic Section 4 analyzer.
 * Runs 100% locally with zero network calls.
 *
 * Usage:
 *   node scripts/extract-soc2.mjs <path-to-soc2.pdf|txt|md> [--out digest.json]
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CRITERIA_PATTERNS = [
  { id: "security", re: /\b(?:security|common criteria|cc[1-9]\.[1-9])\b/i },
  { id: "availability", re: /\b(?:availability|a1\.[1-3])\b/i },
  { id: "processing_integrity", re: /\b(?:processing integrity|pi1\.[1-5])\b/i },
  { id: "confidentiality", re: /\b(?:confidentiality|c1\.[1-2])\b/i },
  { id: "privacy", re: /\b(?:privacy|p[1-8]\.[0-9])\b/i },
];

const IPE_CORE_RE =
  /\b(?:reconcil(?:ed|ing|iation)|independent(?:ly)?\s+(?:extract|pull|generat|obtain)|complet(?:e(?:ly|ness)?)\s+and\s+accura(?:te(?:ly)?|cy)|observed\s+(?:the\s+)?(?:query|extraction|generation)|full\s+population)\b/i;

const POPULATION_PATTERNS = [
  {
    id: "active_users",
    topicRe: /\b(?:active\s+users?|user\s+access|privileged\s+access|critical\s+access\s+groups?|access\s+review|logical\s+access|system\s+users?)\b/i,
    ipeRe: new RegExp(`${IPE_CORE_RE.source}|\\b(?:100%\\s+of\\s+(?:all\\s+)?(?:active\\s+)?users?|cross[- ]?check(?:ed|ing)?\\s+(?:against|to)\\s+(?:hr|hris|payroll|idp|identity))\\b`, "i"),
  },
  {
    id: "terminated_personnel",
    topicRe: /\b(?:terminat(?:ed|ions?)|offboard(?:ed|ing)|separated\s+(?:employees?|personnel)|revocation|deprovision(?:ed|ing))\b/i,
    ipeRe: new RegExp(`${IPE_CORE_RE.source}|\\b(?:100%\\s+of\\s+(?:all\\s+)?terminat|payroll|hris\\s+termination)\\b`, "i"),
  },
  {
    id: "production_changes",
    topicRe: /\b(?:production\s+changes?|pull\s+requests?|merged\s+prs?|change\s+management|deployments?|commits?\s+to\s+(?:main|master|production))\b/i,
    ipeRe: new RegExp(`${IPE_CORE_RE.source}|\\b(?:100%\\s+of\\s+(?:all\\s+)?(?:merged\\s+prs?|deployments?|production\\s+changes?)|re-?perform(?:ed|ing)?\\s+(?:across|against)\\s+(?:all|every|100%))\\b`, "i"),
  },
  {
    id: "workforce_endpoints",
    topicRe: /\b(?:endpoints?|workstations?|laptops?|macbooks?|mdm|disk\s+encryption|filevault|bitlocker)\b/i,
    ipeRe: new RegExp(`${IPE_CORE_RE.source}|\\b(?:100%\\s+of\\s+(?:all\\s+)?(?:workforce|employee|in-scope)\\s+(?:endpoints?|laptops?|workstations?|devices?)|signed\\s+posture)\\b`, "i"),
  },
  {
    id: "vendors_subprocessors",
    topicRe: /\b(?:vendors?|subprocessors?|subservice\s+organizations?|third[- ]?party\s+providers?)\b/i,
    ipeRe: new RegExp(`${IPE_CORE_RE.source}|\\b(?:100%\\s+of\\s+(?:all\\s+)?(?:critical|in-scope|discovered)\\s+(?:vendors?|subprocessors?)|accounts\\s+payable|billing|saas\\s+inventory|email\\s+discovery)\\b`, "i"),
  },
];

const OBS_REPERFORM_RE =
  /\b(?:re-?perform(?:ed|ing|ance)?|observ(?:ed|ing|ation)\s+(?:the\s+|an?\s+|live|directly|engineers?|admins?|system|backup|restore|push|attempt|query|a\s+(?:user|sample))|physically\s+inspected|independently\s+(?:verif(?:ied|y)|re-?ran|executed|queried|tested)|attempted\s+to\s+(?:push|bypass|access)|live\s+(?:demonstration|walkthrough|extraction|test)|100%\s+of\s+(?:merged\s+prs?|deployments?|endpoints?|all\s+changes?))\b/i;

const PRIMARY_LOG_RE =
  /\b(?:audit\s+logs?|system[- ]generated\s+logs?|system\s+logs?|infrastructure\s+logging|infrastructure\s+monitoring\s+configurations?|encryption\s+configurations?|system\s+configurations?|network\s+access\s+restrictions|intrusion\s+detection\s+system|scan\s+results|change\s+tickets?|incident\s+tickets?|git\s+(?:log|history|commit)|branch\s+protection\s+(?:ruleset|settings?\s+json|api)|signed\s+(?:posture|attestation|manifest|payload)|raw\s+(?:api|json|log|export)|cloudtrail|postgres|supabase\s+rls|migration|revocation\s+timestamps?|restoration\s+(?:log|transcript|report)|restore\s+tests?|penetration\s+test(?:\s+report|\s+performed)?|vulnerability\s+(?:tickets?|remediation\s+sl[ao])|applicable\s+code|code\s+configuration|release\s+candidate|configuration\s+of\s+the\s+automated\s+tool)\b/i;

const SCREENSHOT_POLICY_RE =
  /\b(?:inspect(?:ed|ing|ion)|screenshot|screen\s*shot|policy|policies|procedure\s+document|compliance\s+(?:platform|dashboard|tool)|vanta|drata|secureframe|sprinto|handbook|ticket|evidence\s+portal)\b/i;

const GRC_DASHBOARD_RE =
  /\b(?:compliance\s+(?:platform|automation|monitoring)\s+(?:dashboard|portal|screenshot|status)|vanta\s+(?:dashboard|screenshot|monitor|test)|drata\s+(?:dashboard|screenshot|monitor)|secureframe\s+(?:dashboard|screenshot)|sprinto\s+(?:dashboard|screenshot))\b/i;

const INQUIRY_RE = /\b(?:inquir(?:ed|ing|y)|interview(?:ed|ing)|discussed\s+with\s+management|management\s+confirmed)\b/i;

const EXCEPTION_POSITIVE_RE =
  /\b(?:exceptions?\s+noted|exceptions?\s+identified|deviations?\s+noted|finding\s+noted|did\s+not\s+operate\s+effectively|failed\s+to|was\s+not\s+(?:revoked|approved|completed|enabled|remediated)\s+within|management(?:['’]s)?\s+response\s*:)\b/i;

const NO_EXCEPTION_RE =
  /\b(?:no\s+(?:relevant\s+)?(?:exceptions?|deviations?)\s+noted|operating\s+effectively\s+with\s+no\s+(?:exceptions?|deviations?))\b/gi;

const NO_OCCURRENCE_RE =
  /\b(?:no\s+(?:such\s+)?occurrences?|none\s+occurred|no\s+(?:terminations?|hires?|incidents?|changes?|emergenc(?:y|ies))\s+(?:occurred|during\s+the\s+(?:audit|examination|review)\s+period)|not\s+applicable\s+during\s+the\s+period)\b/i;

/**
 * Extract plain text from a local PDF, TXT, or MD file using zero npm dependencies.
 * Never makes any network calls.
 */
export function extractTextFromFile(filePath) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Input file not found: ${absPath}`);
  }
  const ext = path.extname(absPath).toLowerCase();
  if (ext === ".txt" || ext === ".md" || ext === ".markdown") {
    return {
      text: fs.readFileSync(absPath, "utf8"),
      extractor: "plain_text",
    };
  }
  if (ext !== ".pdf") {
    throw new Error(`Unsupported file extension '${ext}'. Provide a .pdf, .txt, or .md SOC 2 report.`);
  }

  // 1. Try pdftotext (Poppler) — fast and preserves table layout on Linux/macOS
  try {
    const out = execFileSync("pdftotext", ["-layout", absPath, "-"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (out && out.trim().length > 100) {
      return { text: out, extractor: "pdftotext" };
    }
  } catch {
    // fall through
  }

  // 2. macOS native PDFKit via JXA (zero third-party installs required)
  if (process.platform === "darwin") {
    try {
      const jxa = [
        'ObjC.import("PDFKit");',
        'ObjC.import("Foundation");',
        "function run(argv) {",
        "  var url = $.NSURL.fileURLWithPath(argv[0]);",
        "  var doc = $.PDFDocument.alloc.initWithURL(url);",
        '  if (!doc || doc.isNil()) { throw new Error("Unable to open PDF with PDFKit"); }',
        "  var pages = [];",
        "  var count = doc.pageCount;",
        "  for (var i = 0; i < count; i++) {",
        "    var p = doc.pageAtIndex(i);",
        '    var s = p ? ObjC.unwrap(p.string) : "";',
        '    pages.push("\\n--- PAGE " + (i + 1) + " ---\\n" + (s || ""));',
        "  }",
        '  return pages.join("\\n");',
        "}",
      ].join("\n");
      const out = execFileSync("osascript", ["-l", "JavaScript", "-e", jxa, absPath], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (out && out.trim().length > 100) {
        return { text: out, extractor: "macos_pdfkit" };
      }
    } catch {
      // fall through
    }
  }

  // 3. Python 3 with pypdf / pymupdf (fitz) / pdfplumber if installed locally
  try {
    const py = [
      "import sys",
      "p = sys.argv[1]",
      "out = []",
      "try:",
      "    import fitz",
      "    doc = fitz.open(p)",
      "    for i, page in enumerate(doc, 1):",
      '        out.append(f"\\n--- PAGE {i} ---\\n" + page.get_text("text"))',
      "except Exception:",
      "    try:",
      "        from pypdf import PdfReader",
      "        r = PdfReader(p)",
      "        for i, page in enumerate(r.pages, 1):",
      '            out.append(f"\\n--- PAGE {i} ---\\n" + (page.extract_text() or ""))',
      "    except Exception:",
      "        import pdfplumber",
      "        with pdfplumber.open(p) as pdf:",
      "            for i, page in enumerate(pdf.pages, 1):",
      '                out.append(f"\\n--- PAGE {i} ---\\n" + (page.extract_text() or ""))',
      'print("\\n".join(out))',
    ].join("\n");
    const out = execFileSync("python3", ["-c", py, absPath], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (out && out.trim().length > 100) {
      return { text: out, extractor: "python_pdf" };
    }
  } catch {
    // fall through
  }

  throw new Error(
    "Could not extract text from PDF locally. Install poppler (`brew install poppler` or `apt install poppler-utils`) or Python `pypdf` (`pip install pypdf`), or convert the PDF to .txt locally first.",
  );
}

/**
 * Split raw SOC 2 report text into AICPA Sections 1–5.
 * Skips Table of Contents entries (lines ending with dot-leaders + page number).
 */
export function splitSoc2Sections(rawText) {
  const text = rawText.replace(/\r\n/g, "\n");
  const markers = [
    {
      key: "section1",
      re: /(?:^|\n)\s*(?:(?:SECTION|Section)\s*(?:I|1)(?!\s*\.)\b|1\.\s*Independent\s+Service\s+Auditor(?:['’]?s|s['’])?\s+Report\b|Independent\s+Service\s+Auditor(?:['’]?s|s['’])?\s+Report\b)/g,
    },
    {
      key: "section2",
      re: /(?:^|\n)\s*(?:(?:SECTION|Section)\s*(?:II|2)(?!\s*\.)\b|2\.\s*(?:Assertion\s+of|Management['’]?s?\s+Assertion)\b|Assertion\s+of\s+[^\n]*Management\b|Management['’]?s?\s+Assertion\b)/g,
    },
    {
      key: "section3",
      re: /(?:^|\n)\s*(?:(?:SECTION|Section)\s*(?:III|3)(?!\s*\.)\b|3\.\s*Description\s+of\b|Description\s+of\s+(?:the\s+)?[^\n]*(?:System|Platform|Services)\b)/g,
    },
    {
      key: "section4",
      re: /(?:^|\n)\s*(?:(?:SECTION|Section)\s*(?:IV|4)(?!\s*\.)\b|4\.\s*(?:Description\s+of\s+Criteria|Trust\s+Services\s+Criteria)|Trust\s+Services\s+Criteria,\s+Related\s+Controls|Description\s+of\s+Criteria,\s+Controls,\s+Tests)/g,
    },
    {
      key: "section5",
      re: /(?:^|\n)\s*(?:(?:SECTION|Section)\s*(?:V|5)(?!\s*\.)\b|5\.\s*Other\s+Information\s+Provided\s+by\b|Other\s+Information\s+Provided\s+by\s+(?:Management|[A-Z][\w\s.,]+)\b)/g,
    },
  ];

  function isTocLine(fullText, matchIndex) {
    const lineStart = fullText.lastIndexOf("\n", matchIndex) + 1;
    const lineEndIdx = fullText.indexOf("\n", matchIndex + 1);
    const line = fullText.slice(lineStart, lineEndIdx === -1 ? fullText.length : lineEndIdx);
    // Single-line or wrapped TOC entry with dot-leaders + trailing page number
    const nextLineEnd = lineEndIdx === -1 ? -1 : fullText.indexOf("\n", lineEndIdx + 1);
    const twoLines =
      nextLineEnd === -1
        ? fullText.slice(lineStart, lineEndIdx === -1 ? fullText.length : lineEndIdx)
        : fullText.slice(lineStart, nextLineEnd);
    return /\.{2,}\s*\d+\s*$/.test(line) || /\.{2,}\s*\d+\s*$/.test(twoLines);
  }

  const hits = [];
  let minIndexForLaterSections = 0;
  for (const m of markers) {
    const allMatches = [...text.matchAll(m.re)];
    const nonToc = allMatches.filter((hit) => !isTocLine(text, hit.index));
    // Section 3, 4, 5 must appear in order after earlier sections (never matching an inline prose reference in Section 1)
    const afterPrev =
      m.key === "section3" || m.key === "section4" || m.key === "section5"
        ? nonToc.filter((hit) => hit.index > minIndexForLaterSections)
        : nonToc;
    const chosen = afterPrev[0] ?? nonToc[0] ?? allMatches[0];
    if (chosen) {
      hits.push({ key: m.key, index: chosen.index });
      if (m.key === "section2" || m.key === "section3" || m.key === "section4") {
        minIndexForLaterSections = Math.max(minIndexForLaterSections, chosen.index);
      }
    }
  }
  hits.sort((a, b) => a.index - b.index);

  const sections = {
    section1: "",
    section2: "",
    section3: "",
    section4: "",
    section5: "",
  };

  if (hits.length === 0) {
    sections.section4 = text;
    return sections;
  }

  for (let i = 0; i < hits.length; i++) {
    const start = hits[i].index;
    const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
    sections[hits[i].key] = text.slice(start, end).trim();
  }
  return sections;
}

function parseDateSafe(str) {
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Detect report type (Type I vs Type II) and observation window length in days.
 */
export function detectReportMetadata(text, sections) {
  const front = `${sections.section1}\n${sections.section2}\n${text.slice(0, 8000)}`;
  const opinionText = `${sections.section1}\n${sections.section2}\n${text.slice(0, 12000)}`;

  // Detect observation period across US ("August 1, 2025"), Big-4 ("01 August 2025"), and ISO ("2025-08-01") dates
  const DATE_TOKEN = "(?:[A-Z][a-z]+\\s+\\d{1,2},\\s+\\d{4}|\\d{1,2}\\s+[A-Z][a-z]+\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2})";
  const periodRe = new RegExp(
    `(?:throughout\\s+the\\s+period|for\\s+the\\s+period|from|period\\s+of)\\s+(${DATE_TOKEN})\\s+(?:to|through|–|-)\\s+(${DATE_TOKEN})`,
    "i",
  );
  const periodMatch = periodRe.exec(front);

  let observationWindowDays = 0;
  let periodStart = null;
  let periodEnd = null;

  if (periodMatch) {
    const d1 = parseDateSafe(periodMatch[1]);
    const d2 = parseDateSafe(periodMatch[2]);
    if (d1 && d2 && d2 >= d1) {
      observationWindowDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      periodStart = d1.toISOString().slice(0, 10);
      periodEnd = d2.toISOString().slice(0, 10);
    }
  }

  const hasType2Cue =
    /\btype\s*(?:2|ii)\b/i.test(front) ||
    /\boperating\s+effectiveness\b/i.test(front) ||
    observationWindowDays >= 30;
  const hasType1OnlyCue =
    (/\btype\s*(?:1|i)\b/i.test(front) ||
      new RegExp(`\\bas\\s+of\\s+${DATE_TOKEN}`, "i").test(front)) &&
    !hasType2Cue;

  const reportType = hasType2Cue ? "soc2_type2" : hasType1OnlyCue ? "soc2_type1" : "unknown";

  // Prefer explicit "criteria relevant to <list>" clause (allowing wrapped lines) stopping before "(applicable..." or "set forth in TSP 100"
  const relevantCriteriaMatch = front.match(
    /criteria\s+relevant\s+to\s+([\s\S]{5,180}?)(?:\(|set\s+forth\b|\.)/i,
  );
  const criteriaSource = relevantCriteriaMatch ? relevantCriteriaMatch[1] : front;
  const criteriaInScope = CRITERIA_PATTERNS.filter((c) => c.re.test(criteriaSource)).map((c) => c.id);
  if (criteriaInScope.length === 0 && /\bCC[1-9]\.\d\b/.test(text)) {
    criteriaInScope.push("security");
  }

  const opinion = /\bqualified\s+opinion\b/i.test(opinionText)
    ? "qualified"
    : /\badverse\s+opinion\b/i.test(opinionText)
      ? "adverse"
      : /\bdisclaimer\s+of\s+opinion\b/i.test(opinionText)
        ? "disclaimer"
        : /\bunqualified\b|\bin\s+our\s+opinion\b/i.test(opinionText)
          ? "unqualified"
          : "unknown";

  return {
    report_type: reportType,
    observation_window_days: observationWindowDays,
    period_start: periodStart,
    period_end: periodEnd,
    criteria_in_scope: criteriaInScope,
    opinion,
  };
}

/**
 * Parse Section 4 into individual control/test entries and compute deterministic telemetry.
 */
export function analyzeSection4(section4Text) {
  if (!section4Text || !section4Text.trim()) {
    return {
      total_tests: 0,
      inquiry_only_pct: 0,
      screenshot_policy_pct: 0,
      primary_log_pct: 0,
      obs_reperform_pct: 0,
      cc6_cc8_tests: 0,
      cc6_cc8_inquiry_or_screenshot_only: false,
      grc_dashboard_mentions: 0,
      ipe_populations_verified: 0,
      ipe_populations_detail: [],
      exceptions_count: 0,
      no_occurrence_count: 0,
      bypass_signals: {
        change_mgmt_bypass_tested: false,
        mfa_beyond_sso_tested: false,
        cve_sla_and_pentest_tested: false,
        backup_restore_executed: false,
        continuous_endpoint_posture_tested: false,
      },
    };
  }

  // Strip trailing "Criteria to Controls Mapping" appendix if present so mapping index rows aren't counted as tests
  const mappingIdx = section4Text.search(/\n\s*Criteria\s+to\s+Controls\s+Mapping\b/i);
  const bodyText = mappingIdx > 1000 ? section4Text.slice(0, mappingIdx) : section4Text;

  // 1. Try Sensiba/mid-market criteria-subnumbered control rows (e.g., "CC1.1.1", "CC6.1.2", "A1.3.1", "PI1.1.1")
  const subCriteriaMatches = [...bodyText.matchAll(/(?:^|\n)\s*((?:CC[1-9]|A1|C1|PI1|P[1-8])\.\d+\.\d+)\b/g)];
  let subCriteriaBlocks = [];
  if (subCriteriaMatches.length >= 5) {
    subCriteriaBlocks = subCriteriaMatches
      .map((m, i) => {
        const end = i + 1 < subCriteriaMatches.length ? subCriteriaMatches[i + 1].index : bodyText.length;
        // Trim at the next major criteria section heading (e.g. "CC6.2 - ...") so it doesn't bleed into the next row's description
        let slice = bodyText.slice(m.index, end).trim();
        const resultEnd = slice.search(/(?:No\s+exceptions?\s+noted\.|Not\s+Applicable[^\n]*\.|Please\s+see\s+management['’]?s\s+response\s+in\s+Section\s+5)/i);
        if (resultEnd !== -1) {
          const tail = slice.slice(resultEnd);
          const matchLen = tail.match(/(?:No\s+exceptions?\s+noted\.|Not\s+Applicable[^\n]*\.|Please\s+see\s+management['’]?s\s+response\s+in\s+Section\s+5)/i)?.[0].length ?? 0;
          slice = slice.slice(0, resultEnd + matchLen).trim();
        }
        return slice;
      })
      .filter(
        (b) =>
          b.length >= 30 &&
          /(?:test|inquir|inspect|observ|re-?perform|exception|deviation|sample|not\s+applicable)/i.test(b),
      );
  }

  // 2. Try splitting by criteria/control ID headings (e.g., "CC6.1-01", "Control ID: ...")
  const CONTROL_HEADING_RE =
    /^(?:(?:CC[1-9]|A1|C1|PI1|P[1-8])\.\d(?:[-.\s]\w+)?\b|Control\s+(?:ID|#)?\s*[:#]?\s*[A-Z]{1,4}[-.\d]+)/i;
  const rawHeadingBlocks = bodyText
    .split(/(?=(?:^|\n)\s*(?:(?:CC[1-9]|A1|C1|PI1|P[1-8])\.\d(?:[-.\s]\w+)?\b|Control\s+(?:ID|#)?\s*[:#]?\s*[A-Z]{1,4}[-.\d]+))/im)
    .map((b) => b.trim())
    .filter(
      (b) =>
        CONTROL_HEADING_RE.test(b) &&
        b.length >= 40 &&
        /(?:test|inquir|inspect|observ|re-?perform|control|exception|deviation|sample|population)/i.test(b),
    );

  // 3. Fallback for Big-4 / EY-style monotonically numbered control tables ("1. Personnel...", "2. Background checks...")
  let numberedBlocks = [];
  const numberedMatches = [...bodyText.matchAll(/(?:^|\n)\s*(\d{1,3})\.\s+(?=[A-Z])/g)];
  const seqStarts = [];
  for (const m of numberedMatches) {
    const num = Number(m[1]);
    if (seqStarts.length === 0) {
      if (num === 1) seqStarts.push({ num, index: m.index });
    } else if (num === seqStarts[seqStarts.length - 1].num + 1) {
      seqStarts.push({ num, index: m.index });
    }
  }
  if (seqStarts.length >= 3) {
    numberedBlocks = seqStarts
      .map((s, i) => {
        const end = i + 1 < seqStarts.length ? seqStarts[i + 1].index : bodyText.length;
        return bodyText.slice(s.index, end).trim();
      })
      .filter(
        (b) =>
          b.length >= 40 &&
          /(?:test|inquir|inspect|observ|re-?perform|exception|deviation|sample|CC[1-9]\.\d|A1\.\d|C1\.\d|P\d\.\d)/i.test(b),
      );
  }

  // Pick the cleanest structural parser match
  const rawBlocks =
    subCriteriaBlocks.length >= 5
      ? subCriteriaBlocks
      : numberedBlocks.length > rawHeadingBlocks.length
        ? numberedBlocks
        : rawHeadingBlocks;
  const blocks = rawBlocks.length > 0 ? rawBlocks : [bodyText];

  const uniqueTestFingerprints = new Set();
  const uniqueExceptionFingerprints = new Set();
  let inquiryOnly = 0;
  let screenshotPolicy = 0;
  let primaryLog = 0;
  let obsReperform = 0;
  let cc6cc8Total = 0;
  let cc6cc8Weak = 0;
  let grcDashboardMentions = 0;
  let exceptionsCount = 0;
  let noOccurrenceCount = 0;
  let sampledTestsCount = 0;
  let sampleSizesDisclosedCount = 0;

  const SAMPLE_DISCLOSED_RE =
    /(?:\b(?:sample\s+of\s+\d+|\d+\s+(?:hires|new\s+hires|users|employees|personnel|changes|prs|pull\s+requests|deployments|tickets|incidents|workstations|endpoints|vendors|backups|products|data\s+centers|groups|items|samples))\b|\(\d{1,4}\))/i;

  for (const block of blocks) {
    const isCc6OrCc8 = /\b(?:CC6|CC8)\.\d\b/i.test(block);
    const hasObsReperform = OBS_REPERFORM_RE.test(block);
    const hasPrimaryLog = PRIMARY_LOG_RE.test(block);
    const hasScreenshotPolicy = SCREENSHOT_POLICY_RE.test(block);
    const hasInquiry = INQUIRY_RE.test(block);
    const hasGrcDashboard = GRC_DASHBOARD_RE.test(block);

    const fingerprint = block
      .replace(/^(?:(?:CC[1-9]|A1|C1|PI1|P[1-8])\.\d+\.\d+|\d{1,3}\.)\s*/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .slice(0, 180);
    uniqueTestFingerprints.add(fingerprint);

    if (hasGrcDashboard) {
      grcDashboardMentions += 1;
    }

    let strongest = "screenshot_policy";
    if (hasObsReperform) {
      strongest = "obs_reperform";
      obsReperform += 1;
    } else if (hasPrimaryLog && !hasGrcDashboard) {
      strongest = "primary_log";
      primaryLog += 1;
    } else if (hasScreenshotPolicy || hasGrcDashboard) {
      strongest = "screenshot_policy";
      screenshotPolicy += 1;
    } else if (hasInquiry) {
      strongest = "inquiry_only";
      inquiryOnly += 1;
    } else {
      screenshotPolicy += 1;
    }

    if (isCc6OrCc8) {
      cc6cc8Total += 1;
      if (strongest === "inquiry_only" || strongest === "screenshot_policy") {
        cc6cc8Weak += 1;
      }
    }

    if (/\bsample\b/i.test(block)) {
      sampledTestsCount += 1;
      if (SAMPLE_DISCLOSED_RE.test(block)) {
        sampleSizesDisclosedCount += 1;
      }
    }

    const withoutCleanResults = block.replace(NO_EXCEPTION_RE, "");
    if (EXCEPTION_POSITIVE_RE.test(withoutCleanResults)) {
      // Deduplicate identical exception text repeated across multiple criteria rows (common in Sensiba/Drata matrices)
      const excMatch = withoutCleanResults.match(/(?:exceptions?|deviations?)\s+noted[^]{0,160}/i);
      const excKey = excMatch
        ? excMatch[0]
            .replace(/---\s*PAGE\s+\d+\s*---/gi, " ")
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase()
            .slice(0, 72)
        : fingerprint;
      if (!uniqueExceptionFingerprints.has(excKey)) {
        uniqueExceptionFingerprints.add(excKey);
        exceptionsCount += 1;
      }
    }
    if (NO_OCCURRENCE_RE.test(block)) {
      noOccurrenceCount += 1;
    }
  }

  const totalTests = blocks.length;
  // Normalize percentages so they deterministically sum to 100
  const rawPcts = [
    { k: "inquiry_only_pct", v: (inquiryOnly / totalTests) * 100 },
    { k: "screenshot_policy_pct", v: (screenshotPolicy / totalTests) * 100 },
    { k: "primary_log_pct", v: (primaryLog / totalTests) * 100 },
    { k: "obs_reperform_pct", v: (obsReperform / totalTests) * 100 },
  ];
  const floored = rawPcts.map((p) => ({ k: p.k, base: Math.floor(p.v), rem: p.v - Math.floor(p.v) }));
  let remainder = 100 - floored.reduce((s, p) => s + p.base, 0);
  floored
    .slice()
    .sort((a, b) => b.rem - a.rem)
    .forEach((item) => {
      if (remainder > 0) {
        item.base += 1;
        remainder -= 1;
      }
    });
  const pctMap = Object.fromEntries(floored.map((p) => [p.k, p.base]));

  // IPE population verification detection across the 5 core Type II populations
  const ipeDetail = POPULATION_PATTERNS.map((pop) => {
    const matchedBlock = blocks.some((b) => pop.topicRe.test(b) && pop.ipeRe.test(b));
    return { population: pop.id, verified_in_text: matchedBlock };
  });
  const ipeVerifiedCount = ipeDetail.filter((d) => d.verified_in_text).length;

  // Bypass closure signals
  const bypassSignals = {
    change_mgmt_bypass_tested:
      /\b(?:force[- ]?push|direct\s+push|bypass\s+branch\s+protection|admin\s+override|direct\s+production\s+(?:sql|database|change)|blocked\s+direct\s+push|automatically\s+blocked\s+for\s+deployment)\b/i.test(
        bodyText,
      ),
    mfa_beyond_sso_tested:
      /\b(?:break[- ]?glass|emergency\s+(?:access\s+)?credentials?|root\s+account|non-?(?:sso|scim)|service\s+account|privileged\s+mfa|hardware\s+key|security\s+key|passkey|2fa\s+(?:enforced|verified)\s+across)\b/i.test(
        bodyText,
      ),
    cve_sla_and_pentest_tested:
      /\b(?:penetration\s+test|pen\s*test)\b/i.test(bodyText) &&
      /\b(?:sl[ao]s?|remediat(?:ed|ion)\s+within\s+\d+\s+days?|critical\s+and\s+high\s+vulnerabilit)\b/i.test(bodyText),
    backup_restore_executed:
      /\b(?:(?:backup|data)\s+restor(?:e|ation)\s+tests?|restore\s+tests?\s+(?:are|were)\s+(?:periodically\s+)?performed|restor(?:ed|ing)\s+(?:a\s+)?(?:recent\s+)?(?:database|db|snapshot|backup)|recovery\s+test\s+(?:executed|performed|completed))\b/i.test(
        bodyText,
      ),
    continuous_endpoint_posture_tested:
      /\b(?:continuous(?:ly)?\s+(?:monitor|check|posture|attest)|signed\s+posture|100%\s+of\s+(?:workforce|employee|in-scope)\s+(?:endpoints?|laptops?|workstations?)|filevault.*(?:screen\s*lock|firewall))\b/is.test(
        bodyText,
      ),
  };

  return {
    total_tests: totalTests,
    unique_tests: uniqueTestFingerprints.size,
    inquiry_only_pct: pctMap.inquiry_only_pct,
    screenshot_policy_pct: pctMap.screenshot_policy_pct,
    primary_log_pct: pctMap.primary_log_pct,
    obs_reperform_pct: pctMap.obs_reperform_pct,
    cc6_cc8_tests: cc6cc8Total,
    cc6_cc8_inquiry_or_screenshot_only: cc6cc8Total > 0 && cc6cc8Weak === cc6cc8Total,
    grc_dashboard_mentions: grcDashboardMentions,
    ipe_populations_verified: ipeVerifiedCount,
    ipe_populations_detail: ipeDetail,
    sampled_tests_count: sampledTestsCount,
    sample_sizes_disclosed_count: sampleSizesDisclosedCount,
    exceptions_count: exceptionsCount,
    no_occurrence_count: noOccurrenceCount,
    bypass_signals: bypassSignals,
  };
}

/**
 * Build a complete local digest for LLM grading.
 */
export function buildSoc2Digest(filePath) {
  const { text, extractor } = extractTextFromFile(filePath);
  const sections = splitSoc2Sections(text);
  const metadata = detectReportMetadata(text, sections);
  const section4 = analyzeSection4(sections.section4 || text);
  const compliancePlatformMentions = (
    text.match(/\b(?:vanta|drata|secureframe|sprinto|thoropass|tugboat\s+logic)\b/gi) || []
  ).length;

  const trim = (s, max) => (s.length <= max ? s : `${s.slice(0, max)}\n...[truncated ${s.length - max} chars]`);

  return {
    extractor,
    source_file: path.basename(filePath),
    character_count: text.length,
    metadata,
    section4_telemetry: {
      ...section4,
      compliance_platform_mentions: compliancePlatformMentions,
    },
    excerpts: {
      section1_opinion: trim(sections.section1, 3500),
      section3_system_description: trim(sections.section3, 10000),
      section4_sample: trim(sections.section4 || text, 14000),
    },
  };
}

// CLI entrypoint
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  let outPath = null;
  if (outIdx !== -1) {
    outPath = args[outIdx + 1];
    args.splice(outIdx, 2);
  }
  const inputPath = args[0];
  if (!inputPath) {
    console.error("Usage: node scripts/extract-soc2.mjs <report.pdf|txt|md> [--out digest.json]");
    process.exit(1);
  }
  try {
    const digest = buildSoc2Digest(inputPath);
    const json = JSON.stringify(digest, null, 2);
    if (outPath) {
      fs.writeFileSync(outPath, `${json}\n`, "utf8");
      console.error(`Wrote local SOC 2 digest to ${outPath} (${digest.section4_telemetry.total_tests} tests parsed).`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
