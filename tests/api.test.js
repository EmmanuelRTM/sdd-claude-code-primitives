// @vitest-environment jsdom
//
// Task T7 (specs/001-youtube-dashboard/tasks.md) — public/js/api.js, the
// browser's client for the proxy: what it ASKS FOR, and what it makes of every
// answer the assembled app can give it. tests/api.timeout.test.js is T7's
// other half and owns the 5 s ceiling and the shape a failure arrives in;
// split for constitution P6, one responsibility per file and both well under
// 500 lines, with tests/support/api-fixtures.js holding what they share.
//
// R3.1: "IF the video data provider returns an error or times out (over 5 s),
//        THEN the system SHALL show [the failure copy] with a retry control,
//        and SHALL NOT expose provider error details."
// R3.2: "WHEN a search returns zero results, the system SHALL show [the empty
//        copy]" — here only as the outcome api.js must keep DISTINCT from a
//        failure, since the copy itself is ui.js's (T8).
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: all
// rendering, the form, the loading state and the retry control (T8, T10),
// request supersession and the client-side length cap (T9 — and R5/R6, a
// PENDING, UNAPPROVED amendment), T11's credential scan of public/, and T12's
// non-Latin round trip, deliberately the single owner of that edge case at the
// one level where every hop is observable.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SearchError, fetchVideos } from '../public/js/api.js';
import {
  DETAIL_MARKER, ENDPOINT_PATH, ENVELOPES, KEY_MARKER, TERM, TWELVE,
  answering, caught, errorSurface, forbidNetwork, requests, response, spoken, useFetch,
} from './support/api-fixtures.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SOURCE = readFileSync(join(ROOT, 'public', 'js', 'api.js'), 'utf8');

