// public/js/main.js — TubeBoard's wiring: the ONE module that knows about both
// public/js/api.js and public/js/ui.js (specs/001-youtube-dashboard,
// tasks.md T9).
//
// design.md § Module layout: "public/js/main.js — wire form events to api + ui
// (R1.1, R1.2)". That is the whole job. Single responsibility (constitution
// P6): TURN A SUBMIT EVENT INTO A SEARCH AND ITS OUTCOME INTO A STATE. It
// fetches nothing itself (api.js), renders nothing itself (ui.js), and holds
// exactly the two pieces of state a caller of both must hold: WHICH SEARCH IS
// THE CURRENT ONE, and WHAT THE RETRY CONTROL RE-RUNS.
//
// IT SPEAKS NO ENGLISH AT THE VISITOR. Not one visitor-facing string lives
// here — not R1.2's prompt, not R3.1's failure copy, not R3.2's empty-search
// sentence. They are all defined in ui.js and nowhere else (T8), so the words
// a visitor reads cannot drift between layers; this module names the STATE and
// lets that layer choose the words. The same rule kept the missing-statistics
// label out of the search service (T3) and R1.2's prompt out of the proxy
// route (T4).
//
// IT IS BROWSER-DELIVERED, so R4.1 applies directly: no API key, no credential
// of any kind, no import of a server-only module. It imports two same-directory
// modules and touches the DOM only through the form it listens to — T11's scan
// of public/ is the enforcement.
//
// PUBLIC INTERFACE
//   startApp(options?): void
//     Binds the shell's search form so that submitting it runs a search and
//     puts its outcome on screen, and binds the retry control R3.1's failure
//     state renders. Call it ONCE per document, AFTER that document is parsed.
//     `options.root`         Document or Element holding the form and the
//                            regions (default: globalThis.document).
//     `options.fetchVideos`  the search to run (default: api.js's fetchVideos).
//     `options.ui`           the renderer (default: createUi on `root`).
//     The options-with-defaults shape is the one used throughout this
//     repository (searchVideos, createVideosRouter, fetchVideos, createUi), and
//     it keeps the function callable as `startApp()`.
//     THROWS if the shell is missing the form, the input, or any region ui.js
//     renders into — see bootstrap, which is what handles that on a real page.
//
//   bootstrap(options?): void
//     startApp, but on a page: it waits for the document to finish parsing
//     (the regions do not exist before then, and createUi refuses to bind to a
//     document that lacks one), and it REPORTS a defective shell to the console
//     instead of throwing. This module calls it on itself when it is loaded in
//     a document, because public/index.html carries no inline script (R4.1,
//     T8) and therefore nothing else can.
//
// WHY A DEFECTIVE SHELL IS REPORTED AND NOT THROWN. createUi THROWS at
// construction when a region is missing (T8): rendering into nowhere is the
// blank screen R3 exists to prevent, so it refuses to be built at all. An
// uncaught throw here would leave a visitor with exactly that blank screen and
// a dead form, and leave the maintainer nothing but a red line in a console
// they may never open. Catching it and naming the missing region keeps the
// failure loud where it can be read and quiet where it cannot be acted on.
//
// PENDING AMENDMENT A1 IS NOT IMPLEMENTED HERE. requirements.md R5 and R6 are
// PROPOSED and NOT YET APPROVED; what this module implements is the APPROVED
// prose of requirements.md § Edge cases — "very long search terms (over 100
// chars → trim)" and "rapid repeated submissions (in-flight request replaced,
// no duplicate renders)" — as tasks.md T9 mandates. Three questions A1 leaves
// open are answered below by the smallest reading of that approved prose, and
// each answer is marked ASSUMPTION: it awaits human ratification and is the
// first thing to revisit if A1 lands differently.

import { fetchVideos } from './api.js';
import { createUi } from './ui.js';

