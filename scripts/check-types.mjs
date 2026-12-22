#!/usr/bin/env node
/**
 * Type check with a ratchet: the app had type errors before this check existed, so instead
 * of failing on all of them it fails only when a file has MORE errors than it had in
 * scripts/type-errors-baseline.json. Old errors can stay; new ones can't get in.
 *
 *   npm run typecheck            check (used by CI)
 *   npm run typecheck -- --update   rewrite the baseline after fixing errors (counts only go down)
 *
 * Note: next.config.ts has typescript.ignoreBuildErrors, so `next build` does not catch these.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const baselinePath = fileURLToPath(new URL('./type-errors-baseline.json', import.meta.url));
const update = process.argv.includes('--update');

const result = spawnSync('npx', ['tsc', '--noEmit', '-p', 'tsconfig.json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
const errorLines = output.split('\n').filter((line) => /^\S.*\(\d+,\d+\): error TS\d+/.test(line));

if (result.status !== 0 && errorLines.length === 0) {
  console.error('tsc failed without reporting type errors:\n' + output);
  process.exit(1);
}

const counts = {};
for (const line of errorLines) {
  const file = line.slice(0, line.indexOf('('));
  counts[file] = (counts[file] ?? 0) + 1;
}
const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

if (update) {
  writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + '\n');
  console.log(`Baseline written: ${errorLines.length} errors in ${Object.keys(sorted).length} files.`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
const worse = Object.entries(sorted).filter(([file, n]) => n > (baseline[file] ?? 0));
const baselineTotal = Object.values(baseline).reduce((a, b) => a + b, 0);

if (worse.length > 0) {
  console.error('New TypeScript errors (more than the baseline allows):\n');
  for (const [file] of worse) {
    console.error(`${file}: ${counts[file]} errors (baseline ${baseline[file] ?? 0})`);
    for (const line of errorLines.filter((l) => l.startsWith(`${file}(`))) console.error(`  ${line}`);
  }
  console.error('\nFix the new errors. (Do not raise the baseline to make this pass.)');
  process.exit(1);
}

console.log(`Type check OK: ${errorLines.length} known errors (baseline ${baselineTotal}), none new.`);
if (errorLines.length < baselineTotal) {
  console.log('Fewer errors than the baseline. Run `npm run typecheck -- --update` to lock in the improvement.');
}
