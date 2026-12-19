#!/usr/bin/env node
// check-limits-drift.mjs
//
// The Limits page renders src/data/plan-limits.json, which is GENERATED from the
// core repo's single source of truth:
//   core/packages/shared/src/limits/plan-limits.ts  (STATIC_PLAN_LIMITS)
// via `node scripts/export-plan-limits.mjs --docs` (run from the core repo).
//
// This script turns that cross-repo contract into a checkable one: it re-derives
// the published row from core and fails (exit 1) listing every drifted value.
// Before the data file existed the docs table was hand-written and HAD drifted.
//
// The contract is FREE-ONLY. Every account gets the `free` row, and it is the
// only row the docs publish: the committed JSON must contain `plans.free` and
// no other tier. A file that still carries another tier fails here, so a tier
// that is not published cannot ride along in this repo unnoticed.
//
// Core is a sibling checkout (<workspace>/core + <workspace>/docs). When core
// isn't present — e.g. a docs-only CI job or a contributor who cloned just this
// repo — the check SKIPS with exit 0 rather than failing on something the run
// cannot verify. Set REQUIRE_CORE=1 to turn that skip into a hard failure.
//
// Cross-platform: plain Node, no shell-isms, no deps. Runs on Windows too.
// Usage: `node scripts/check-limits-drift.mjs` or `pnpm check:limits`.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, '..');
const dataPath = join(repoRoot, 'src', 'data', 'plan-limits.json');

const corePath = process.env.CORE_REPO
  ? resolve(process.env.CORE_REPO)
  : resolve(repoRoot, '..', 'core');
const canonicalPath = join(corePath, 'packages', 'shared', 'dist', 'limits', 'plan-limits.js');

if (!existsSync(dataPath)) {
  console.error(`FAIL: ${dataPath} is missing. Regenerate it from the core repo:`);
  console.error('  node scripts/export-plan-limits.mjs --docs');
  process.exit(1);
}

if (!existsSync(canonicalPath)) {
  const msg =
    `core repo not found at ${corePath} (looked for packages/shared/dist/limits/plan-limits.js).\n` +
    'Build it with `npm run build:packages` in core, or set CORE_REPO=<path>.';
  if (process.env.REQUIRE_CORE === '1') {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`SKIP: limits drift check — ${msg}`);
  process.exit(0);
}

const { STATIC_PLAN_LIMITS } = await import(pathToFileURL(canonicalPath).href);
const committed = JSON.parse(readFileSync(dataPath, 'utf8'));

const PUBLISHED_PLAN = 'free';
const drift = [];

const canonical = STATIC_PLAN_LIMITS[PUBLISHED_PLAN];
if (!canonical) {
  console.error(`FAIL: core no longer defines a "${PUBLISHED_PLAN}" row in STATIC_PLAN_LIMITS.`);
  process.exit(1);
}

const mirrored = committed.plans?.[PUBLISHED_PLAN];
if (!mirrored) {
  drift.push(`plans.${PUBLISHED_PLAN}: missing from the committed JSON entirely`);
} else {
  for (const [dim, expected] of Object.entries(canonical)) {
    const actual = mirrored[dim];
    if (actual !== expected) {
      drift.push(`plans.${PUBLISHED_PLAN}.${dim}: docs has ${JSON.stringify(actual)}, core says ${JSON.stringify(expected)}`);
    }
  }
  // A dimension REMOVED from core but still mirrored here would silently keep
  // rendering a limit that no longer exists.
  for (const dim of Object.keys(mirrored)) {
    if (!(dim in canonical)) {
      drift.push(`plans.${PUBLISHED_PLAN}.${dim}: present in docs but no longer defined in core`);
    }
  }
}

for (const plan of Object.keys(committed.plans ?? {})) {
  if (plan !== PUBLISHED_PLAN) {
    drift.push(`plans.${plan}: only "${PUBLISHED_PLAN}" is published — this tier must not be in the docs repo`);
  }
}

if (drift.length > 0) {
  console.error('FAIL: docs limits have drifted from core.\n');
  for (const d of drift) console.error(`  - ${d}`);
  console.error('\nRegenerate from the core repo:');
  console.error('  node scripts/export-plan-limits.mjs --docs');
  process.exit(1);
}

console.log(`OK: limits match core (${Object.keys(canonical).length} dimensions on the published "${PUBLISHED_PLAN}" row).`);
