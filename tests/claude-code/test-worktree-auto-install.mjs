// P0-2 regression tests: using-git-worktrees SKILL.md must never instruct
// (or leave an unconditional shell fragment implying) an automatic
// package-manager install during Step 2 (Project Setup).
//
// IMPORTANT LIMITATION: SKILL.md is prose consumed by a model, not
// executable code. These are static-content assertions on the skill's text
// — they verify the *instructions* an agent would read, not the agent's
// actual runtime behavior. They cannot execute "the skill" (that would mean
// running a live Superpowers/Claude Code session, which is out of scope
// here). True behavioral verification — that an agent reading this skill
// really does stop and ask before installing — requires either a live,
// separately authorized Superpowers session (see
// tests/claude-code/test-worktree-native-preference.sh for that style of
// test) or a future automated harness. Do not treat a PASS here as proof of
// runtime behavior; treat it as proof the documented instructions are
// present and the dangerous unconditional-install pattern is gone.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const skillPath = resolve(repoRoot, 'skills/using-git-worktrees/SKILL.md');
const skillText = readFileSync(skillPath, 'utf8');

// Only Step 2 is in scope for these assertions (Steps 0/1/3 are untouched
// by P0-2 and may legitimately mention npm/cargo/etc. elsewhere, e.g. the
// Step 3 test-running example — which is unrelated to installing packages).
function step2Text() {
  const start = skillText.indexOf('## Step 2: Project Setup');
  const end = skillText.indexOf('## Step 3:');
  assert.ok(start !== -1, 'Step 2 heading must exist');
  assert.ok(end !== -1 && end > start, 'Step 3 heading must exist after Step 2');
  return skillText.slice(start, end);
}

test('(1) no bare unconditional "npm install" invocation survives in Step 2', () => {
  const step2 = step2Text();
  assert.ok(
    !/if\s*\[\s*-f\s*package\.json\s*\]\s*;\s*then\s*npm install\s*;\s*fi/.test(step2),
    'the old unconditional `if [ -f package.json ]; then npm install; fi` pattern must be gone'
  );
});

test('(2) Step 2 documents the REQUEST_CAPABILITY block and its required fields', () => {
  const step2 = step2Text();
  assert.match(step2, /REQUEST_CAPABILITY/);
  for (const field of ['type: package_install', 'ecosystem:', 'command:', 'working_directory:', 'reason: project_setup', 'detected_manifest:']) {
    assert.ok(step2.includes(field), `Step 2 must document the "${field}" field`);
  }
});

test('(3) Step 2 explicitly states installation must not proceed without authorization', () => {
  const step2 = step2Text();
  assert.ok(/explicit authorization/i.test(step2), 'must mention requiring explicit authorization');
  assert.ok(/do not proceed until/i.test(step2), 'must explicitly state install must not proceed without it');
});

test('(4) no bare unconditional "cargo build" invocation survives in Step 2', () => {
  const step2 = step2Text();
  assert.ok(
    !/if\s*\[\s*-f\s*Cargo\.toml\s*\]\s*;\s*then\s*cargo build\s*;\s*fi/.test(step2),
    'the old unconditional `if [ -f Cargo.toml ]; then cargo build; fi` pattern must be gone'
  );
});

test('(5) no bare unconditional "pip install" invocation survives in Step 2', () => {
  const step2 = step2Text();
  assert.ok(
    !/if\s*\[\s*-f\s*requirements\.txt\s*\]\s*;\s*then\s*pip install[^;]*;\s*fi/.test(step2),
    'the old unconditional `if [ -f requirements.txt ]; then pip install ...; fi` pattern must be gone'
  );
});

test('(6) no bare unconditional "poetry install" invocation survives in Step 2', () => {
  const step2 = step2Text();
  assert.ok(
    !/if\s*\[\s*-f\s*pyproject\.toml\s*\]\s*;\s*then\s*poetry install\s*;\s*fi/.test(step2),
    'the old unconditional `if [ -f pyproject.toml ]; then poetry install; fi` pattern must be gone'
  );
});

test('(7) no bare unconditional "go mod download" invocation survives in Step 2', () => {
  const step2 = step2Text();
  assert.ok(
    !/if\s*\[\s*-f\s*go\.mod\s*\]\s*;\s*then\s*go mod download\s*;\s*fi/.test(step2),
    'the old unconditional `if [ -f go.mod ]; then go mod download; fi` pattern must be gone'
  );
});

test('(8) Step 2 instructs fail-closed handling of ambiguous/generic approval language', () => {
  const step2 = step2Text();
  // A malformed/garbled capability-request example is not something this
  // static test can "execute" — instead we assert the skill text instructs
  // the agent not to treat vague continuation language as authorization.
  assert.ok(
    /generic continuation language/i.test(step2) || /do not treat/i.test(step2),
    'must instruct not to treat vague continuation language as authorization'
  );
  assert.ok(
    /clearly and specifically/i.test(step2),
    'must require the approval to be clearly and specifically about the install'
  );
});

test('(9) the "command" field is documented as non-executable/display-only', () => {
  const step2 = step2Text();
  assert.ok(
    /command:.*display\/audit-only|display\/audit-only.*command/i.test(step2.replace(/\n/g, ' ')) ||
    /never executed/i.test(step2),
    'the command field must be documented as display-only / never executed'
  );
  assert.ok(/never executed via string interpolation/i.test(step2), 'must explicitly rule out string-interpolated execution');
});

test('(10) the "working_directory" field is documented as required and an absolute path', () => {
  const step2 = step2Text();
  assert.ok(/working_directory:\s*<absolute path/i.test(step2), 'working_directory must be documented as an absolute path');
});

test('(11) an npx / remote-code-execution caution note is present', () => {
  const step2 = step2Text();
  assert.ok(/npx/i.test(step2), 'must mention npx explicitly');
  assert.ok(/remote.?code/i.test(step2) || /remote code/i.test(step2), 'must characterize it as remote-code-execution-shaped');
  assert.ok(/same caution/i.test(step2), 'must instruct treating it with at least the same caution as a package install');
});

test('Quick Reference "no manifest" row is still accurate (not touched unless inconsistent)', () => {
  assert.ok(
    skillText.includes('| No package.json/Cargo.toml | Skip dependency install |'),
    'the no-manifest quick-reference row should still read "Skip dependency install" (still accurate: nothing detected -> nothing proposed)'
  );
});