/**
 * The shell's hooks (public/index.html, T8). A `data-role` is the stable name;
 * an id is a styling handle. Only what this module binds to is listed — the
 * regions it renders into are ui.js's, and it never looks them up.
 */
const SELECTORS = Object.freeze({
  FORM: '[data-role="search-form"]',
  INPUT: '[data-role="search-input"]',
  RETRY: '[data-role="retry"]',
});

/**
 * The proxy's ceiling on `q` — `maxLength: 100` in
 * contracts/backend-api.openapi.yaml. It is counted in CHARACTERS (Unicode
 * code points), the unit an OpenAPI `maxLength` is defined in, NOT in the
 * UTF-16 code units JavaScript's `String.length` reports.
 */
const MAX_TERM_CHARACTERS = 100;

/**
 * The term the request will carry: at most MAX_TERM_CHARACTERS characters of
 * what was submitted, otherwise the term unchanged.
 *
 * "TRIM" IS TRUNCATION, NOT A WHITESPACE STRIP (requirements.md § Edge cases,
 * as tasks.md T9 reads it): the trigger names a LENGTH, R1.2 already owns empty
 * and whitespace-only input, and the contract makes an over-length `q` a
 * rejected query (400, T4) rather than a trimmed one — so the browser is the
 * only place a term can be shortened, and the spaces a visitor typed are part
 * of the term (§ Out of scope: "the term is searched as submitted").
 *
 * IT ITERATES, IT DOES NOT SLICE. `String.prototype.slice` counts UTF-16 code
 * units, so on a term containing astral-plane characters it does two wrong
 * things at once: it shortens a term of 100 characters that was never
 * over-length, and it can cut a character in half, sending half a surrogate
 * pair — a code point the visitor never typed, with no valid UTF-8 encoding.
 * A string iterator yields whole code points, so neither can happen.
 *
 * ASSUMPTION (awaiting ratification of Amendment A1): truncation is SILENT.
 * The approved prose fixes only that an over-long term is shortened, and
 * requirements.md § Out of scope already excludes a visible notice, a counter
 * and an input-field rewrite — so nothing is said to the visitor and the field
 * keeps every character they typed, theirs to edit.
 */
const cappedTerm = (term) => {
  const characters = [...term];
  return characters.length <= MAX_TERM_CHARACTERS
    ? term
    : characters.slice(0, MAX_TERM_CHARACTERS).join('');
};

/** R1.2's trigger: nothing but whitespace was submitted. */
const isBlank = (term) => term.trim() === '';

/**
 * A hook this module binds to, or a developer-facing error naming exactly what
 * is absent — the same refusal ui.js makes for the regions it renders into
 * (T8), for the same reason: a form that was never found is a form no visitor
 * can search with, and failing silently hides that behind a page that looks
 * fine.
 */
const mustFind = (root, selector) => {
  const node = root.querySelector(selector);
  if (node === null) throw new Error(`The layout shell is missing the hook ${selector}`);
  return node;
};

