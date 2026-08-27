// Task T6a (specs/001-youtube-dashboard/tasks.md) — the ASSEMBLED app:
// what server/index.js's createApp() answers, in process, over Supertest.
// tests/server.bootstrap.test.js is the other half of T6a and owns the PROCESS
// (R4.2's exit code and stderr, and the listening socket); this file owns the
// composition, which needs no child and no port. Split for constitution P6:
// one responsibility per file, and both stay well under 500 lines.
//
// WHY THE APP NEEDS ERROR HANDLING OF ITS OWN. T6 mounted its error handler on
// the ROUTER, deliberately, so it answers that route's failures and nothing
// else (server/routes/videos.js). Express only walks FORWARD, so everything
// mounted outside the router — the static files, anything the bootstrap adds,
// Express's own routing — fell through to Express's DEFAULT handler, which
// answers HTML carrying the error's message, its stack and absolute paths from
// this machine. The assembled app must leak nothing where the route already
// leaks nothing: one app-level error handler and one 404, both answering the
// contract's ErrorEnvelope (`{ error, message }`, design.md ADR-10).
//
// NOTHING HERE REACHES THE NETWORK: every search service is a stub, and the
// only 502 case is a stub that throws.
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: the
// CONTENTS of public/ (T7–T10 fill it; T6a only serves the directory), the
// browser's behaviour, T11's credential scan and T12's Gherkin. The one claim
// made about the real public/ is that it is the directory the app serves.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Clearly synthetic stand-ins, never credentials, in the style T3a and T6 use:
// shaped unlike a Google API key so they cannot be mistaken for one, and
// distinctive enough that a substring search for them means something.
const KEY_MARKER = 'fixture-app-key-not-a-real-credential';
const DETAIL_MARKER = 'fx-bootstrap-internal-detail-marker';
const STATIC_MARKER = 'fx-bootstrap-static-asset-marker';
const SHADOW_MARKER = 'fx-bootstrap-shadowing-file-marker';

/** A path no static asset will ever occupy, so T7–T10 filling public/ cannot red this. */
const UNSERVED_PATH = '/t6a-no-such-asset-b8c1f2.txt';

