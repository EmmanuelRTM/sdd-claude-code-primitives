// Task T6a (specs/001-youtube-dashboard/tasks.md) — the bootstrap:
// server/index.js, design.md § Module layout's "env validation (R4.2), start
// server".
//
// R4.2: "IF the server starts without the required key configured, THEN it
//        SHALL exit with a clear configuration error message."
// T2 owns the refusal (config.js throws, tests/config.test.js); T6a owns what
// the PROCESS does with it — a non-zero exit and one clear line on stderr. That
// is only observable from outside the process, so those cases spawn
// `node server/index.js` as a child and read its exit code and its streams.
//
// WHAT THIS SUITE DOES NOT OWN: the assembled app's own answers — the 404, the
// app-level error handler and the static directory are tests/server.app.test.js,
// T6a's other half, which needs neither a child process nor a port (split for
// constitution P6: one responsibility per file). The two meet here only at the
// running server, which is asked for one of each.
//
// NOTHING HERE REACHES THE NETWORK. The spawned server is asked only for a path
// no route serves and for GET /api/videos with no `q`, which T4's validator
// refuses with a 400 before any provider call: the child never opens an
// outbound socket, and its key is a synthetic value passed through the
// environment (constitution P5 — never a literal in a file, never a credential).
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: the
// CONTENTS of public/ (T7–T10 fill it; T6a only serves the directory), the
// browser's behaviour, T11's credential scan and T12's Gherkin.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const INDEX_PATH = join(ROOT, 'server', 'index.js');
const INDEX_URL = pathToFileURL(INDEX_PATH).href;

// Clearly synthetic stand-ins, never credentials, in the style T3a and T6 use:
// shaped unlike a Google API key so they cannot be mistaken for one, and
// distinctive enough that a substring search for them means something.
const SYNTHETIC_KEY = 'fixture-bootstrap-key-not-a-real-credential';

/** A path no static asset will ever occupy, so T7–T10 filling public/ cannot red this. */
const UNSERVED_PATH = '/t6a-no-such-asset-b8c1f2.txt';

/**
 * The source of an injected logger whose every channel throws, for the `-e`
 * children below. A throwing sink is reachable ONLY by injection — production
 * passes no logger, and node's console is constructed with `ignoreErrors` and
 * swallows its own write failures — so these two cases call start() in-process
 * inside a child rather than running server/index.js as the program.
 */
const THROWING_LOGGER = "(() => { const boom = () => { throw new Error('the injected log sink is unavailable'); };"
  + ' return { log: boom, error: boom }; })()';

/** What the throwing-sink children print once they have survived their sink. */
const SERVED_MARKER = 'T6A_SERVED_DESPITE_A_THROWING_SINK:';
const REFUSED_MARKER = 'T6A_REFUSED_DESPITE_A_THROWING_SINK:';

/** A stack frame, the shape Express's default handler answers with. */
const STACK_FRAME = /\bat\s+\S+[\s(]\S*:\d+:\d+/;

/** `[tubeboard] listening on http://localhost:<port>` — the startup announcement. */
const LISTENING_LINE = /listening on https?:\/\/[^\s:]+:(\d+)/;

// Child processes are spawned, so these run longer than a unit test's default.
const EXIT_TIMEOUT_MS = 15000;
const READY_TIMEOUT_MS = 15000;
const HOOK_TIMEOUT_MS = 25000;

/**
 * The environment a child gets: the ambient one MINUS everything that could
 * decide the outcome behind the test's back — a developer's or CI runner's real
 * YOUTUBE_API_KEY and PORT (config.js reads both), and NODE_OPTIONS, whose
 * warnings would otherwise land in the stderr this suite asserts on.
 * `overrides` sets a variable, or unsets it when the value is undefined.
 */
const childEnv = (overrides = {}) => {
  const env = { ...process.env };
  for (const name of ['YOUTUBE_API_KEY', 'PORT', 'NODE_OPTIONS']) delete env[name];
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return env;
};

/** A spawned node process with both streams accumulated into `out`. */
const spawnNode = (args, overrides) => {
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: childEnv(overrides),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = { stdout: '', stderr: '', timedOut: false };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { out.stdout += chunk; });
  child.stderr.on('data', (chunk) => { out.stderr += chunk; });
  return { child, out };
};

