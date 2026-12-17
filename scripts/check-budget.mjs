// Checks a built frontend against frontend/performance-budget.json:
// what the page loads before it can show a document, and what the build
// weighs in total. Usage: node scripts/check-budget.mjs PROFILE
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const profile = process.argv[2];
const distribution = join(
  root,
  profile === 'light' ? 'internal/web/dist-light' : 'internal/web/dist',
);
const budget = JSON.parse(readFileSync(join(root, 'frontend/performance-budget.json'), 'utf8'));
const totalBudget = budget.totalMegabytes[profile];
if (totalBudget === undefined) {
  console.error(`usage: check-budget.mjs ${Object.keys(budget.totalMegabytes).join('|')}`);
  process.exit(2);
}

const manifest = JSON.parse(readFileSync(join(distribution, '.vite/manifest.json'), 'utf8'));

/** The files the page requests before any dynamic import. */
function initialFiles(entry, seen = new Set(), files = new Set()) {
  if (seen.has(entry)) {
    return files;
  }
  seen.add(entry);
  const chunk = manifest[entry];
  files.add(chunk.file);
  for (const stylesheet of chunk.css ?? []) {
    files.add(stylesheet);
  }
  for (const imported of chunk.imports ?? []) {
    initialFiles(imported, seen, files);
  }
  return files;
}

function sizeOf(directory) {
  return readdirSync(directory, { withFileTypes: true }).reduce((sum, entry) => {
    const path = join(directory, entry.name);
    return sum + (entry.isDirectory() ? sizeOf(path) : statSync(path).size);
  }, 0);
}

const initial = [...initialFiles('index.html')].reduce(
  (sum, file) => sum + gzipSync(readFileSync(join(distribution, file))).length,
  0,
);
const checks = [
  {
    name: 'initial page, compressed',
    actual: initial / 1000,
    limit: budget.initialCompressedKilobytes,
    unit: 'kB',
  },
  { name: 'whole build', actual: sizeOf(distribution) / 1_000_000, limit: totalBudget, unit: 'MB' },
];

let failed = false;
for (const check of checks) {
  const over = check.actual > check.limit;
  failed ||= over;
  console.log(
    `${profile}: ${check.name}: ${check.actual.toFixed(1)} ${check.unit} of ${check.limit} ${check.unit}${over ? ' - OVER BUDGET' : ''}`,
  );
}
process.exit(failed ? 1 : 0);
