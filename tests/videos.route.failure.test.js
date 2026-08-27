// Task T6 (specs/001-youtube-dashboard/tasks.md) — the third and last clause of
// design.md § Module layout for server/routes/videos.js: "map errors".
//
// R3.1: "IF the video data provider returns an error or times out (over 5 s),
//        THEN the system SHALL show 'Couldn't load videos — try again' with a
//        retry control, and SHALL NOT expose provider error details."
//
// WHAT THE SERVER OWNS OF R3.1: the last clause only. The visitor-facing copy
// and the retry control are public/js/ui.js's (T8), exactly as R1.2's "Enter a
// search term" is (tests/videos.route.test.js) and as R2.3's "stats
// unavailable" is (design.md § Data model). The route's whole contribution is
// the refusal: contracts/backend-api.openapi.yaml declares
// `"502": Upstream failure, generic body only`, with the shared ErrorEnvelope
// (`{ error, message }`, both required strings, `additionalProperties: false`)
// and `error` pinned to `upstream_error`. So this suite asserts the status, the
// envelope and — at length — everything the body must NOT carry. It asserts no
// wording a visitor would read.
//
// WHY THE SERVICE IS A STUB THAT FAILS. T3a already proved that every provider
// failure and the 5 s timeout collapse into one detail-free UpstreamError
// (tests/youtube.provider.test.js); re-driving the provider through the route
// would re-test the service and reach the network. Nothing here opens a socket.
// What is under test is the MAPPING: whatever comes out of the search — the
// service's own UpstreamError, an unexpected error from a bug, a synchronous
// throw, or a rejection that is not an Error at all — leaves as one 502 body.
//
// WHY AN ERROR MIDDLEWARE IS THE MECHANISM. The search handler is `async`, and
// Express 5 forwards a handler's rejection to the error chain by itself
// (node_modules/router/lib/layer.js: `ret.then(null, err => next(err || ...))`),
// which T5 relied on and left the mapping to this task. Until it lands, a
// rejecting search produces Express's DEFAULT handler: a 500 carrying a stack
// trace with absolute file paths and node_modules frames. Closing that is the
// point of T6, and the leak assertions below are written against exactly it.
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: the
// bootstrap (T6a), the browser's 5 s abort and its error state (T7/T8), and the
// provider's own failure classification (T3a owns it).
import { describe, it, expect, vi } from 'vitest';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import { createVideosRouter } from '../server/routes/videos.js';
import { UpstreamError } from '../server/services/youtube.js';

const PATH = '/api/videos';

/** Any term T4 accepts: which term was searched is irrelevant to the mapping. */
const TERM = 'spec-driven development';

/** The repo's own root, so "no absolute path in the body" is checked against
 *  the path that would actually appear — the one in a real stack frame. */
const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Clearly synthetic stand-ins, never credentials, in the style T3a uses: shaped
// unlike a Google API key so they cannot be mistaken for one, and distinctive
// enough that a substring search for them means something.
const KEY_MARKER = 'fixture-provider-key-not-a-real-credential';
const DETAIL_MARKER = 'fx-route-upstream-detail-marker';

/**
 * What an UNEXPECTED failure (a bug, not the service's curated UpstreamError)
 * would plausibly be carrying: an upstream status, the provider's host, a
 * credential, a file path. Every one of them is a thing R3.1 forbids the
 * RESPONSE to expose, so an implementation that serializes the error — the
 * obvious naive mapping — fails the leak assertions rather than passing them.
 */
const leakyMessage = () =>
  `HTTP 403 quotaExceeded from www.googleapis.com — key=${KEY_MARKER} ` +
  `[${DETAIL_MARKER}] at ${REPO_ROOT}/server/services/youtube.js:123:45`;

const leakyError = () =>
  Object.assign(new TypeError(leakyMessage()), {
    upstreamStatus: 403,
    provider: 'youtube',
    apiKey: KEY_MARKER,
  });

/**
 * Every shape a failure can reach the route in. The first is the one R3.1
 * actually describes; the rest exist because a mapping that handles only the
 * expected error is a mapping that leaks on the day something unexpected
 * happens — and the contract says the 502 body is FIXED, without exception.
 */
const FAILURE_MODES = {
  'the service rejects with the UpstreamError of R3.1': () =>
    vi.fn().mockRejectedValue(new UpstreamError()),
  'the service rejects with an unexpected error carrying provider detail': () =>
    vi.fn().mockRejectedValue(leakyError()),
  'the service throws synchronously instead of returning a promise': () =>
    vi.fn(() => {
      throw leakyError();
    }),
  'the service rejects with a value that is not an Error at all': () =>
    vi.fn().mockRejectedValue(leakyMessage()),
};