beforeEach(forbidNetwork);
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('T7 the request api.js issues to the proxy', () => {
  it('issues exactly one GET to /api/videos carrying the term as q', async () => {
    const fetchImpl = answering({ videos: [] });

    await fetchVideos(TERM);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [{ url, init }] = requests(fetchImpl);
    expect(url.pathname).toBe(ENDPOINT_PATH);
    expect(url.searchParams.get('q')).toBe(TERM);
    expect([...url.searchParams.keys()]).toEqual(['q']);
    // A method other than GET matches no route and falls to the app's 404
    // (contracts/backend-api.openapi.yaml, the /api/videos path item).
    expect(init?.method ?? 'GET').toBe('GET');
  });

  it('builds the query string, so a URL-significant term stays one q parameter', async () => {
    // `?q=${term}` concatenation splits this into two parameters and loses
    // half the term. No claim is made here about length (T9) or non-Latin
    // scripts (T12 owns that round trip, end to end).
    const awkward = 'rock & roll = fun? #1';
    const fetchImpl = answering({ videos: [] });

    await fetchVideos(awkward);

    const [{ url }] = requests(fetchImpl);
    expect([...url.searchParams.keys()]).toEqual(['q']);
    expect(url.searchParams.get('q')).toBe(awkward);
  });

  it('asks once, same-origin, and never the video provider itself', async () => {
    const fetchImpl = answering({ videos: TWELVE });

    await fetchVideos(TERM);

    // No second "warm-up" call, and nothing addressed anywhere but this app:
    // a browser that called the provider directly would need the key, which is
    // what R4.1 forbids and what the proxy exists to prevent.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [{ url }] = requests(fetchImpl);
    expect(url.host).toBe('app.test'); // the base only a relative URL resolves against
    expect(String(fetchImpl.mock.calls[0][0])).not.toMatch(/^https?:/);
  });

  it('uses an injected fetch when given one, and never the global', async () => {
    const injected = vi.fn(async () => response({ videos: TWELVE }));
    const globalFetch = useFetch(() => {
      throw new Error('the global fetch must not be called when one is injected');
    });

    await expect(fetchVideos(TERM, { fetch: injected })).resolves.toEqual(TWELVE);

    expect(injected).toHaveBeenCalledTimes(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});

describe('T7 what the assembled app can actually answer', () => {
  it("resolves the 200 envelope's videos exactly as the proxy sent them", async () => {
    answering({ videos: TWELVE });

    const videos = await fetchVideos(TERM);

    // No second normalizer: the shape, the order and the twelve-item ceiling
    // are the search service's (T3/T3a), and re-applying any of them here
    // would paper over a bug there. The data model's "unknown" values survive
    // untouched — only ui.js turns them into words (R2.3).
    expect(videos).toEqual(TWELVE);
    expect(videos).toHaveLength(12);
    expect(videos.map((v) => v.id)).toEqual(TWELVE.map((v) => v.id));
    expect(videos[3].viewCount).toBeNull();
    expect(videos[3].publishedAt).toBe('');
  });

  it('resolves an empty list for zero results, rather than failing (R3.2 is not R3.1)', async () => {
    answering({ videos: [] });

    // The distinction T8 depends on: an empty list is a SUCCESSFUL search with
    // no matches, never R3.1's failure.
    await expect(fetchVideos(TERM)).resolves.toEqual([]);
  });

  it.each(Object.entries(ENVELOPES))('rejects %s on its status, unread', async (_label, [status, body]) => {
    const json = vi.fn(async () => body);
    answering(body, { status, json });

    const error = await caught(fetchVideos(TERM));

    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('response');
    // The STATUS is what refuses this response. A wrapper that fell through to
    // the body would reject only because the envelope carries no `videos` —
    // and would then ACCEPT any non-2xx that happened to carry some.
    expect(json).not.toHaveBeenCalled();
  });

  it('refuses any non-2xx status, not only the four the app declares', async () => {
    // A redirect or a cache response a proxy can interpose. Its body here is a
    // PERFECTLY GOOD envelope, so this pins that the status alone decides:
    // "not a success" is a range, not a list of four codes to enumerate.
    const json = vi.fn(async () => ({ videos: TWELVE }));
    answering({ videos: TWELVE }, { status: 304, statusText: 'Not Modified', json });

    const error = await caught(fetchVideos(TERM));

    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('response');
    expect(json).not.toHaveBeenCalled();
  });

  it('never reads a rejected response, nor echoes anything it carried', async () => {
    const body = {
      error: 'upstream_error',
      message: `provider said ${DETAIL_MARKER} for key=${KEY_MARKER}`,
    };
    const json = vi.fn(async () => body);
    answering(body, { status: 502, statusText: `Bad Gateway ${DETAIL_MARKER}`, json });

    const error = await caught(fetchVideos(TERM));

    // An unread body cannot be echoed — the strongest form of "SHALL NOT
    // expose provider error details" (R3.1) and of P5's rule that a response
    // is untrusted external content.
    expect(json).not.toHaveBeenCalled();
    const surface = errorSurface(error);
    expect(surface).not.toContain(DETAIL_MARKER);
    expect(surface).not.toContain(KEY_MARKER);
    expect(surface).not.toContain('Bad Gateway');
    // A status code is the detail most likely to be "helpfully" echoed, and an
    // error that says no number at all cannot report one.
    expect(spoken(error)).not.toMatch(/\d/);
  });

  it("rejects a 200 that is not JSON at all (a captive portal's HTML)", async () => {
    const json = vi.fn(async () => {
      throw new SyntaxError(`Unexpected token < in JSON at position 0: <html>${DETAIL_MARKER}</html>`);
    });
    answering(null, { json });

    const error = await caught(fetchVideos(TERM));

    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('response');
    expect(errorSurface(error)).not.toContain(DETAIL_MARKER);
  });

  it.each([
    ['an empty object', {}],
    ['a null body', null],
    ['a bare array', []],
    ['videos: null', { videos: null }],
    ['videos: a string', { videos: `${DETAIL_MARKER}` }],
  ])('rejects a 200 whose body is not the contract envelope: %s', async (_label, body) => {
    answering(body);

    const error = await caught(fetchVideos(TERM));

    // Resolving `undefined` here would hand T8 nothing to render and no
    // failure to report: the visitor would sit on the blank screen R3 exists
    // to prevent.
    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('response');
  });

  it('rejects a network-level failure without carrying its detail', async () => {
    useFetch(async () => {
      throw new TypeError(`Failed to fetch https://app.test${ENDPOINT_PATH}?q=${DETAIL_MARKER}`);
    });

    const error = await caught(fetchVideos(TERM));

    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('network');
    expect(errorSurface(error)).not.toContain(DETAIL_MARKER);
  });
});

describe('T7 api.js is browser-deliverable (R4.1)', () => {
  /** The module's code with its comments removed, so prose cannot mask a scan. */
  const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

  it('imports nothing the browser cannot load, and reaches for no server module', () => {
    // Guard against a vacuous pass: the comment stripper must have left the
    // real code behind before any "absent" assertion means anything.
    expect(CODE).toContain('AbortController');
    expect(CODE).toContain('fetch');

    const specifiers = [...CODE.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/g)]
      .map((match) => match[1] ?? match[2]);
    for (const specifier of specifiers) {
      expect(specifier, `${specifier} is not loadable by a browser from public/`).toMatch(/^\.{1,2}\//);
    }
    // Belt and braces, because that list is empty today and an empty list
    // satisfies any `for`: a server-only import would have to say one of these
    // somewhere in the code.
    expect(CODE).not.toMatch(/['"]node:/);
    expect(CODE).not.toMatch(/\brequire\s*\(/);
    expect(CODE).not.toMatch(/\bserver\//);
    expect(CODE).not.toMatch(/process\.env/);
    expect(CODE).not.toContain('googleapis');
  });
});
