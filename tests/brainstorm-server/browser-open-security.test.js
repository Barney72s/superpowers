// P0-1 regression tests: BRAINSTORM_OPEN_CMD command-injection fix.
//
// These tests exercise maybeOpenBrowser() in isolation by stubbing
// child_process.exec/execFile before requiring server.cjs (the server's
// `require('child_process')` returns the same singleton exports object, so
// mutating its methods here intercepts calls made inside the module). No
// real browser or subprocess is ever launched. Every test's core assertion
// is a version of: "the malicious / attacker-influenced input never reached
// anything that could interpret it as a shell command."
//
// Convention follows the existing lightweight runner used elsewhere in this
// directory (see browser-launcher.test.js): plain `assert`, no external
// test framework or dependency.

const assert = require('assert');
const fs = require('fs');

const SERVER_PATH = require.resolve('../../skills/brainstorming/scripts/server.cjs');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (e) {
    console.log(`  FAIL: ${name}`);
    console.log(`    ${e.message}`);
    failed++;
  }
}

// Save/restore only the env keys we touch, defaulting unset ones to deleted.
function withEnv(overrides, fn) {
  const keys = Object.keys(overrides);
  const saved = {};
  for (const k of keys) saved[k] = process.env[k];
  for (const k of keys) {
    if (overrides[k] === undefined) delete process.env[k];
    else process.env[k] = overrides[k];
  }
  try {
    return fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

// Runs maybeOpenBrowser() once against a fresh module instance (so the
// internal `browserOpened` latch is reset) with the given env overrides and
// child_process stubs installed. Returns the recorded calls plus stderr
// lines logged during the call.
function runMaybeOpenBrowser(envOverrides) {
  const cp = require('child_process');
  const execCalls = [];
  const execFileCalls = [];
  const originalExec = cp.exec;
  const originalExecFile = cp.execFile;
  const originalErrorLog = console.error;
  const stderrLines = [];
  cp.exec = (...args) => { execCalls.push(args); };
  cp.execFile = (...args) => { execFileCalls.push(args); };
  console.error = (...args) => { stderrLines.push(args.map(String).join(' ')); };

  const baseEnv = {
    BRAINSTORM_OPEN: '1',
    BRAINSTORM_OPEN_CMD: undefined,
    BRAINSTORM_OPEN_BIN: undefined,
    BRAINSTORM_OPEN_ARGS: undefined,
    BRAINSTORM_HOST: undefined, // default: 127.0.0.1 (loopback, required to proceed)
    ...envOverrides
  };

  try {
    return withEnv(baseEnv, () => {
      delete require.cache[SERVER_PATH];
      const mod = require(SERVER_PATH);
      assert.strictEqual(typeof mod.maybeOpenBrowser, 'function', 'server.cjs must export maybeOpenBrowser for testing');
      mod.maybeOpenBrowser();
      return { execCalls, execFileCalls, stderrLines };
    });
  } finally {
    cp.exec = originalExec;
    cp.execFile = originalExecFile;
    console.error = originalErrorLog;
    delete require.cache[SERVER_PATH];
  }
}

function assertNeverExecuted(execCalls, label) {
  assert.strictEqual(execCalls.length, 0, `${label}: cp.exec must never be called`);
}

(async () => {
  console.log('\n--- Browser Open Security (P0-1: BRAINSTORM_OPEN_CMD) ---');

  const injectionPayloads = {
    'semicolon (;)': ';touch /tmp/pwned;',
    '&&': 'true && touch /tmp/pwned',
    'pipe (|)': 'true | touch /tmp/pwned',
    'redirect (>)': 'true > /tmp/pwned',
    'dollar ($)': '$HOME/pwned',
    'command substitution ($())': '$(touch /tmp/pwned)',
    'backticks (`)': '`touch /tmp/pwned`'
  };

  // (1) malicious BRAINSTORM_OPEN_CMD string is never passed to exec at all.
  await test('malicious BRAINSTORM_OPEN_CMD is never executed', () => {
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_CMD: 'echo hi; touch /tmp/pwned'
    });
    assertNeverExecuted(execCalls, 'malicious BRAINSTORM_OPEN_CMD');
    for (const call of execFileCalls) {
      const flatArgs = JSON.stringify(call);
      assert(!flatArgs.includes('touch /tmp/pwned'), 'payload must not appear in any execFile call');
    }
  });

  // (2)-(8) each individual injection metacharacter class, via BRAINSTORM_OPEN_CMD.
  for (const [label, payload] of Object.entries(injectionPayloads)) {
    await test(`command injection via ${label} in BRAINSTORM_OPEN_CMD is never executed`, () => {
      const { execCalls } = runMaybeOpenBrowser({
        BRAINSTORM_OPEN_CMD: `real-browser-launcher ${payload}`
      });
      assertNeverExecuted(execCalls, `BRAINSTORM_OPEN_CMD with ${label}`);
    });
  }

  // (9) malicious URL content (attacker-influenced via BRAINSTORM_TOKEN) is
  // passed only as inert argv data to execFile, never through exec/a shell.
  await test('malicious URL content is passed as inert argv data, never through a shell', () => {
    const maliciousToken = ';touch /tmp/pwned;$(id)`whoami`';
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'fake-browser',
      BRAINSTORM_TOKEN: maliciousToken
    });
    assertNeverExecuted(execCalls, 'malicious URL via BRAINSTORM_TOKEN');
    assert.strictEqual(execFileCalls.length, 1, 'execFile should be called exactly once');
    const [bin, args] = execFileCalls[0];
    assert.strictEqual(bin, 'fake-browser');
    const url = args[args.length - 1];
    assert(url.includes(maliciousToken), 'the malicious token must appear verbatim as inert argv data');
    // Must be a single argv element (not concatenated/split by the shell
    // metacharacters it contains) — execFile never invokes a shell to parse it.
    assert.strictEqual(args.filter(a => a.includes('touch')).length, 1, 'the payload must occupy exactly one argv slot');
  });

  // (10) BRAINSTORM_OPEN_BIN alone, no ARGS.
  await test('BRAINSTORM_OPEN_BIN alone (no ARGS) launches via execFile with just the URL', () => {
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'firefox'
    });
    assertNeverExecuted(execCalls, 'BRAINSTORM_OPEN_BIN alone');
    assert.strictEqual(execFileCalls.length, 1);
    const [bin, args] = execFileCalls[0];
    assert.strictEqual(bin, 'firefox');
    assert.strictEqual(args.length, 1, 'only the URL should be passed when BRAINSTORM_OPEN_ARGS is unset');
  });

  // (11) BRAINSTORM_OPEN_BIN as a Windows path with spaces.
  await test('BRAINSTORM_OPEN_BIN as a Windows path with spaces is passed as a single argv/bin value', () => {
    const winBin = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: winBin
    });
    assertNeverExecuted(execCalls, 'Windows path BRAINSTORM_OPEN_BIN');
    assert.strictEqual(execFileCalls.length, 1);
    const [bin] = execFileCalls[0];
    assert.strictEqual(bin, winBin, 'the path with spaces must reach execFile unsplit, as bin');
  });

  // (12) BRAINSTORM_OPEN_BIN as a Unix path.
  await test('BRAINSTORM_OPEN_BIN as a Unix path launches via execFile', () => {
    const unixBin = '/usr/bin/google-chrome';
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: unixBin
    });
    assertNeverExecuted(execCalls, 'Unix path BRAINSTORM_OPEN_BIN');
    assert.strictEqual(execFileCalls.length, 1);
    const [bin] = execFileCalls[0];
    assert.strictEqual(bin, unixBin);
  });

  // (13) BRAINSTORM_OPEN_ARGS with spaces in an element.
  await test('BRAINSTORM_OPEN_ARGS element with spaces is preserved as one argv element', () => {
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'launcher',
      BRAINSTORM_OPEN_ARGS: JSON.stringify(['--profile', 'my profile dir'])
    });
    assertNeverExecuted(execCalls, 'BRAINSTORM_OPEN_ARGS with spaces');
    const [, args] = execFileCalls[0];
    assert.strictEqual(args[0], '--profile');
    assert.strictEqual(args[1], 'my profile dir', 'the spaced value must survive as a single argv element');
  });

  // (14) BRAINSTORM_OPEN_ARGS with quote characters in an element.
  await test('BRAINSTORM_OPEN_ARGS element with quote characters is preserved verbatim', () => {
    const quoted = `it's a "test"`;
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'launcher',
      BRAINSTORM_OPEN_ARGS: JSON.stringify([quoted])
    });
    assertNeverExecuted(execCalls, 'BRAINSTORM_OPEN_ARGS with quotes');
    const [, args] = execFileCalls[0];
    assert.strictEqual(args[0], quoted, 'quote characters must not be stripped/escaped — no shell involved');
  });

  // (15) BRAINSTORM_OPEN_ARGS with multiple elements, order preserved.
  await test('BRAINSTORM_OPEN_ARGS with multiple elements preserves order, URL last', () => {
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'launcher',
      BRAINSTORM_OPEN_ARGS: JSON.stringify(['--a', '--b', '--c'])
    });
    assertNeverExecuted(execCalls, 'BRAINSTORM_OPEN_ARGS multi-element');
    const [, args] = execFileCalls[0];
    assert.deepStrictEqual(args.slice(0, 3), ['--a', '--b', '--c']);
    assert(args[3].startsWith('http://'), 'the URL must be appended last');
    assert.strictEqual(args.length, 4);
  });

  // (16) invalid (non-JSON) BRAINSTORM_OPEN_ARGS -> fail closed, no launch.
  await test('non-JSON BRAINSTORM_OPEN_ARGS fails closed (no launch at all)', () => {
    const { execCalls, execFileCalls, stderrLines } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'launcher',
      BRAINSTORM_OPEN_ARGS: '{not valid json'
    });
    assertNeverExecuted(execCalls, 'non-JSON BRAINSTORM_OPEN_ARGS');
    assert.strictEqual(execFileCalls.length, 0, 'execFile must not be called either — fail closed, not a fallback launch');
    assert(stderrLines.some(l => /BRAINSTORM_OPEN_ARGS/.test(l)), 'a diagnostic must be logged to stderr');
  });

  // (17) valid JSON but not an array -> fail closed.
  await test('BRAINSTORM_OPEN_ARGS as valid JSON non-array fails closed', () => {
    const { execCalls, execFileCalls, stderrLines } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'launcher',
      BRAINSTORM_OPEN_ARGS: JSON.stringify({ not: 'an array' })
    });
    assertNeverExecuted(execCalls, 'non-array BRAINSTORM_OPEN_ARGS');
    assert.strictEqual(execFileCalls.length, 0);
    assert(stderrLines.length > 0, 'a diagnostic must be logged to stderr');
  });

  // (18) array containing a non-string element -> fail closed.
  await test('BRAINSTORM_OPEN_ARGS array with a non-string element fails closed', () => {
    const { execCalls, execFileCalls, stderrLines } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_BIN: 'launcher',
      BRAINSTORM_OPEN_ARGS: JSON.stringify(['--ok', 42, '--also-ok'])
    });
    assertNeverExecuted(execCalls, 'BRAINSTORM_OPEN_ARGS with non-string element');
    assert.strictEqual(execFileCalls.length, 0);
    assert(stderrLines.length > 0, 'a diagnostic must be logged to stderr');
  });

  // (19) neither BRAINSTORM_OPEN_BIN nor BRAINSTORM_OPEN_CMD set -> falls
  // through to the existing default launcher, unchanged.
  await test('neither BIN nor CMD set falls through to the default platform launcher', () => {
    const { execCalls, execFileCalls } = runMaybeOpenBrowser({});
    assertNeverExecuted(execCalls, 'default launcher path');
    // On a headless/no-DISPLAY *nix CI box browserLauncherForPlatform() may
    // return null (nothing to open); on win32/darwin/WSL it returns a
    // launcher. Either is correct — the only requirement is that if a
    // launch happens, it goes through execFile, never exec.
    for (const call of execFileCalls) {
      assert.strictEqual(typeof call[0], 'string');
      assert(Array.isArray(call[1]));
    }
  });

  // (20) legacy BRAINSTORM_OPEN_CMD present alone -> not executed,
  // deprecation logged, falls through to the default launcher.
  await test('legacy BRAINSTORM_OPEN_CMD alone is not executed, logs deprecation, falls through to default launcher', () => {
    const { execCalls, execFileCalls, stderrLines } = runMaybeOpenBrowser({
      BRAINSTORM_OPEN_CMD: 'some-legacy-launcher --flag'
    });
    assertNeverExecuted(execCalls, 'legacy BRAINSTORM_OPEN_CMD alone');
    assert(
      stderrLines.some(l => /BRAINSTORM_OPEN_CMD/.test(l) && /deprecat/i.test(l)),
      `expected a deprecation diagnostic mentioning BRAINSTORM_OPEN_CMD, got: ${JSON.stringify(stderrLines)}`
    );
    // Falls through exactly like the "neither set" case: any resulting
    // launch (if the platform launcher is non-null) must go through
    // execFile, never through the legacy command string.
    for (const call of execFileCalls) {
      assert.notStrictEqual(call[0], 'some-legacy-launcher --flag');
    }
  });

  // (21) structural/static assertion: no code path in maybeOpenBrowser (or
  // anywhere else in the file) calls child_process.exec. Combined with the
  // fact that every scenario above ran with cp.exec stubbed and recorded
  // zero calls, this rules out both a live and a dead/unreachable exec path.
  await test('no cp.exec(...) call site exists anywhere in server.cjs (source-level check)', () => {
    const src = fs.readFileSync(SERVER_PATH, 'utf8');
    const codeOnlyLines = src
      .split('\n')
      .filter(line => !line.trim().startsWith('//'));
    const codeOnly = codeOnlyLines.join('\n');
    assert(!/\bcp\.exec\(/.test(codeOnly), 'found a live cp.exec( call outside of comments');
    assert(!/require\(['"]child_process['"]\)\.exec\(/.test(codeOnly), 'found a live child_process.exec( call outside of comments');
  });

  console.log(`\n--- Results: ${passed} passed, ${failed} failed ---`);
  if (failed > 0) process.exit(1);
})();