/**
 * Runs a child to completion. A process that never exits is killed and reported
 * as `timedOut`, so "the bootstrap started listening when it should have
 * refused" fails an assertion instead of hanging the suite.
 */
const runToExit = (args, overrides, timeoutMs = EXIT_TIMEOUT_MS) =>
  new Promise((resolve) => {
    const { child, out } = spawnNode(args, overrides);
    const timer = setTimeout(() => {
      out.timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, ...out });
    });
  });

/** Starts the bootstrap and resolves once it announces the port it bound. */
const startServer = (overrides, timeoutMs = READY_TIMEOUT_MS) =>
  new Promise((resolve, reject) => {
    const { child, out } = spawnNode([INDEX_PATH], overrides);
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(reject, new Error(`no listening line in ${timeoutMs} ms\n${out.stdout}\n${out.stderr}`));
    }, timeoutMs);
    child.stdout.on('data', () => {
      const match = LISTENING_LINE.exec(out.stdout);
      if (match) finish(resolve, { child, out, port: Number(match[1]) });
    });
    child.on('close', (code) => {
      finish(reject, new Error(`exited (${code}) before listening\n${out.stdout}\n${out.stderr}`));
    });
  });

/** GET over loopback only — 127.0.0.1, never a hostname that could resolve outward. */
const httpGet = (port, path) =>
  new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
  });

/** Everything R3.1/P5 forbid a response or a startup message to carry. */
const expectNoLeak = (text) => {
  expect(text).not.toMatch(STACK_FRAME);
  expect(text).not.toContain('node_modules');
  expect(text).not.toContain(ROOT); // an absolute path from this machine
  expect(text).not.toContain(SYNTHETIC_KEY);
};

/** The contract's ErrorEnvelope: two strings, `error` fixed per status, nothing else. */
const expectErrorEnvelope = (body, code) => {
  expect(Object.keys(body).sort()).toEqual(['error', 'message']);
  expect(body.error).toBe(code);
  expect(typeof body.message).toBe('string');
  expect(body.message.trim()).not.toBe('');
};

describe('T6a the bootstrap refuses to start without configuration (R4.2)', () => {
  let run;

  beforeAll(async () => {
    // PORT is pinned to 0 ("any free port") throughout this suite: a bootstrap
    // that wrongly starts anyway must not collide with a real service, and a
    // test must never guess a port number.
    run = await runToExit([INDEX_PATH], { YOUTUBE_API_KEY: undefined, PORT: '0' });
  }, HOOK_TIMEOUT_MS);

  it('exits, rather than serving with no key configured', () => {
    expect(run.timedOut).toBe(false);
    expect(run.stdout).not.toMatch(LISTENING_LINE);
  });

  it('exits non-zero', () => {
    expect(run.signal).toBeNull(); // exited by itself, not killed by the timeout
    expect(run.code).toBeGreaterThan(0);
  });

  it('names the missing variable on stderr', () => {
    expect(run.stderr).toContain('YOUTUBE_API_KEY');
  });

  it('says it on stderr, not on stdout', () => {
    expect(run.stdout).not.toContain('YOUTUBE_API_KEY');
  });

  it('prints one clear line, not a raw stack trace', () => {
    // "a clear configuration error message" (R4.2) — printed, not thrown: an
    // uncaught ConfigurationError would dump the throw site, the class name and
    // every frame of node's own module loader.
    expect(run.stderr.trim().split('\n')).toHaveLength(1);
    expect(run.stderr).not.toContain('ConfigurationError');
    expect(run.stderr).not.toMatch(STACK_FRAME);
    expect(run.stderr).not.toContain('node_modules');
    expect(run.stderr).not.toContain(ROOT);
  });

  it('prints no key value, having none to print', () => {
    expectNoLeak(`${run.stdout}\n${run.stderr}`);
  });

  it('refuses an unusable PORT the same way, so the message is the config error and not a hardcoded line', async () => {
    // Non-vacuity guard for every assertion above: a bootstrap that ignored the
    // error object and printed a fixed "YOUTUBE_API_KEY is missing" string would
    // pass them all, and fail here.
    const portRun = await runToExit([INDEX_PATH], { YOUTUBE_API_KEY: SYNTHETIC_KEY, PORT: 'not-a-port' });

    expect(portRun.timedOut).toBe(false);
    expect(portRun.code).toBeGreaterThan(0);
    expect(portRun.stderr).toContain('PORT');
    expect(portRun.stderr).not.toContain('YOUTUBE_API_KEY');
    expectNoLeak(`${portRun.stdout}\n${portRun.stderr}`);
  }, EXIT_TIMEOUT_MS);
});

