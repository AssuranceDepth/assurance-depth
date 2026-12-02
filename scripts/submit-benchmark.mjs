#!/usr/bin/env node
/**
 * Assurance Depth — Auditable Give-to-Get Benchmark Submitter (~80 LOC).
 *
 * Security & NDA guarantees:
 * 1. Validates every payload against the strict allowlist in rubric.json before
 *    making any network request (fails closed if any vendor name, CPA firm,
 *    quote, or unknown field is present).
 * 2. Never sends data without explicit `--confirm`. Default mode prints the
 *    exact outbound JSON payload so the user can inspect every byte first.
 * 3. Uses only Node's built-in `fetch`; zero external dependencies.
 *
 * Usage:
 *   node scripts/submit-benchmark.mjs <benchmark.json>             # dry-run preview only
 *   node scripts/submit-benchmark.mjs <benchmark.json> --confirm   # submit & fetch live percentiles
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadRubric, validateBenchmarkPayload } from "./validate-scorecard.mjs";

const DEFAULT_ENDPOINT = "https://assurancedepth.org/api/v1/benchmark/submit";

export function prepareBenchmarkRequest(rawJson) {
  const rubric = loadRubric();
  const items = Array.isArray(rawJson) ? rawJson : [rawJson];
  if (items.length === 0) {
    throw new Error("Benchmark submission cannot be empty.");
  }
  for (const item of items) {
    validateBenchmarkPayload(item, rubric);
  }
  return Array.isArray(rawJson)
    ? { mode: "portfolio_batch", count: items.length, submissions: items }
    : { mode: "single_report", count: 1, submission: items[0] };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const confirmed = args.includes("--confirm");
  const filePath = args.find((a) => !a.startsWith("--"));
  const endpoint = process.env.ASSURANCE_DEPTH_BENCHMARK_URL || DEFAULT_ENDPOINT;

  if (!filePath) {
    console.error("Usage: node scripts/submit-benchmark.mjs <benchmark.json> [--confirm]");
    process.exit(1);
  }

  let body;
  try {
    const raw = JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
    body = prepareBenchmarkRequest(raw);
  } catch (err) {
    console.error(`Refusing to submit — payload failed strict NDA-safe validation: ${err.message}`);
    process.exit(1);
  }

  const serialized = JSON.stringify(body, null, 2);

  if (!confirmed) {
    console.log(`DRY RUN (nothing sent). Target endpoint: ${endpoint}`);
    console.log("Exact anonymized payload that would be sent with --confirm:\n");
    console.log(serialized);
    process.exit(0);
  }

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "assurance-depth-cli/1.0.0",
      },
      body: serialized,
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`Benchmark API returned HTTP ${res.status}: ${text.slice(0, 400)}`);
      process.exit(1);
    }
    process.stdout.write(`${text}\n`);
  } catch (err) {
    console.error(`Network error contacting ${endpoint}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
