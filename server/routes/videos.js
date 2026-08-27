// server/routes/videos.js — TubeBoard's proxy endpoint (specs/001-youtube-dashboard).
//
// design.md § Module layout: "GET /api/videos: validate q, call service, map
// errors (R1.1, R3.1)". This file holds all three — query validation
// (tasks.md T4, R1.2), the search itself (T5, R1.1), and the service-failure →
// 502 mapping (T6, R3.1), which attaches to the same route chain as the error
// handler that closes it.
//
// Single responsibility (constitution P6): decide what the HTTP layer accepts
// and what it answers. It performs no provider call itself and knows nothing
// about the provider or the API key — server/services/youtube.js owns that.
// It is also not a second normalizer: the shape of a video and the twelve-item
// ceiling are the service's (T3/T3a), and re-applying either here would paper
// over a bug there instead of letting it fail.
//
// PUBLIC INTERFACE
//   createVideosRouter(options?): express.Router
//     A router that serves GET /api/videos at that exact path, so a caller
//     mounts it with `app.use(createVideosRouter())` and no path of its own
//     (tasks.md T6a's bootstrap). Constructible with NO arguments, and it must
//     stay so: a router that cannot be built bare cannot be tested bare, and
//     T4's validation suite builds it bare. The search service is therefore an
//     OPTION WITH A DEFAULT, never a required parameter —
//     `options.searchVideos` substitutes it (tests inject a stub; production
//     gets server/services/youtube.js's searchVideos) and `options.logger` the
//     server-side log sink (default: console) — the same
//     options-with-defaults shape that searchVideos(term, options = {}) uses.
//     The chain is validateSearchQuery, then the search handler below, then the
//     upstream error handler, in that order, so no query the contract refuses
//     ever reaches the provider and no failure of the provider ever reaches the
//     browser as anything but the contract's 502.
//
//   GET /api/videos (the search handler, R1.1)
//     Answers 200 with `{ videos }` — the envelope of the contract's "200" —
//     holding exactly what the search service resolved, in the order it
//     resolved it: at most twelve normalized videos (`maxItems: 12`), each
//     with the seven fields of design.md § Data model. The route re-shapes,
//     re-orders, re-counts and re-labels nothing; in particular a null
//     viewCount stays null (ADR-7) and an empty publishedAt or thumbnailUrl
//     stays '' (ADR-5), because those are the data model's way of saying
//     "unknown" and only ui.js turns them into words (R2.3).
//     Zero results is a 200 with an empty list, not an error: R3.2's "No
//     videos found for '<term>'" is the browser's message about a SUCCESSFUL
//     search. A search that REJECTS is not answered here — the handler is
//     async, so Express forwards the rejection to the error handler below.
//
//   the upstream error handler (R3.1)
//     The chain's last link and the only thing that answers a failed search:
//     ONE 502 carrying UPSTREAM_ERROR_BODY, byte-identical for every cause. It
//     asks the error no questions — not its type, not its status, not its
//     message — because a body that varied with the failure could not be
//     asserted to leak nothing, whereas a fixed one can (design.md ADR-10).
//     The detail goes to the log instead (see UPSTREAM_LOG_PREFIX).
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
import { searchVideos } from '../services/youtube.js';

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

/**
 * The whole 502 body (R3.1, contracts/backend-api.openapi.yaml "502"). Fixed
 * for the same reasons INVALID_QUERY_BODY is fixed, and for one more: R3.1
 * forbids exposing provider error details, and the only body that can be
 * ASSERTED to expose none is one that is not built from the failure at all.
 * So this is a constant, not a template — no status, no provider, no cause.
 *
 * It carries no digit anywhere, which is not an accident: an upstream status
 * code is the detail most likely to be "helpfully" echoed, and a body with no
 * number in it cannot report one. `message` is the developer-facing diagnostic
 * of design.md ADR-10 — never R3.1's visitor-facing "Couldn't load videos —
 * try again", which is ui.js's copy (T8), exactly as R1.2's wording is.
 */
const UPSTREAM_ERROR_BODY = Object.freeze({
  error: 'upstream_error',
  message: 'The upstream video request could not be completed.',
});