describe('T6a importing the bootstrap starts nothing (R4.2)', () => {
  it('exits instead of listening when the module is merely imported', async () => {
    // Importing must not bind a port: a module that listens on import cannot be
    // loaded by a test (nor by T12's end-to-end suite) without occupying one,
    // and the process would never exit. With a key configured and PORT=0, the
    // only thing that can keep this child alive is a listening socket.
    const marker = 'T6A_IMPORTED_WITHOUT_LISTENING';
    const run = await runToExit(
      ['--input-type=module', '-e', `await import(${JSON.stringify(INDEX_URL)}); console.log(${JSON.stringify(marker)});`],
      { YOUTUBE_API_KEY: SYNTHETIC_KEY, PORT: '0' },
    );

    expect(run.stdout).toContain(marker); // the import itself succeeded
    expect(run.timedOut).toBe(false);
    expect(run.code).toBe(0);
    expect(run.stdout).not.toMatch(LISTENING_LINE);
    expectNoLeak(`${run.stdout}\n${run.stderr}`);
  }, EXIT_TIMEOUT_MS);
});

describe('T6a the started server listens on PORT and serves the app (R4.2)', () => {
  let started;

  beforeAll(async () => {
    started = await startServer({ YOUTUBE_API_KEY: SYNTHETIC_KEY, PORT: '0' });
  }, HOOK_TIMEOUT_MS);

  afterAll(() => {
    started?.child.kill('SIGKILL');
  });

  it('announces the port it bound, and binds one', () => {
    expect(started.port).toBeGreaterThan(0);
    expect(started.out.stdout).toMatch(LISTENING_LINE);
  });

  it('answers a request on that port', async () => {
    const response = await httpGet(started.port, UNSERVED_PATH);

    // Reached over the network stack, so the process really is listening — and
    // an unknown path is the contract's envelope, never Express's HTML.
    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expectErrorEnvelope(JSON.parse(response.text), 'not_found');
    expectNoLeak(response.text);
  });

  it('mounts the videos route at the path the contract names', async () => {
    // No `q`, so T4's validator refuses it before any provider call: this proves
    // the route is mounted without the child ever contacting the provider.
    const response = await httpGet(started.port, '/api/videos');

    expect(response.status).toBe(400);
    expect(JSON.parse(response.text).error).toBe('invalid_query');
    expectNoLeak(response.text);
  });

  it('never writes the configured key to its own output', () => {
    expectNoLeak(`${started.out.stdout}\n${started.out.stderr}`);
  });
});

describe('T6a a port it cannot bind is a refusal, not a crash dump (R4.2)', () => {
  // The commonest startup failure of all: something is already listening on
  // PORT. R4.2's process-level half — one clear line on stderr and a non-zero
  // exit, never a crash dump — is not a property of the KEY case; a bootstrap
  // that prints a stack for a busy port holds it only by accident.
  //
  // The busy port is a REAL socket, bound here on loopback only (127.0.0.1,
  // never the wildcard: this test occupies nothing reachable from off this
  // machine), and its number is whatever the kernel hands out — so no test
  // guesses a port, and no assertion below can be satisfied by a fixed string.
  let blocker;
  let busyPort;
  let run;

  beforeAll(async () => {
    blocker = http.createServer((_req, res) => res.end());
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    busyPort = blocker.address().port;
    run = await runToExit([INDEX_PATH], { YOUTUBE_API_KEY: SYNTHETIC_KEY, PORT: String(busyPort) });
  }, HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await new Promise((resolve) => blocker.close(resolve));
  });

  it('exits, rather than hanging or claiming to listen', () => {
    expect(run.timedOut).toBe(false);
    expect(run.stdout).not.toMatch(LISTENING_LINE);
  });

  it('exits non-zero', () => {
    expect(run.signal).toBeNull(); // exited by itself, not killed by the timeout
    expect(run.code).toBeGreaterThan(0);
  });

  it('names the port it could not have, and says it is unavailable, on stderr', () => {
    // The kernel's port number, which no hardcoded line could contain: this is
    // the non-vacuity guard for the whole group, exactly as the unusable-PORT
    // case is for the missing-key group above.
    expect(run.stderr).toContain('PORT');
    expect(run.stderr).toContain(String(busyPort));
    expect(run.stderr).toMatch(/not available/i);
    expect(run.stdout).not.toContain(String(busyPort));
  });

  it('prints one clear line, not a raw stack trace', () => {
    // The defect this closes: the announcement callback was ALSO registered as
    // the listen 'error' listener, so a busy port reached it with an Error and
    // no bound socket to read a port from — a TypeError dumped with absolute
    // paths and a node_modules frame, which is the posture this file disowns.
    expect(run.stderr.trim().split('\n')).toHaveLength(1);
    expect(run.stderr).not.toContain('TypeError');
    expect(run.stderr).not.toMatch(STACK_FRAME);
    expect(run.stderr).not.toContain('node_modules');
    expect(run.stderr).not.toContain(ROOT);
  });

  it('prints no key value, having one configured', () => {
    expectNoLeak(`${run.stdout}\n${run.stderr}`);
  });
});

