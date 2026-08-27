// @vitest-environment jsdom
//
// Task T7 (specs/001-youtube-dashboard/tasks.md), second half: "fetch wrapper
// aborts at 5 s; test with fake timers (R3.1)" — the ceiling itself, the timer
// hygiene around it, and the ONE failure shape ui.js (T8) will render.
// tests/api.test.js owns the request and the per-answer handling; the two are
// split for constitution P6 and share tests/support/api-fixtures.js.
//
// R3.1: "IF the video data provider returns an error or times out (over 5 s),
//        THEN the system SHALL show [the failure copy] with a retry control,
//        and SHALL NOT expose provider error details."
//
// WHY THE BROWSER HAS A CEILING OF ITS OWN, at the same 5 s the server spends:
// design.md ADR-8 gives the whole server-side search ONE 5 s budget, precisely
// so that the browser abandoning the request at the same instant is coherent —
// the proxy is never left holding a request the visitor has given up on, and
// no single search can burn two budgets end to end. The number is pinned here
// from the REQUIREMENT (tests/support/api-fixtures.js), not imported from the
// module, so moving the implementation's timer reds this suite.
//
// The line-1 docblock selects the jsdom environment (T1's mechanism). It is
// the ONLY occurrence of that literal in this file on purpose: Vitest scans
// the whole source for it, so repeating it in a test name or a comment would
// keep this suite green with the docblock gone.
//
// DELIBERATELY NOT TESTED HERE: everything visible. R3.1's message and retry
// control are T8's, so that no assertion here reds when they land, and no
// string of that copy appears in this file or in the module it covers.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEARCH_ERROR_CODES, SearchError, fetchVideos } from '../public/js/api.js';
import {
  DETAIL_MARKER, ENVELOPES, TERM, TIMEOUT_MS, TWELVE,
  answering, caught, errorSurface, forbidNetwork, requests, response, silent, useFetch,
} from './support/api-fixtures.js';

/** The module under test, on disk: read to prove what it does NOT contain. */
const MODULE_PATH = join(dirname(dirname(fileURLToPath(import.meta.url))), 'public', 'js', 'api.js');