/**
 * What the server log says before the error itself. design.md § Error handling:
 * "provider details are logged server-side only" — this is that "only".
 *
 * The error is passed to the logger as a SEPARATE ARGUMENT, never interpolated
 * into this string. The distinction is deliberate and is where this file
 * differs from server/services/youtube.js: the service sits at the boundary
 * where untrusted external content arrives, so it composes its log line field
 * by field and keeps only what cannot echo (the numeric status, not the
 * unbounded reason phrase, and never the body — constitution P5). The route
 * receives an already-internal error object, produced by our own code, and the
 * log is its sanctioned sink; handing it over whole is what makes an unexpected
 * failure diagnosable at all, and it is the response — not the log — that R3.1
 * constrains.
 */
const UPSTREAM_LOG_PREFIX = '[videos] GET /api/videos failed; answering 502:';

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

/**
 * The chain's second half (R1.1). `search` is resolved once, at construction.
 * @see PUBLIC INTERFACE — GET /api/videos.
 */
const createSearchHandler = (search) => async (req, res) => {
  // req.query.q is what validateSearchQuery let through: one string of 1 to 100
  // characters, unmodified. Handing it on untouched is the whole point of this
  // line — requirements.md § Out of scope, "the term is searched as submitted".
  const videos = await search(req.query.q);
  res.json({ videos });
};

/**
 * The error channel of `logger`, or the global console's when the injected
 * logger has none. EXPLICIT, not silent: an optional call
 * (`logger?.error?.(...)`) accepts a sink with no error channel without a word,
 * and then "provider details are logged server-side only" holds vacuously —
 * no detail in the response and none in a log either. A partial logger loses
 * the channel it did not provide, never the message.
 */
const errorSink = (logger) =>
  typeof logger?.error === 'function'
    ? (...args) => logger.error(...args)
    : (...args) => console.error(...args);

/**
 * The chain's last link (R3.1). FOUR parameters, because that arity is how
 * Express tells an error handler from ordinary middleware — `next` is unused
 * and must stay declared.
 *
 * It runs for every way the search can fail: the service's own UpstreamError,
 * an unexpected error from a bug above it, a synchronous throw, and a rejection
 * that is not an Error at all (Express 5 forwards a truthy rejection value
 * verbatim and substitutes an Error only for a falsy one, so either way it
 * arrives here). All four leave as one body.
 *
 * IT ANSWERS FIRST AND LOGS SECOND, and that ORDER is the guard. The log is a
 * side channel: whether it succeeds must not decide what the visitor receives.
 * With the order reversed, a sink whose .error throws — a closed stream, a full
 * disk — took this handler down before res.status(502) ran, and Express's
 * default handler answered instead: HTML with a stack, absolute paths and
 * whatever the search failure carried, which is exactly what R3.1 forbids.
 * There is no try/catch around the log on top of the ordering: the 502 is
 * already written, so a throwing sink changes nothing the visitor can observe,
 * and in the assembled app (server/index.js) that throw lands in the app-level
 * error handler, which records it — a swallowing catch here would only hide it.
 *
 * No res.headersSent guard, deliberately: nothing above this handler can have
 * begun a response and then failed — the search handler awaits before it writes
 * — so the branch is unreachable through this router's public interface, and an
 * unreachable branch is untested code. (The bootstrap's app-level handler does
 * carry one: server/index.js accepts caller-supplied middleware, which makes
 * the case reachable there, and tests it.)
 *
 * @see PUBLIC INTERFACE — the upstream error handler.
 */
const createUpstreamErrorHandler = (logger) => {
  const report = errorSink(logger);
  return (error, req, res, _next) => {
    res.status(502).json(UPSTREAM_ERROR_BODY);
    report(UPSTREAM_LOG_PREFIX, error);
  };
};

/** @see PUBLIC INTERFACE. */
export function createVideosRouter(options = {}) {
  // OPTIONS with defaults, not parameters: see PUBLIC INTERFACE.
  const search = options.searchVideos ?? searchVideos;
  const logger = options.logger ?? console;
  const router = express.Router();
  // Validate first, so no invalid query ever reaches the provider call and
  // spends quota (or a real key) on a request already refused.
  router.get(VIDEOS_PATH, validateSearchQuery, createSearchHandler(search));
  // LAST, and on the router rather than on the app: Express only walks FORWARD
  // to find an error handler, so this one is reached exactly by failures of the
  // route above it — and never by a failure of some other middleware the
  // bootstrap (T6a) may mount around this router, which is not this route's to
  // answer with a 502 about videos.
  router.use(createUpstreamErrorHandler(logger));
  return router;
}