describe('T6a an injected log sink that throws costs the line, not the outcome (R4.2)', () => {
  // The answer-then-log discipline the app-level handler already keeps
  // (server/index.js, tests/server.app.test.js), one level up at the PROCESS:
  // by the time start() writes anything the outcome is already decided — the
  // port is bound, or the configuration was refused — so a sink that fails must
  // cost the LINE and never the outcome. The announcement runs from the
  // 'listening' event, long after start() returned, so an escaping throw is an
  // uncaught exception that kills an already-serving process with a stack.

  it('keeps serving the port it bound when the announcement cannot be written', async () => {
    const script = [
      `const { start } = await import(${JSON.stringify(INDEX_URL)});`,
      "const http = await import('node:http');",
      `const server = start({ logger: ${THROWING_LOGGER} });`,
      "server.on('listening', () => {",
      // agent: false — a keep-alive socket would hold server.close() open and
      // the child would linger for the global agent's timeout instead of ending.
      `  const options = { host: '127.0.0.1', port: server.address().port, path: ${JSON.stringify(UNSERVED_PATH)}, agent: false };`,
      '  http.get(options, (res) => {',
      '    res.resume();',
      `    process.stdout.write(${JSON.stringify(SERVED_MARKER)} + res.statusCode);`,
      '    server.close();',
      '  });',
      '});',
    ].join('\n');

    const run = await runToExit(
      ['--input-type=module', '-e', script],
      { YOUTUBE_API_KEY: SYNTHETIC_KEY, PORT: '0' },
    );

    // The whole of stdout: the sink that would have announced the port threw,
    // so the only thing written is the proof that the server answered anyway.
    expect(run.stdout).toBe(`${SERVED_MARKER}404`);
    expect(run.timedOut).toBe(false);
    expect(run.code).toBe(0); // ended on its own terms, not on an uncaught throw
    expect(run.stderr).not.toContain('the injected log sink is unavailable');
    expectNoLeak(`${run.stdout}\n${run.stderr}`);
  }, EXIT_TIMEOUT_MS);

  it('still refuses an unusable configuration when the message cannot be written', async () => {
    const script = [
      `const { start } = await import(${JSON.stringify(INDEX_URL)});`,
      `const server = start({ logger: ${THROWING_LOGGER} });`,
      // What R4.2 owes the caller with the message lost: nothing bound, and a
      // non-zero exit code set. Reported as a boolean, so this pins "non-zero"
      // rather than the particular number.
      `process.stdout.write(${JSON.stringify(REFUSED_MARKER)} + server + ':' + (process.exitCode > 0));`,
    ].join('\n');

    const run = await runToExit(
      ['--input-type=module', '-e', script],
      { YOUTUBE_API_KEY: undefined, PORT: '0' },
    );

    expect(run.stdout).toBe(`${REFUSED_MARKER}null:true`);
    expect(run.timedOut).toBe(false);
    expect(run.code).toBeGreaterThan(0);
    expect(run.stderr).not.toContain('the injected log sink is unavailable');
    expectNoLeak(`${run.stdout}\n${run.stderr}`);
  }, EXIT_TIMEOUT_MS);
});