/** A stack frame, the shape Express's default handler answers with. */
const STACK_FRAME = /\bat\s+\S+[\s(]\S*:\d+:\d+/;

/** The contract's ErrorEnvelope: two strings, `error` fixed per status, nothing else. */
const expectErrorEnvelope = (body, code) => {
  expect(Object.keys(body).sort()).toEqual(['error', 'message']);
  expect(body.error).toBe(code);
  expect(typeof body.message).toBe('string');
  expect(body.message.trim()).not.toBe('');
};

// server/index.js is loaded in a hook, not at import: a bootstrap that listened
// merely on being imported would hang the worker, and a hook makes that failure
// attributable to this file instead of stalling the whole run. (That it does
// not listen on import is asserted in tests/server.bootstrap.test.js.)
let createApp;
let DEFAULT_PUBLIC_DIR;

beforeAll(async () => {
  ({ createApp, DEFAULT_PUBLIC_DIR } = await import('../server/index.js'));
});

describe('T6a the assembled app answers what the router cannot (design.md ADR-10)', () => {
  /** An error carrying exactly what Express's default handler would publish. */
  const leakyError = () =>
    new Error(
      `boom [${DETAIL_MARKER}] key=${KEY_MARKER} at ${ROOT}/server/index.js:123:45`,
    );

  /** Middleware mounted OUTSIDE the router — the case T6's handler cannot see. */
  const boom = (_req, _res, next) => { next(leakyError()); };
  const throwingBoom = () => { throw leakyError(); };

  /** The app under test, with a silent log sink so a red run prints only its own failure. */
  const appWith = (...middleware) => createApp({ middleware, logger: { error: () => {} } });

  it('is constructible with no arguments at all', () => {
    // Same rule as createVideosRouter(): an app that cannot be built bare
    // cannot be tested bare.
    expect(() => createApp()).not.toThrow();
  });

  it.each([
    ['middleware that calls next(error)', boom],
    ['middleware that throws synchronously', throwingBoom],
  ])('answers %s with the contract envelope, not HTML', async (_label, middleware) => {
    const response = await request(appWith(middleware)).get(UNSERVED_PATH);

    expect(response.status).toBe(500);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expectErrorEnvelope(response.body, 'internal_error');
  });

  it.each([
    ['middleware that calls next(error)', boom],
    ['middleware that throws synchronously', throwingBoom],
  ])('leaks no stack, path, module frame or credential from %s', async (_label, middleware) => {
    const raw = (await request(appWith(middleware)).get(UNSERVED_PATH)).text ?? '';

    expect(raw).not.toMatch(STACK_FRAME);
    expect(raw).not.toContain('node_modules');
    expect(raw).not.toContain(ROOT);
    expect(raw).not.toContain(KEY_MARKER);
    expect(raw).not.toContain(DETAIL_MARKER);
    expect(raw).not.toContain('Error');
    expect(raw).not.toMatch(/\d/); // an upstream status is the detail most likely to be echoed
  });

  it('keeps the detail server-side: in the log, absent from the response', async () => {
    const logged = [];
    const app = createApp({ middleware: [boom], logger: { error: (...args) => logged.push(args) } });

    const response = await request(app).get(UNSERVED_PATH);

    const text = logged
      .flat()
      .map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg)))
      .join('\n');
    expect(logged).toHaveLength(1);
    expect(text).toContain(DETAIL_MARKER);
    expect(response.text).not.toContain(DETAIL_MARKER);
  });

  it('still answers the fixed body when the log sink throws', async () => {
    // The same class as T6's carry-forward, one level up: the log is a side
    // channel, so a sink that fails must not turn a handled failure into
    // Express's default 500 with its stack.
    const app = createApp({
      middleware: [boom],
      logger: { error: () => { throw new Error(`sink down at ${ROOT}/x.js:1:2`); } },
    });

    const response = await request(app).get(UNSERVED_PATH);

    expect(response.status).toBe(500);
    expectErrorEnvelope(response.body, 'internal_error');
    expect(response.text).not.toMatch(STACK_FRAME);
    expect(response.text).not.toContain(ROOT);
  });

  it('records what the route\'s own log sink could not, and leaves its 502 standing', async () => {
    // The assembly closing the route's last gap: the route answers its 502
    // BEFORE it logs (T6a carry-forward), so a sink that throws costs a log line
    // and not the body — and the throw lands here, where it is recorded instead
    // of reaching Express's default handler.
    const calls = [];
    const logger = {
      error: (...args) => {
        calls.push(args);
        if (calls.length === 1) throw new Error(`sink down [${DETAIL_MARKER}] at ${ROOT}/x.js:1:2`);
      },
    };
    const app = createApp({ searchVideos: async () => { throw new Error('upstream'); }, logger });

    const response = await request(app).get('/api/videos?q=spec');

    expect(response.status).toBe(502); // still the route's answer, not a 500
    expectErrorEnvelope(response.body, 'upstream_error');
    expect(response.text).not.toMatch(STACK_FRAME);
    expect(response.text).not.toContain(ROOT);
    expect(calls).toHaveLength(2); // the route's attempt, then this handler recording its failure
    expect(String(calls[1])).toContain(DETAIL_MARKER);
  });

  it('falls back to console, audibly, when the injected logger has no error channel', async () => {
    // A silent optional call would let "the detail is in the server log" hold
    // vacuously: nothing in the response and nothing logged either.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await request(createApp({ middleware: [boom], logger: { warn: () => {} } }))
        .get(UNSERVED_PATH);

      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0])).toContain(DETAIL_MARKER);
      expect(response.status).toBe(500);
    } finally {
      consoleError.mockRestore();
    }
  });

  it.each([
    ['after a partial write', (_req, res) => { res.status(200).write('partial-body'); throw leakyError(); }],
    ['after a completed response', (_req, res) => { res.status(200).send('whole-body'); throw leakyError(); }],
  ])('leaks nothing when a middleware fails %s', async (_label, middleware) => {
    const response = await request(appWith(middleware)).get(UNSERVED_PATH);

    // Headers are already sent, so the envelope can no longer be written; what
    // must never happen is Express's default handler appending its stack to the
    // body the visitor is already reading — nor the request hanging or the
    // connection being destroyed under it.
    expect(response.text).toContain('body');
    expect(response.text).not.toMatch(STACK_FRAME);
    expect(response.text).not.toContain(ROOT);
    expect(response.text).not.toContain(KEY_MARKER);
  });

  it('answers an unknown path with the envelope, never Express HTML', async () => {
    const response = await request(createApp()).get(UNSERVED_PATH);

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expectErrorEnvelope(response.body, 'not_found');
    expect(response.text).not.toContain('<html');
    expect(response.text).not.toContain('Cannot GET');
    expect(response.text).not.toContain(UNSERVED_PATH); // echoes no part of the request (P5)
  });

  it('leaves the route it mounts answering for itself: 200, 400 and 502 all still the route\'s', async () => {
    // Non-vacuity guard for everything above: an app-level handler that swallowed
    // the router's own outcomes would turn these into 500s.
    const app = (search) => createApp({ searchVideos: search, logger: { error: () => {} } });

    const ok = await request(app(async () => [])).get('/api/videos?q=spec');
    const invalid = await request(app(async () => [])).get('/api/videos?q=');
    const failed = await request(app(async () => { throw leakyError(); })).get('/api/videos?q=spec');

    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ videos: [] });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('invalid_query');
    expect(failed.status).toBe(502); // R3.1's mapping, still the router's (T6)
    expect(failed.body.error).toBe('upstream_error');
  });
});

