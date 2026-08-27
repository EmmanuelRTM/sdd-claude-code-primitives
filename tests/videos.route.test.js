// Task T4 (specs/001-youtube-dashboard/tasks.md) — query validation contract.
//
// R1.2: "IF the visitor submits an empty or whitespace-only term, THEN the
//        system SHALL keep the current view and show the message
//        'Enter a search term'."
//
// WHAT T4 OWNS, AND WHAT IT DOES NOT. R1.2's observable outcome is split across
// two layers. Keeping the current view and showing "Enter a search term" is the
// BROWSER's half — public/js/ui.js and public/js/main.js (T8/T9). The server's
// only contribution is refusing the request: contracts/backend-api.openapi.yaml
// (the source of truth for this endpoint) declares `q` required with
// `minLength: 1`, `maxLength: 100` and answers `"400": Invalid query (R1.2)`.
// So this suite asserts the 400 and asserts, explicitly, that the route emits
// NO user-facing copy — exactly as T3 kept R2.3's "stats unavailable" out of
// the service layer (design.md § Data model: "User-facing wording for unknowns
// ... belongs to ui.js, not to the service").
//
// TWO JUDGEMENT CALLS, MADE HERE ON PURPOSE.
//  1. A whitespace-only `q` is rejected as EMPTY: whitespace is trimmed to
//     decide the question, never to rewrite the answer. The term the route
//     forwards stays exactly as submitted (requirements.md § Out of scope:
//     "normalization of the submitted term (case, Unicode NFC/NFD, whitespace
//     collapsing) — the term is searched as submitted"), which is why
//     "forwards the submitted term unchanged" is asserted below. Trimming for
//     the decision and rejecting for the length are the same 400 either way;
//     the difference that matters is that nothing downstream sees a mutated
//     term. requirements.md's Note (what "trim" meant) resolves the legacy
//     prose "over 100 chars → trim" as TRUNCATE, client-side, and that is
//     R5.1/T9's — server-side an over-length `q` is simply a 400.
//  2. "Longer than 100 characters" is counted in Unicode CODE POINTS, the unit
//     the contract's maxLength counts in — not in UTF-16 code units (which
//     JavaScript's String.length counts) and not in UTF-8 bytes. They diverge
//     for astral-plane characters, so a legal 100-character emoji-bearing term
//     (200 code units) must NOT be a 400. requirements.md § Note (counting)
//     documents the divergence; the accepted table below tests it.
//
// DELIBERATELY NOT TESTED HERE, so that no assertion reds when T6-T12 land:
// the service-failure → 502 mapping (T6), the bootstrap (T6a), the browser's
// client-side 100-character cap (T9 / R5.1, an UNAPPROVED Amendment A1
// requirement — not implemented), and the non-Latin end-to-end round trip
// (T12, the single owner of that edge case). Nothing below asserts the route's
// total behaviour or its export list.
//
// WHAT T5 ADDED, AND WHERE. This file is now "what GET /api/videos REFUSES":
// T4's 67 cases plus, at the foot, the one validation case T4 left open — a
// whitespace-padded over-length term. T5's other half, "what the route ANSWERS
// on success" (R1.1, twelve videos), is in tests/videos.route.happy.test.js.
// The split is by responsibility and was forced by arithmetic: both suites in
// one file came to 502 lines, and constitution P6 caps a file at 500. Keeping
// the refusals together also leaves T6's 502 mapping a file of its own to land
// in, rather than pushing this one over the ceiling again.
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createVideosRouter, validateSearchQuery } from '../server/routes/videos.js';

const PATH = '/api/videos';

// Pinned from contracts/backend-api.openapi.yaml rather than imported from the
// implementation: a limit read out of the module under test would move both
// sides together and assert nothing (as T3a pins R3.1's 5 s the same way).
const MAX_TERM_CHARACTERS = 100;

// A path the router does not serve, used to prove the sentinel below is
// reachable at all. It must stay outside /api/videos forever.
const UNROUTED_PATH = '/t4-sentinel-probe';

