// public/js/api.js — TubeBoard's browser-side client for the proxy endpoint
// (specs/001-youtube-dashboard, tasks.md T7).
//
// design.md § Module layout: "public/js/api.js — fetch wrapper with 5 s
// timeout (R3.1)". That is the whole job. Single responsibility
// (constitution P6): TURN A SEARCH TERM INTO EITHER A LIST OF VIDEOS OR ONE
// FAILURE. It renders nothing, reads no DOM node, owns no form and holds no
// state between calls — public/js/ui.js (T8) and public/js/main.js (T9) own
// those, and this module must stay usable by both without either knowing how a
// response is fetched.
//
// IT SPEAKS NO ENGLISH AT THE VISITOR. Not one string a visitor could read
// lives here: R3.1's message and its retry control, R3.2's empty-state line
// and R2.3's missing-statistics label are ui.js's, exactly as T3 kept the
// missing-statistics label out of the search service and T4 kept R1.2's
// prompt out of the proxy route. What crosses this boundary is a resolved
// list or a rejected SearchError; the words are chosen one layer up, in one
// place.
//
// IT IS BROWSER-DELIVERED, so R4.1 applies to it directly: no API key, no
// credential of any kind, and no import of a module that only exists on the
// server. It talks to one same-origin path and never to the video provider —
// the key stays behind the proxy, which is the entire reason the proxy exists
// (design.md ADR-1). T11's scan of public/ is the enforcement.
//
// PUBLIC INTERFACE
//   fetchVideos(term, options?): Promise<Video[]>
//     GETs the proxy's search endpoint with `term` as the `q` parameter and
//     RESOLVES the videos it answered with: at most twelve objects of
//     design.md § Data model, in the order the proxy sent them, re-shaped and
//     re-counted by nothing here (this is not a second normalizer; that is the
//     search service's job, T3/T3a).
//     REJECTS with a SearchError — always that, never anything else — if the
//     search does not produce such a list within TIMEOUT_MS, whatever the
//     reason (see SearchError).
//     `options.fetch` substitutes the fetch implementation (tests inject a
//     stub; the browser gets globalThis.fetch, read at call time so a page
//     never captures a stale reference). The options-with-defaults shape is
//     the one used throughout this repository, and it keeps the function
//     callable as `fetchVideos(term)`.
//
//   class SearchError extends Error
//     .name    'SearchError'
//     .message ONE fixed sentence, identical for every cause, carrying no
//              status, no response body, no URL and no digit.
//     .code    one value of SEARCH_ERROR_CODES — a DIAGNOSTIC for a developer
//              reading a console, never a switch for what the visitor is
//              shown: every code renders the same copy in ui.js (R3.1).
//
//   SEARCH_ERROR_CODES: frozen { TIMEOUT, NETWORK, RESPONSE }
//
// WHY EMPTY IS A RESOLUTION AND FAILURE IS A REJECTION. T8 must tell "the
// search worked and matched nothing" (R3.2) from "the search failed" (R3.1),
// and those two are different outcomes, not two shades of one. A resolved
// array — however short — is the first; a rejection is the second; there is no
// third state and no flag to misread. It is also the shape the search service
// already answers in on the other side of the proxy, so a reader who has read
// one has read the other.
//
// WHY THE FAILURE CARRIES SO LITTLE. R3.1 forbids exposing provider error
// details, and the only failure that can be ASSERTED to expose none is one
// that never carried any: this module reads no rejected response's body, keeps
// no status, wraps no cause and interpolates nothing it received into the
// error it throws. The proxy already answers a fixed envelope for exactly the
// same reason (design.md ADR-10) and logs the detail server-side, which is
// where the detail belongs.
//
// NOT IMPLEMENTED HERE, deliberately: shortening or otherwise rewriting the
// term (requirements.md R5 is a PENDING, UNAPPROVED amendment, and T9 owns the
// browser-side cap), abandoning a superseded request (R6, same status),
// retrying (the retry control is ui.js's, and a retry is simply another call),
// caching, and any validation of the term — an empty term's refusal is R1.2's,
// answered by the proxy as a rejected query and by ui.js as a message.

/**
 * The proxy path this module calls, exactly as declared in
 * contracts/backend-api.openapi.yaml. Same-origin and relative on purpose: the
 * browser never addresses the video provider, and no host of ours is compiled
 * into an asset that is served from every one of them.
 */
const ENDPOINT_PATH = '/api/videos';

/**
 * R3.1's ceiling on the visitor's wait ("times out (over 5 s)"). It matches the
 * proxy's own single 5 s budget by design, not by coincidence: design.md ADR-8
 * spends ONE budget for the whole server-side search precisely so that the
 * browser giving up at the same instant is coherent — the proxy is never left
 * holding a request the visitor has already abandoned, and a search can never
 * consume two budgets end to end.
 */
const TIMEOUT_MS = 5000;

/**
 * The one thing a failed search says. Fixed and incurious for the reason given
 * above; developer-facing, so it is never the visitor's wording (that is
 * ui.js's, R3.1). It contains no digit, because a status code is the detail
 * most likely to be echoed by accident and a sentence with no number in it
 * cannot report one.
 */
const FAILURE_MESSAGE = 'The video search could not be completed.';

