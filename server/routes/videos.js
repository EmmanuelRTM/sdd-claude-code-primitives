// server/routes/videos.js — TubeBoard's proxy endpoint (specs/001-youtube-dashboard).
//
// design.md § Module layout: "GET /api/videos: validate q, call service, map
// errors (R1.1, R3.1)". This file currently holds the FIRST of those three —
// query validation (tasks.md T4, R1.2). The search handler (T5) and the
// service-failure → 502 mapping (T6) attach to the same route chain, after the
// validator, and need no change here.
//
// Single responsibility (constitution P6): decide what the HTTP layer accepts
// and what it answers. It performs no provider call itself and knows nothing
// about the provider or the API key — server/services/youtube.js owns that.
//
// PUBLIC INTERFACE
//   createVideosRouter(): express.Router
//     A router that serves GET /api/videos at that exact path, so a caller
//     mounts it with `app.use(createVideosRouter())` and no path of its own
//     (tasks.md T6a's bootstrap). Constructible with no arguments — a later
//     task that needs to inject the search service must keep it so, since a
//     router that cannot be built bare cannot be tested bare.
//
//   validateSearchQuery(req, res, next): void
//     Express middleware enforcing the `q` parameter of
//     contracts/backend-api.openapi.yaml (`required`, `minLength: 1`,
//     `maxLength: 100`), which is the source of truth for this endpoint.
//     Answers 400 with INVALID_QUERY_BODY's shape and stops the chain when the
//     query violates it; otherwise calls next() having changed NOTHING about
//     the request — the term reaches the search exactly as submitted.
//
// WHAT THE 400 IS, AND IS NOT (R1.2). R1.2's visible outcome — keeping the
// current view and showing "Enter a search term" — is the browser's, in
// public/js/ui.js and public/js/main.js (T8/T9). The server's whole
// contribution is the refusal: a fixed, machine-readable body carrying no
// user-facing copy, exactly as the service layer emits no "stats unavailable"
// (design.md § Data model). The body is also identical for every rejected
// query: it echoes no part of the request (untrusted input, constitution P5)
// and no internal detail — no stack, no provider name, no configuration.
//
// NOT IMPLEMENTED HERE, deliberately: shortening an over-length term. The
// contract makes an over-length `q` a rejected query, not a trimmed one, so
// the only place a term can be capped is the browser before the request is
// issued (requirements.md R5.1, tasks.md T9) — and R5 is a PENDING, UNAPPROVED
// amendment. Server-side, over-length is simply a 400.

import express from 'express';

/** The one path this router serves (contracts/backend-api.openapi.yaml). */
const VIDEOS_PATH = '/api/videos';

/**
 * The contract's `maxLength: 100` on `q`, counted the way the contract counts
 * it: in Unicode code points. JavaScript's String.length counts UTF-16 code
 * units, and the two diverge for astral-plane characters — a single emoji is
 * one character but two code units — so a String.length test would turn a
 * legal 100-character term into a spurious 400 (requirements.md § Note
 * (counting)). Byte length is wrong for the same reason, more often.
 */
const MAX_TERM_CHARACTERS = 100;

/**
 * The whole 400 body. Fixed, so no rejected query can reveal anything about
 * the request, the server or the provider; two fields, so a client can branch
 * on `error` without parsing prose. `message` states the contract's rule — it
 * is a developer-facing diagnostic, never the visitor-facing wording of R1.2.
 */
const INVALID_QUERY_BODY = Object.freeze({
  error: 'invalid_query',
  message: 'Query parameter "q" must be one term of 1 to 100 characters and not only whitespace.',
});

/** Length in Unicode code points; see MAX_TERM_CHARACTERS. */
const characterCount = (term) => [...term].length;

/**
 * Whether `q` is the search term the contract describes.
 *
 * A non-string is never one: a repeated `?q=a&q=b` parses to an array, which is
 * not the single string the contract declares — and which would make a naive
 * `q.trim()` throw, turning a malformed query into a 500 with a stack trace.
 *
 * Whitespace is trimmed to DECIDE, not to rewrite: an all-whitespace term is
 * empty in every sense the visitor means (R1.2), while the value handed on
 * stays byte-for-byte as submitted, because normalizing the term is explicitly
 * out of scope (requirements.md § Out of scope: "the term is searched as
 * submitted"). Length is measured on the submitted value for the same reason —
 * that value is what the request carries and what `maxLength` constrains.
 */
const isValidTerm = (q) =>
  typeof q === 'string' && q.trim() !== '' && characterCount(q) <= MAX_TERM_CHARACTERS;

/** @see PUBLIC INTERFACE. */
export function validateSearchQuery(req, res, next) {
  if (!isValidTerm(req.query?.q)) {
    res.status(400).json(INVALID_QUERY_BODY);
    return;
  }
  next();
}

/** @see PUBLIC INTERFACE. */
export function createVideosRouter() {
  const router = express.Router();
  // The chain T5 extends: validate first, so no invalid query ever reaches the
  // provider call and spends quota (or a real key) on a request already refused.
  router.get(VIDEOS_PATH, validateSearchQuery);
  return router;
}