/**
 * A bare Express app: the router under test, then a catch-all sentinel standing
 * in for whatever handles a request the router itself does not.
 *
 * `search` is the assertion that matters: "a rejected query never reaches the
 * code that would spend provider quota on it" is a claim about the SEARCH, and
 * from T5 that claim is only observable on the injected search spy. The
 * `downstream` sentinel used to carry it, and stopped carrying it the moment T5
 * appended a terminal handler to the chain: nothing falls out of the router on
 * /api/videos any more, so `expect(downstream).not.toHaveBeenCalled()` became
 * true for every implementation, correct or not. It is kept only for the one
 * thing it still discriminates — that the router serves /api/videos and passes
 * every other path on untouched (the sentinel-reachability case below).
 */
const buildApp = () => {
  const downstream = vi.fn();
  // The search service is injected (and resolves an empty page) purely so that
  // these validation tests stay offline. T5 appended the search handler to the
  // same chain, so from T5 an ACCEPTED query really does run a search; a router
  // built bare here would run the REAL provider client, and this suite would
  // issue live HTTP requests on any machine that happens to export a
  // YOUTUBE_API_KEY. Nothing about T4's assertions changes: the stub answers a
  // valid 200, which is still "not a 400". That the factory remains
  // constructible with NO arguments, and that its default really is the
  // provider client, are asserted explicitly in T5's suite below.
  const search = vi.fn().mockResolvedValue([]);
  const app = express();
  app.use(createVideosRouter({ searchVideos: search }));
  app.use((req, res) => {
    downstream(req.originalUrl);
    res.status(204).end();
  });
  return { app, downstream, search };
};

/** GET `PATH + query`; `query` is appended verbatim so encoding stays explicit. */
const requestWith = async (query) => {
  const { app, downstream, search } = buildApp();
  const response = await request(app).get(`${PATH}${query}`);
  return { response, downstream, search };
};

/** `?q=<term>`, percent-encoded as UTF-8 exactly as a browser would encode it. */
const withTerm = (term) => `?q=${encodeURIComponent(term)}`;

// --- what the contract forbids ----------------------------------------------
// `q` absent (required), blank (minLength: 1), whitespace-only (R1.2), longer
// than 100 characters (maxLength: 100), or repeated (not the single string the
// contract declares — and the shape that turns a naive `q.trim()` into a 500).
const REJECTED = [
  ['q is absent entirely', ''],
  ['q is present with no value at all (?q)', '?q'],
  ['q is empty (?q=)', '?q='],
  ['q is one space', withTerm(' ')],
  ['q is several spaces', withTerm('     ')],
  ['q is ASCII whitespace only (tab, newline, return, form feed, vertical tab)', withTerm('\t\n\r\f\v')],
  ['q is one no-break space (U+00A0, whitespace no ASCII test would catch)', withTerm('\u00a0')],
  ['q is one ideographic space (U+3000)', withTerm('\u3000')],
  ['q is one em space (U+2003)', withTerm('\u2003')],
  ['q mixes ASCII and non-ASCII whitespace only', withTerm(' \t\u00a0\u2003\u2028\n')],
  [`q is ${MAX_TERM_CHARACTERS + 1} ASCII characters`, withTerm('a'.repeat(MAX_TERM_CHARACTERS + 1))],
  [
    `q is ${MAX_TERM_CHARACTERS + 1} characters whose last one is astral`,
    withTerm(`${'a'.repeat(MAX_TERM_CHARACTERS)}\u{1F3B5}`),
  ],
  [
    `q is ${MAX_TERM_CHARACTERS + 1} astral characters`,
    withTerm('\u{1F3B5}'.repeat(MAX_TERM_CHARACTERS + 1)),
  ],
  ['q is repeated (?q=first&q=second), so it is not one string', '?q=first&q=second'],
];

// --- what the contract allows -----------------------------------------------
// Over-rejection is a defect too: a term of 100 characters or fewer must pass
// however many code units or bytes its encoding needs.
const ACCEPTED = [
  ['an ordinary term', 'spec-driven development'],
  ['a single character', 'a'],
  ['a term padded with whitespace but carrying real characters', '   music   '],
  [`exactly ${MAX_TERM_CHARACTERS} ASCII characters`, 'a'.repeat(MAX_TERM_CHARACTERS)],
  [
    `exactly ${MAX_TERM_CHARACTERS} astral characters (${MAX_TERM_CHARACTERS * 2} UTF-16 code units)`,
    '\u{1F3B5}'.repeat(MAX_TERM_CHARACTERS),
  ],
  [
    `${MAX_TERM_CHARACTERS - 1} ASCII characters and one astral character (${MAX_TERM_CHARACTERS + 1} code units)`,
    `${'a'.repeat(MAX_TERM_CHARACTERS - 1)}\u{1F3B5}`,
  ],
  ['a 50-character term whose UTF-8 encoding is 150 bytes', '音'.repeat(50)],
];