const FAILURE_NAMES = Object.keys(FAILURE_MODES);
const AN_UNEXPECTED_ERROR = FAILURE_NAMES[1];

/** A logger whose every channel is recorded, so nothing can leak past the spy. */
const spyLogger = () => ({
  error: vi.fn(), warn: vi.fn(), info: vi.fn(), log: vi.fn(), debug: vi.fn(),
});

/** Everything written to `logger`, arguments included, as one searchable string. */
const loggedText = (logger) =>
  Object.values(logger)
    .flatMap((channel) => channel.mock.calls)
    .map((args) => args.map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg))).join(' '))
    .join('\n');

/** The router mounted the way T6a will mount it, with the search and log injected. */
const buildApp = (search, logger) => {
  const app = express();
  app.use(createVideosRouter({ searchVideos: search, logger }));
  return app;
};

/** GET /api/videos?q=<term> against a router wired to `search`. */
const get = (search, logger, term = TERM) =>
  request(buildApp(search, logger)).get(`${PATH}?q=${encodeURIComponent(term)}`);

/** The 502 for one named failure mode. */
const failWith = (name, logger = spyLogger()) => get(FAILURE_MODES[name](), logger);

describe('T6 GET /api/videos answers a failed search with the contract 502 (R3.1)', () => {
  it('answers 200, not 502, when the search succeeds — so 502 below means the failure', async () => {
    // Non-vacuity guard: without it, an error middleware wired as ordinary
    // middleware would answer 502 to everything and every case below would pass.
    const response = await get(vi.fn().mockResolvedValue([]), spyLogger());

    expect(response.status).toBe(200);
  });

  it.each(FAILURE_NAMES)('answers 502 with a JSON body when %s', async (name) => {
    const response = await failWith(name);

    expect(response.status).toBe(502);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
  });

  it.each(FAILURE_NAMES)('answers the ErrorEnvelope and no other field when %s', async (name) => {
    const response = await failWith(name);

    // contracts/backend-api.openapi.yaml → components/schemas/ErrorEnvelope:
    // required [error, message], additionalProperties false, `error` enum
    // [upstream_error] for this status (design.md ADR-10).
    expect(Object.keys(response.body).sort()).toEqual(['error', 'message']);
    expect(response.body.error).toBe('upstream_error');
    expect(typeof response.body.message).toBe('string');
    expect(response.body.message.trim()).not.toBe('');
  });

  it('answers every failure mode with one identical body, byte for byte', async () => {
    const bodies = [];
    for (const name of FAILURE_NAMES) bodies.push((await failWith(name)).text);

    // Guard against a vacuous pass: the loop must really have run more than one
    // distinct failure before "all bodies agree" says anything.
    expect(bodies).toHaveLength(FAILURE_NAMES.length);
    expect(bodies.length).toBeGreaterThan(3);
    for (const body of bodies) expect(body).toBe(bodies[0]);
  });
});