/**
 * Why a search failed, in the browser's own terms — never the provider's.
 *   TIMEOUT   nothing usable arrived within TIMEOUT_MS; the request was aborted.
 *   NETWORK   the request produced no response at all (offline, DNS, CORS,
 *             a connection that died).
 *   RESPONSE  a response arrived but is not a usable success: any non-2xx
 *             status (the proxy's 400, 502, 404 and 500 alike), a body that is
 *             not JSON, or JSON that is not the contract's `{ videos: [...] }`.
 * Three values, not one per HTTP status: what the visitor is told is the same
 * either way (R3.1), and a client that could name the proxy's status would be
 * carrying exactly the detail the fixed envelope exists to withhold.
 * @see SearchError.code
 */
export const SEARCH_ERROR_CODES = Object.freeze({
  TIMEOUT: 'timeout',
  NETWORK: 'network',
  RESPONSE: 'response',
});

/** @see PUBLIC INTERFACE. */
export class SearchError extends Error {
  /** @param {string} code one value of SEARCH_ERROR_CODES. */
  constructor(code) {
    super(FAILURE_MESSAGE);
    this.name = 'SearchError';
    this.code = code;
  }
}

/**
 * One AbortController and one timer for the whole call. `cancel()` is what
 * keeps a finished search from leaving a live 5 s timer (and a later abort)
 * behind it in a tab that may run for hours.
 */
const startDeadline = () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
};

/** Rejects when `signal` aborts; otherwise pends forever. */
const rejectOnAbort = (signal) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener(
      'abort',
      () => reject(new SearchError(SEARCH_ERROR_CODES.TIMEOUT)),
      { once: true },
    );
  });

/**
 * `work`, bounded by the deadline. The signal is handed to fetch as well, so a
 * real request is CANCELLED rather than merely abandoned — but the race is what
 * makes the ceiling hold at all, because a fetch that ignores its signal (or a
 * body that simply never arrives) would otherwise keep the visitor waiting
 * indefinitely. Promise.race keeps a reaction attached to the loser, so an
 * abandoned request's later rejection is never an unhandled one.
 */
const withinDeadline = (work, signal) => Promise.race([work, rejectOnAbort(signal)]);

/**
 * The request URL. Built with URLSearchParams, never by interpolation: a term
 * containing `&`, `=`, `#` or `?` — all of them ordinary things to search for —
 * would otherwise be split across parameters or truncated, and the proxy would
 * receive something the visitor never typed. The term is passed on as given;
 * capping its length is T9's and normalizing it is nobody's (requirements.md
 * § Out of scope: "the term is searched as submitted").
 */
const searchUrl = (term) => `${ENDPOINT_PATH}?${new URLSearchParams({ q: String(term ?? '') })}`;

/** A 2xx, read from the parsed number so a nonsense status cannot pass as one. */
const isSuccess = (status) => Number(status) >= 200 && Number(status) < 300;

/**
 * The contract's 200 envelope, `{ videos: [...] }`, and nothing looser. A body
 * that is not it — a captive portal's HTML page answered with a 200, a proxy's
 * own JSON, a truncated response — must FAIL rather than resolve `undefined`,
 * or the visitor is left on the blank screen R3 exists to prevent. The items
 * themselves are not inspected: their shape is guaranteed one layer down
 * (design.md § Data model), and re-checking it here would paper over a defect
 * there instead of letting it fail where it lives.
 */
const videosOf = (body) => (Array.isArray(body?.videos) ? body.videos : null);

/**
 * The error to throw for a caught failure. The DEADLINE WINS whenever it has
 * fired: a real fetch rejects with its own AbortError the moment the signal
 * trips, and reporting that as a transport failure would hide the one cause
 * R3.1 names explicitly. The caught error is deliberately not carried, wrapped
 * or logged — see WHY THE FAILURE CARRIES SO LITTLE.
 */
const failure = (signal, code) =>
  new SearchError(signal.aborted ? SEARCH_ERROR_CODES.TIMEOUT : code);

/**
 * @param {string} term the visitor's search term, sent as given.
 * @param {{fetch?: Function}} [options] see PUBLIC INTERFACE.
 * @returns {Promise<object[]>} the proxy's videos, exactly as it sent them.
 * @throws {SearchError} for every failure, including the TIMEOUT_MS ceiling (R3.1).
 */
export async function fetchVideos(term, options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const deadline = startDeadline();
  try {
    let response;
    try {
      response = await withinDeadline(
        fetchImpl(searchUrl(term), { method: 'GET', signal: deadline.signal }),
        deadline.signal,
      );
    } catch {
      throw failure(deadline.signal, SEARCH_ERROR_CODES.NETWORK);
    }
    // A rejected response's body is never read: an unread body cannot be
    // echoed, and every non-2xx the proxy can answer carries the same fixed
    // envelope anyway — there is nothing in it this module is allowed to use.
    if (!isSuccess(response?.status)) throw new SearchError(SEARCH_ERROR_CODES.RESPONSE);
    let body;
    try {
      // Reading the body is inside the deadline too. Headers can arrive
      // promptly and the body never; the ceiling is on the visitor's wait, not
      // on the first packet.
      body = await withinDeadline(response.json(), deadline.signal);
    } catch {
      throw failure(deadline.signal, SEARCH_ERROR_CODES.RESPONSE);
    }
    const videos = videosOf(body);
    if (videos === null) throw new SearchError(SEARCH_ERROR_CODES.RESPONSE);
    return videos;
  } finally {
    // Always, on every path: a search that answered must leave no timer and no
    // pending abort behind it.
    deadline.cancel();
  }
}