describe('T4 GET /api/videos rejects a query the contract does not allow (R1.2)', () => {
  it('has a reachable downstream sentinel, so "never called" below means something', async () => {
    const { app, downstream } = buildApp();

    await request(app).get(UNROUTED_PATH);

    expect(downstream).toHaveBeenCalledTimes(1);
  });

  it('reaches the injected search for an accepted query, so "not called" below means something', async () => {
    const { app, search } = buildApp();

    await request(app).get(`${PATH}${withTerm('an accepted term')}`);

    expect(search).toHaveBeenCalledTimes(1);
  });

  it.each(REJECTED)('answers 400 and runs no search when %s', async (_label, query) => {
    const { response, search } = await requestWith(query);

    expect(response.status).toBe(400);
    // A 400 that still reaches the search would spend provider quota (and, at
    // T6a, a real key) on a query the contract already refused. Asserted on the
    // SEARCH, not on the sentinel: since T5 the router answers every request to
    // this path itself, so a validator that replied 400 and then called next()
    // would still leave the sentinel untouched while running the search.
    expect(search).not.toHaveBeenCalled();
  });

  it.each(REJECTED)('answers JSON of a fixed two-field shape when %s', async (_label, query) => {
    const { response } = await requestWith(query);

    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(Object.keys(response.body).sort()).toEqual(['error', 'message']);
    expect(response.body.error).toBe('invalid_query');
    expect(typeof response.body.message).toBe('string');
    expect(response.body.message.trim()).not.toBe('');
  });

  it('answers every rejected query with one identical body, echoing no input', async () => {
    const bodies = [];
    for (const [, query] of REJECTED) bodies.push((await requestWith(query)).response.body);

    // Guard against a vacuous pass: the loop must really have run more than one
    // distinct query before "all bodies agree" says anything.
    expect(bodies.length).toBe(REJECTED.length);
    expect(bodies.length).toBeGreaterThan(1);
    for (const body of bodies) expect(body).toEqual(bodies[0]);
  });

  it.each(REJECTED)('leaks no internals when %s', async (_label, query) => {
    const { response } = await requestWith(query);
    const raw = response.text ?? '';

    expect(raw).not.toMatch(/\bat\s+\S+[\s(]\S*:\d+:\d+/); // a stack frame
    expect(raw).not.toMatch(/TypeError|SyntaxError|ReferenceError/);
    expect(raw).not.toContain('node_modules');
    expect(raw).not.toContain('server/routes');
    // Neither the provider's identity nor the name (let alone the value) of the
    // credential belongs in a response about the visitor's own query (P5, R4.1).
    expect(raw.toLowerCase()).not.toContain('youtube');
    expect(raw).not.toContain('API_KEY');
  });

  it.each(REJECTED)('emits no user-facing copy when %s', async (_label, query) => {
    const { response } = await requestWith(query);
    const raw = response.text ?? '';

    // The judgement call, made testable: R1.2's "Enter a search term" and
    // R3.1's "Couldn't load videos — try again" are the UI's words (T8/T9).
    // The route states a machine-readable fact and leaves the wording alone.
    expect(raw).not.toContain('Enter a search term');
    expect(raw).not.toContain('try again');
  });
});

describe('T4 GET /api/videos accepts a query the contract allows (R1.2 must not over-reject)', () => {
  it.each(ACCEPTED)('does not answer 400 when q is %s', async (_label, term) => {
    const { response } = await requestWith(withTerm(term));

    expect(response.status).not.toBe(400);
    expect(response.text ?? '').not.toContain('invalid_query');
  });
});

describe('T4 the validator hands the term on exactly as submitted', () => {
  /** A route of the validator plus a terminal handler that records what it saw. */
  const buildValidatorApp = () => {
    const seen = vi.fn();
    const app = express();
    app.get(PATH, validateSearchQuery, (req, res) => {
      seen(req.query.q);
      res.status(204).end();
    });
    return { app, seen };
  };

  it.each([
    ['whitespace around a real term is not stripped', '   music   '],
    ['an astral term survives the validator intact', '\u{1F3B5}'.repeat(MAX_TERM_CHARACTERS)],
  ])('%s', async (_label, term) => {
    const { app, seen } = buildValidatorApp();

    await request(app).get(`${PATH}${withTerm(term)}`);

    // Trimming decides the 400; it never rewrites the term that is forwarded
    // (requirements.md § Out of scope: the term is searched as submitted).
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalledWith(term);
  });
});

// ---------------------------------------------------------------------------
// Task T5 (specs/001-youtube-dashboard/tasks.md), first half — the one
// validation case T4 left open. T5's other half, the happy path R1.1, is in
// tests/videos.route.happy.test.js (see this file's header for why they split).
//
// R1.2 again, and the contract's `maxLength: 100`: the limit is counted on the
// term AS SUBMITTED, before any trimming. Every one of T4's 67 cases survives
// an implementation that measures the TRIMMED value instead
// (characterCount(q.trim()) in place of characterCount(q)); the case below is
// the one that does not, so it is what pins the rule.

/** Length in Unicode code points — the unit the contract's maxLength counts. */
const characters = (value) => [...value].length;

/** A stubbed T3a searchVideos: records its calls, resolves `videos`. */
const searchResolving = (videos) => vi.fn().mockResolvedValue(videos);

/** The router with `search` injected — no sentinel: from T5 the search handler
 *  answers everything the validator lets through. */
const buildSearchApp = (search) => {
  const app = express();
  app.use(createVideosRouter({ searchVideos: search }));
  return app;
};

describe('T5 GET /api/videos counts maxLength on the term AS SUBMITTED (R1.2)', () => {
  // One leading space and MAX_TERM_CHARACTERS characters: 101 code points as
  // submitted, 100 after trimming.
  const PADDED_OVER_LENGTH = ` ${'a'.repeat(MAX_TERM_CHARACTERS)}`;

  const get = (search, term) => request(buildSearchApp(search)).get(`${PATH}${withTerm(term)}`);

  it('is a fixture that really straddles the limit: 101 submitted, 100 trimmed', () => {
    expect(characters(PADDED_OVER_LENGTH)).toBe(MAX_TERM_CHARACTERS + 1);
    expect(characters(PADDED_OVER_LENGTH.trim())).toBe(MAX_TERM_CHARACTERS);
  });

  it('answers 400 and never runs the search', async () => {
    const search = searchResolving([]);

    const response = await get(search, PADDED_OVER_LENGTH);

    expect(response.status).toBe(400);
    // The contract makes an over-length `q` a REJECTED query, not a trimmed
    // one; shortening a term is the browser's job before the request is issued
    // (requirements.md R5.1 — pending Amendment A1 — and tasks.md T9).
    expect(search).not.toHaveBeenCalled();
  });

  it("answers T4's fixed invalid_query body, byte for byte", async () => {
    const padded = await get(searchResolving([]), PADDED_OVER_LENGTH);
    const empty = await request(buildSearchApp(searchResolving([]))).get(`${PATH}?q=`);

    // Guard: the comparison means nothing unless the control really is a 400.
    expect(empty.status).toBe(400);
    expect(padded.body.error).toBe('invalid_query');
    // ADR-10: ONE body per class of failure, echoing no part of the request —
    // so an over-length term cannot be told apart from an empty one, and no
    // rejection can be made to describe the query that provoked it.
    expect(padded.text).toBe(empty.text);
  });

  it('accepts those same 100 characters when they are submitted unpadded', async () => {
    const term = PADDED_OVER_LENGTH.trim();
    const search = searchResolving([]);

    const response = await get(search, term);

    // Without this, "reject the padded term" would also be satisfied by a route
    // that refused every term near the limit. What the case above rejects is
    // the 101st code point, and nothing else.
    expect(response.status).toBe(200);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toBe(term);
  });
});