describe('T6a the app serves the static public/ directory', () => {
  let publicDir;

  beforeAll(() => {
    // Outside the repo: a test must not write into the working tree. The
    // CONTENTS of the real public/ are T7–T10's, so what is tested here is the
    // serving, with a directory this suite owns.
    publicDir = mkdtempSync(join(tmpdir(), 'tubeboard-public-'));
    writeFileSync(join(publicDir, 'index.html'), `<!doctype html><title>${STATIC_MARKER}</title>`);
    writeFileSync(join(publicDir, 'app.js'), `// ${STATIC_MARKER}\n`);
    mkdirSync(join(publicDir, 'api'), { recursive: true });
    writeFileSync(join(publicDir, 'api', 'videos'), SHADOW_MARKER);
  });

  afterAll(() => {
    rmSync(publicDir, { recursive: true, force: true });
  });

  it('serves the directory index at /', async () => {
    const response = await request(createApp({ publicDir })).get('/');

    expect(response.status).toBe(200);
    expect(response.text).toContain(STATIC_MARKER);
  });

  it('serves a named asset', async () => {
    const response = await request(createApp({ publicDir })).get('/app.js');

    expect(response.status).toBe(200);
    expect(response.text).toContain(STATIC_MARKER);
  });

  it('lets no static file shadow the route the contract owns', async () => {
    // public/api/videos exists in this fixture; the API must still win, or a
    // stray asset could replace the endpoint (T7–T10 add files to public/).
    const response = await request(createApp({ publicDir, searchVideos: async () => [] }))
      .get('/api/videos?q=spec');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ videos: [] });
    expect(response.text).not.toContain(SHADOW_MARKER);
  });

  it('defaults to the repository\'s own public/ directory', () => {
    // An absolute path, so the server serves the same directory whatever the
    // working directory it is started from. Its contents are not asserted:
    // empty-but-present is the correct state until T7–T10 fill it.
    expect(DEFAULT_PUBLIC_DIR).toBe(join(ROOT, 'public'));
    expect(existsSync(DEFAULT_PUBLIC_DIR)).toBe(true);
  });
});