/** @see PUBLIC INTERFACE. */
export function startApp(options = {}) {
  const root = options.root ?? globalThis.document;
  const search = options.fetchVideos ?? fetchVideos;
  const ui = options.ui ?? createUi({ root });
  const form = mustFind(root, SELECTORS.FORM);
  const input = mustFind(root, SELECTORS.INPUT);

  /**
   * WHICH SEARCH IS THE CURRENT ONE. Every run takes the next ticket, and only
   * the holder of the newest one may render.
   *
   * ASSUMPTION (awaiting ratification of Amendment A1): a superseded search is
   * DISCARDED ON ARRIVAL rather than aborted in transit. The approved prose
   * fixes the OUTCOME — "in-flight request replaced, no duplicate renders" —
   * and this is the mechanism that reaches it WITHOUT changing api.js's
   * contract: fetchVideos owns its own AbortController and its own 5 s
   * deadline (T7, design.md ADR-8) and takes no signal from a caller, so
   * cancelling in transit would mean reopening that contract. The abandoned
   * request still ends: it resolves or rejects, its ticket is stale, and
   * nothing is rendered from it. Tradeoff, stated not hidden: the superseded
   * request keeps its socket until it or its deadline finishes.
   */
  let ticket = 0;
  /**
   * WHAT THE RETRY CONTROL RE-RUNS: the term of the last search that was
   * actually issued — already capped, so a retry can never resend an
   * over-length `q` the proxy would refuse. `null` until there is one.
   */
  let lastTerm = null;

  const run = async (term) => {
    const mine = ticket + 1;
    ticket = mine;
    lastTerm = term;
    ui.showLoading();
    try {
      const videos = await search(term);
      // Superseded: the visitor has asked something else since. Return without
      // rendering — the newer search owns the screen, including its loading
      // state (R1.3), and a stale answer must not touch either.
      if (ticket !== mine) return;
      // api.js resolves an ARRAY, empty included (design.md § Client-side
      // failure contract). An empty one is R3.2, a search that worked and
      // matched nothing — not showResults, which would render an empty grid
      // and no message and leave the visitor on a blank screen. The term shown
      // is the term SEARCHED, so the sentence describes the search that ran.
      if (videos.length === 0) ui.showEmpty(term);
      else ui.showResults(videos);
    } catch {
      if (ticket !== mine) return;
      // R3.1, one state for every failure. The error is not passed on, not
      // logged and not read: ui.js's showFailure accepts nothing, because a
      // SearchError carries a developer-facing code and a stack full of
      // absolute repository paths and neither belongs on a visitor's screen
      // (design.md § Client-side failure contract).
      ui.showFailure();
    }
  };

  form.addEventListener('submit', (event) => {
    // The browser must not submit the form itself: it would navigate away and
    // take the whole single-page dashboard with it.
    event.preventDefault();
    const term = input.value;
    if (isBlank(term)) {
      // R1.2 — the current view is KEPT (ui.js leaves the results region
      // untouched) and no request is issued: an empty `q` is a 400 at the
      // proxy (T4), so asking would spend a round trip to be told what is
      // already known here. R1.3 is not weakened either: the prompt does not
      // re-enable a submit control that a running search disabled.
      ui.showPrompt();
      return;
    }
    run(cappedTerm(term));
  });

  // R3.1's retry control is rendered fresh by every failure and belongs to no
  // form, so it is caught by delegation rather than bound once: a listener
  // attached to the first button is dead by the second failure — exactly when
  // a visitor is most likely to use it.
  root.addEventListener('click', (event) => {
    // Every click on the page arrives here, so what was clicked is checked
    // before anything happens: a card, the heading or the input must not
    // re-run a search.
    const control = event.target?.closest?.(SELECTORS.RETRY) ?? null;
    if (control === null) return;
    // A retry re-runs THE SEARCH THAT FAILED, not whatever the input now
    // holds: the visitor has not submitted that, and a term of `null` — before
    // any search — is not a search at all.
    if (lastTerm === null) return;
    run(lastTerm);
  });
}

/** @see PUBLIC INTERFACE. */
export function bootstrap(options = {}) {
  const root = options.root ?? globalThis.document;
  const start = () => {
    try {
      startApp({ ...options, root });
    } catch (error) {
      // Developer-facing, and the only thing this module ever says: the
      // visitor is told nothing, because the layer that speaks to them is the
      // one that could not be built.
      console.error('TubeBoard could not start.', error);
    }
  };
  // The regions do not exist until the document is parsed, and createUi throws
  // when one is missing. A module script is deferred, so a page reaches this
  // line already parsed; anything that loads this module earlier waits.
  if (root.readyState === 'loading') {
    root.addEventListener('DOMContentLoaded', start, { once: true });
    return;
  }
  start();
}

// The shipped page has no other way to start: public/index.html loads this
// module by src and carries no inline script (R4.1, T8). Guarded so that
// importing this module outside a browser is inert rather than fatal.
if (globalThis.document !== undefined) bootstrap();