describe('T6 the 502 body exposes no provider error detail (R3.1)', () => {
  it.each(FAILURE_NAMES)('carries no stack, path or module frame when %s', async (name) => {
    const raw = (await failWith(name)).text ?? '';

    expect(raw).not.toMatch(/\bat\s+\S+[\s(]\S*:\d+:\d+/); // a stack frame
    expect(raw).not.toMatch(/TypeError|SyntaxError|ReferenceError|UpstreamError/);
    expect(raw).not.toContain('node_modules');
    expect(raw).not.toContain(REPO_ROOT); // an absolute path from this machine
    expect(raw).not.toContain('server/services');
    expect(raw).not.toContain('server/routes');
  });

  it.each(FAILURE_NAMES)('carries no provider, credential or upstream status when %s', async (name) => {
    const raw = (await failWith(name)).text ?? '';

    // Neither the provider's identity nor the name (let alone the value) of the
    // credential belongs in a response about the visitor's own search (P5, R4.1).
    expect(raw.toLowerCase()).not.toContain('youtube');
    expect(raw.toLowerCase()).not.toContain('googleapis');
    expect(raw).not.toContain(KEY_MARKER);
    expect(raw).not.toContain('API_KEY');
    expect(raw).not.toContain(DETAIL_MARKER);
    expect(raw).not.toContain('quotaExceeded');
    // The upstream status is the detail most likely to be "helpfully" echoed,
    // so the rule is drawn wider than "not 403": the fixed body carries NO
    // number at all, and therefore cannot be made to report one.
    expect(raw).not.toMatch(/\d/);
  });

  it.each(FAILURE_NAMES)('emits no user-facing copy when %s', async (name) => {
    const raw = (await failWith(name)).text ?? '';

    // R3.1's "Couldn't load videos — try again" and its retry control are the
    // browser's (T8), exactly as R1.2's copy is absent from T4's 400. `message`
    // is a fixed developer-facing diagnostic (design.md ADR-10).
    expect(raw).not.toContain('try again');
    expect(raw).not.toContain('Enter a search term');
  });
});

describe('T6 the detail the response withholds is written to the server log (R3.1)', () => {
  it('records the failure once, on the error channel', async () => {
    const logger = spyLogger();

    await failWith(AN_UNEXPECTED_ERROR, logger);

    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('keeps the detail server-side: in the log, absent from the response', async () => {
    const logger = spyLogger();

    const response = await failWith(AN_UNEXPECTED_ERROR, logger);

    // design.md § Error handling: "provider details are logged server-side
    // only". Both halves are asserted against the same failure, so neither a
    // route that logs nothing nor a route that answers the detail can pass.
    expect(loggedText(logger)).toContain(DETAIL_MARKER);
    expect(response.text).not.toContain(DETAIL_MARKER);
  });

  it.each(FAILURE_NAMES)('logs something for %s, so no failure passes unrecorded', async (name) => {
    const logger = spyLogger();

    await failWith(name, logger);

    expect(logger.error).toHaveBeenCalled();
  });

  it('logs through console by default, and still answers the fixed body', async () => {
    // The default must be a real sink: a default of "no logging" would leave
    // every case above green and production silent about its own 502s.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const app = express();
      app.use(createVideosRouter({ searchVideos: FAILURE_MODES[AN_UNEXPECTED_ERROR]() }));

      const response = await request(app).get(`${PATH}?q=${encodeURIComponent(TERM)}`);

      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(502);
      expect(response.body.error).toBe('upstream_error');
    } finally {
      consoleError.mockRestore();
    }
  });
});

// --- T6a carry-forward: the log sink cannot preempt the response -----------
// Found reviewing T6: the handler logged BEFORE it answered, so a logger whose
// .error throws took the handler down before res.status(502) ran, and the
// visitor got Express's default 500 — HTML with a stack, an absolute path and
// whatever the error carried. Not reachable through the provider today (the
// production default is the global console), but the response must not depend
// on a side channel succeeding: R3.1's 502 is the contract's, and the log is
// where detail goes afterwards.
describe('T6a a failing or absent log sink still yields the fixed 502 (R3.1)', () => {
  /** A sink that fails the way a real one does — a full disk, a closed stream. */
  const throwingLogger = () => ({
    error: vi.fn(() => {
      throw new TypeError(`log sink unavailable [${DETAIL_MARKER}] key=${KEY_MARKER} at ${REPO_ROOT}/x.js:1:2`);
    }),
  });

  it('answers the contract 502 when the logger throws', async () => {
    const logger = throwingLogger();

    const response = await failWith(AN_UNEXPECTED_ERROR, logger);

    expect(logger.error).toHaveBeenCalledTimes(1); // the log really was attempted
    expect(response.status).toBe(502);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.body.error).toBe('upstream_error');
  });

  it('leaks nothing of the search failure or of the log failure when the logger throws', async () => {
    const raw = (await failWith(AN_UNEXPECTED_ERROR, throwingLogger())).text ?? '';

    expect(raw).not.toMatch(/\bat\s+\S+[\s(]\S*:\d+:\d+/);
    expect(raw).not.toContain(REPO_ROOT);
    expect(raw).not.toContain('node_modules');
    expect(raw).not.toContain(KEY_MARKER);
    expect(raw).not.toContain(DETAIL_MARKER);
    expect(raw).not.toContain('TypeError');
  });

  it('falls back to console, audibly, when the injected logger has no error channel', async () => {
    // `logger?.error?.()` accepted such a logger in silence, which let "details
    // only in the server log" hold vacuously: no response detail, and no log
    // either. The fallback is now explicit.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await failWith(AN_UNEXPECTED_ERROR, { warn: vi.fn() });

      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0])).toContain(DETAIL_MARKER);
      expect(response.status).toBe(502);
      expect(response.body.error).toBe('upstream_error');
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('T6 mapping a failure does not disturb what the route already refuses', () => {
  it('still answers 400 — not 502 — for an invalid query, and runs no search', async () => {
    const search = FAILURE_MODES[AN_UNEXPECTED_ERROR]();
    const logger = spyLogger();

    const response = await request(buildApp(search, logger)).get(`${PATH}?q=`);

    // Validation still comes first: an empty `q` is refused before the search
    // (T4, R1.2), so it can never become an upstream failure.
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('invalid_query');
    expect(search).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
