// Runs every test-*.js suite in this directory as a child process and reports a
// combined pass/fail summary. Each suite already exits non-zero on failure (see
// their individual `process.exit(failed > 0 ? 1 : 0)` calls), so this is a thin
// aggregator - it exists so `node tests/run-all.js` is a single, memorable
// entry point instead of having to know every suite's filename.
//
// No test framework dependency on purpose - see AGENTS.md's "No build/lint/test
// tooling" section for why (no network access to install one, and the logic
// under test is simple enough that plain assert + console.error pulls its weight).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = __dirname;
const suites = fs.readdirSync(dir)
  .filter(f => f.startsWith('test-') && f.endsWith('.js'))
  .sort();

if (suites.length === 0) {
  console.log('No test-*.js suites found in tests/.');
  process.exit(0);
}

let anyFailed = false;

for (const suite of suites) {
  console.log(`\n=== ${suite} ===`);
  const result = spawnSync(process.execPath, [path.join(dir, suite)], { stdio: 'inherit' });
  if (result.status !== 0) anyFailed = true;
}

console.log('\n' + (anyFailed ? '✗ One or more test suites failed.' : '✓ All test suites passed.'));
process.exit(anyFailed ? 1 : 0);