beforeEach(forbidNetwork);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('T7 the 5 s abort boundary (R3.1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  /** Starts a search and reports whether it has settled, without awaiting it. */
  const start = () => {
    const promise = fetchVideos(TERM);
    const state = { settled: 'pending' };
    promise.then(
      () => { state.settled = 'resolved'; },
      () => { state.settled = 'rejected'; },
    );
    return { promise, state };
  };

  it('is still pending at 4999 ms, with the request not yet aborted', async () => {
    const fetchImpl = silent();
    const { promise, state } = start();
    const [{ init }] = requests(fetchImpl);

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);

    // One millisecond inside the budget the requirement grants: a wrapper that
    // gave up earlier would cut off searches R3.1 says are still in time.
    expect(state.settled).toBe('pending');
    expect(init.signal.aborted).toBe(false);
    promise.catch(() => {}); // the deadline will reject it after this test
  });

  it('aborts the request and rejects at 5000 ms', async () => {
    const fetchImpl = silent();
    const { promise } = start();
    const [{ init }] = requests(fetchImpl);
    expect(init.signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

    // The stub ignores its signal, so a wrapper that merely handed the signal
    // to fetch and waited would still be pending here: the rejection proves
    // the ceiling is enforced by the wrapper itself, not delegated to a
    // cooperative transport.
    expect(init.signal.aborted).toBe(true);
    const error = await caught(promise);
    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('timeout');
  });

  it('reports a timeout, not a network failure, when fetch rejects on abort', async () => {
    // What a real browser does: the in-flight request rejects with its own
    // AbortError the moment the signal trips. Reporting that as a transport
    // failure would hide the one cause R3.1 names explicitly.
    const fetchImpl = useFetch((_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }));
      }, { once: true });
    }));
    const { promise } = start();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

    const error = await caught(promise);
    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('timeout');
  });

  it('bounds reading the body too, not only the arrival of the response', async () => {
    // A response whose headers arrive instantly and whose body never does. A
    // deadline on the fetch call alone leaves the visitor waiting forever —
    // the outcome R3.1's ceiling exists to make impossible.
    useFetch(async () => response(null, { json: () => new Promise(() => {}) }));
    const { promise, state } = start();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(state.settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);

    const error = await caught(promise);
    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('timeout');
  });

  it('spends ONE budget on both phases: headers at 4 s and no body still rejects at 5 s', async () => {
    // The test above answers the headers at t=0, where "one budget for the
    // whole call" and "a fresh budget for each phase" are indistinguishable —
    // both give up at 5000 ms. Here the response arrives four fifths of the
    // way in, so the two differ by four seconds: a body read that started its
    // own deadline when the headers landed would hold the visitor until
    // 9000 ms, nearly twice the ceiling R3.1 grants and exactly the second
    // budget design.md ADR-8 spends one budget to forbid. The visitor's wait
    // is what is bounded, and it began when they submitted the search.
    const HEADERS_AT = TIMEOUT_MS - 1000;
    const json = vi.fn(() => new Promise(() => {}));
    useFetch(() => new Promise((resolve) => {
      setTimeout(() => resolve(response(null, { json })), HEADERS_AT);
    }));
    const startedAt = Date.now();
    const { promise, state } = start();
    const settled = caught(promise);

    await vi.advanceTimersByTimeAsync(HEADERS_AT);
    // Guard against this quietly degenerating into the test above: the second
    // phase really is under way, four fifths of the way through the budget.
    expect(json).toHaveBeenCalledTimes(1);
    expect(state.settled).toBe('pending');

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - HEADERS_AT - 1);
    expect(state.settled).toBe('pending'); // 4999 ms: still inside the budget

    await vi.advanceTimersByTimeAsync(1);

    // 5000 ms after the SEARCH began, not 5000 ms after the headers did.
    expect(state.settled).toBe('rejected');
    expect(Date.now() - startedAt).toBe(TIMEOUT_MS);
    const error = await settled;
    expect(error).toBeInstanceOf(SearchError);
    expect(error.code).toBe('timeout');
  });

  it('leaves no timer pending once a search has answered', async () => {
    answering({ videos: TWELVE });

    await fetchVideos(TERM);

    // A forgotten clearTimeout leaves a live 5 s timer behind every search a
    // long-lived tab ever runs; T3a pins the same property server-side with
    // this same counter.
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['a rejected fetch', () => useFetch(async () => { throw new TypeError('Failed to fetch'); })],
    ['a 502 envelope', () => answering(ENVELOPES['502 upstream_error'][1], { status: 502 })],
  ])('leaves no timer pending after %s', async (_label, install) => {
    install();

    await caught(fetchVideos(TERM));

    expect(vi.getTimerCount()).toBe(0);
  });

  it('never aborts a request that answered inside the budget', async () => {
    const fetchImpl = answering({ videos: TWELVE });

    await expect(fetchVideos(TERM)).resolves.toEqual(TWELVE);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS * 2);

    // An abort that fired after the answer would cancel the body read of a
    // real Response — the timer must be cleared, not merely ignored.
    const [{ init }] = requests(fetchImpl);
    expect(init.signal.aborted).toBe(false);
  });
});

