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
// DELIBERATELY NOT TESTED HERE, so that no assertion reds when T5-T12 land:
// the happy path and its 12 videos (T5), the service-failure → 502 mapping
// (T6), the bootstrap (T6a), the browser's client-side 100-character cap
// (T9 / R5.1, an UNAPPROVED Amendment A1 requirement — not implemented), and
// the non-Latin end-to-end round trip (T12, the single owner of that edge
// case). Nothing below asserts the route's total behaviour or its export list.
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
 * in for whatever handles a request the validator lets through — today nothing,
 * from T5 the search handler. `downstream` records every request that got past
 * the validator, so "never called" is the assertion that a rejected query never
 * reaches the code that would spend provider quota on it.
 */
const buildApp = () => {
  const downstream = vi.fn();
  const app = express();
  app.use(createVideosRouter());
  app.use((req, res) => {
    downstream(req.originalUrl);
    res.status(204).end();
  });
  return { app, downstream };
};

/** GET `PATH + search`; `search` is appended verbatim so encoding stays explicit. */
const requestWith = async (search) => {
  const { app, downstream } = buildApp();
  const response = await request(app).get(`${PATH}${search}`);
  return { response, downstream };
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

  it.each(REJECTED)('answers 400 and runs no search when %s', async (_label, search) => {
    const { response, downstream } = await requestWith(search);

    expect(response.status).toBe(400);
    // A 400 that still reaches the search would spend provider quota (and, at
    // T6a, a real key) on a query the contract already refused.
    expect(downstream).not.toHaveBeenCalled();
  });

  it.each(REJECTED)('answers JSON of a fixed two-field shape when %s', async (_label, search) => {
    const { response } = await requestWith(search);

    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(Object.keys(response.body).sort()).toEqual(['error', 'message']);
    expect(response.body.error).toBe('invalid_query');
    expect(typeof response.body.message).toBe('string');
    expect(response.body.message.trim()).not.toBe('');
  });

  it('answers every rejected query with one identical body, echoing no input', async () => {
    const bodies = [];
    for (const [, search] of REJECTED) bodies.push((await requestWith(search)).response.body);

    // Guard against a vacuous pass: the loop must really have run more than one
    // distinct query before "all bodies agree" says anything.
    expect(bodies.length).toBe(REJECTED.length);
    expect(bodies.length).toBeGreaterThan(1);
    for (const body of bodies) expect(body).toEqual(bodies[0]);
  });

  it.each(REJECTED)('leaks no internals when %s', async (_label, search) => {
    const { response } = await requestWith(search);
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

  it.each(REJECTED)('emits no user-facing copy when %s', async (_label, search) => {
    const { response } = await requestWith(search);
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