describe('T7 the failure shape ui.js will render (R3.1)', () => {
  /** Every way this wrapper can fail, each producing its own rejection. */
  const allFailures = async () => {
    const failures = [];
    for (const [label, [status, body]] of Object.entries(ENVELOPES)) {
      answering(body, { status });
      failures.push({ label, code: 'response', error: await caught(fetchVideos(TERM)) });
    }

    answering(null, { json: async () => { throw new SyntaxError(`<html>${DETAIL_MARKER}`); } });
    failures.push({ label: 'a 200 that is not JSON', code: 'response', error: await caught(fetchVideos(TERM)) });

    answering({ nope: true });
    failures.push({ label: 'a 200 that is not the envelope', code: 'response', error: await caught(fetchVideos(TERM)) });

    useFetch(async () => { throw new TypeError(`Failed to fetch ${DETAIL_MARKER}`); });
    failures.push({ label: 'a rejected fetch', code: 'network', error: await caught(fetchVideos(TERM)) });

    vi.useFakeTimers();
    try {
      silent();
      const pending = fetchVideos(TERM);
      const settled = caught(pending);
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
      failures.push({ label: 'no answer within 5 s', code: 'timeout', error: await settled });
    } finally {
      vi.useRealTimers();
    }
    return failures;
  };

  it('gives every failure the same SearchError with one fixed, detail-free message', async () => {
    const failures = await allFailures();

    expect(failures).toHaveLength(Object.keys(ENVELOPES).length + 4); // no mode silently dropped
    for (const { label, error } of failures) {
      expect(error, label).toBeInstanceOf(SearchError);
      expect(error.name, label).toBe('SearchError');
      expect(errorSurface(error), label).not.toContain(DETAIL_MARKER);
      // An ALLOWLIST, not another hunt for known-bad strings. A `status` or a
      // `url` stapled onto the error at the throw site carries no marker to
      // search for and no digit the message check reads, yet each hands ui.js
      // precisely the provider detail R3.1 forbids — as would the next field
      // nobody thought to look for. So what a failure OWNS is enumerated,
      // identically for every cause: the message, the diagnostic code, and
      // what being an Error costs. Checked on all of them, because one throw
      // site growing a field is exactly how this would be lost.
      expect(Object.getOwnPropertyNames(error).sort(), label)
        .toEqual(['code', 'message', 'name', 'stack']);
    }
    // ONE message for every cause, so ui.js can render R3.1's single copy
    // without asking what happened — and so no cause can be told apart by what
    // the visitor is shown.
    const messages = new Set(failures.map(({ error }) => error.message));
    expect([...messages]).toHaveLength(1);
    expect([...messages][0].trim()).not.toBe('');
    expect([...messages][0]).not.toMatch(/\d/);
  });

  it('labels each failure with a code from the fixed vocabulary', async () => {
    // The code is a DIAGNOSTIC — what a developer reads in a console, and what
    // lets this suite tell a 5 s timeout from a transport failure instead of
    // settling for "something rejected". It is NOT a switch for copy: every
    // value renders the same message in ui.js (R3.1).
    expect(SEARCH_ERROR_CODES).toEqual({ TIMEOUT: 'timeout', NETWORK: 'network', RESPONSE: 'response' });
    expect(Object.isFrozen(SEARCH_ERROR_CODES)).toBe(true);

    const failures = await allFailures();

    for (const { label, code, error } of failures) {
      expect(error.code, label).toBe(code);
    }
    // Every declared code is reachable, and no failure carries one that is not
    // declared.
    expect(new Set(failures.map((f) => f.code))).toEqual(new Set(Object.values(SEARCH_ERROR_CODES)));
  });

  it('distinguishes "no results" from "it failed" by resolving or rejecting, nothing subtler', async () => {
    answering({ videos: [] });
    const empty = await fetchVideos(TERM);
    answering(ENVELOPES['502 upstream_error'][1], { status: 502 });
    const failure = await caught(fetchVideos(TERM));

    // T8 needs exactly this: a resolved array (however short) is R3.2's story,
    // a rejection is R3.1's, and there is no third state to misread.
    expect(Array.isArray(empty)).toBe(true);
    expect(empty).toHaveLength(0);
    expect(failure).toBeInstanceOf(SearchError);
    expect(Array.isArray(failure)).toBe(false);
  });

  it('emits no visitor-facing copy — those strings belong to ui.js', async () => {
    answering(ENVELOPES['502 upstream_error'][1], { status: 502 });
    const error = await caught(fetchVideos(TERM));
    const source = readFileSync(MODULE_PATH, 'utf8');

    // The same layering T3 kept for the missing-statistics label and T4 for
    // R1.2's prompt: the visitor's words live in exactly one place (T8), so
    // they can be changed in one place.
    for (const copy of ["Couldn't load videos", 'No videos found', 'Enter a search term', 'stats unavailable']) {
      expect(source, `api.js must not carry the copy "${copy}"`).not.toContain(copy);
      expect(error.message).not.toContain(copy);
    }
  });
});
