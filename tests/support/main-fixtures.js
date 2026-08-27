// Shared fixtures for T9's three suites — tests/main.test.js (one search, from
// the submit event to what is on screen), tests/main.edges.test.js (the two
// edge cases requirements.md § Edge cases lists as prose: an over-long term and
// rapid repeated submissions) and tests/main.bootstrap.test.js (how the module
// attaches itself to a page). Split out under constitution P6 for the same
// reason tests/support/api-fixtures.js and tests/support/ui-fixtures.js were:
// one responsibility per file, all of them well under 500 lines, and one
// definition of what the suites drive the page WITH so they cannot drift apart.
//
// This module is NOT a suite: vitest.config.js collects `tests/**/*.test.js`,
// which this name does not match, so it contributes no test and no assertion.
// It contains no assertion for that reason.
//
// It imports NOTHING from public/js/main.js. Every string, selector and number
// below is transcribed from requirements.md or from
// contracts/backend-api.openapi.yaml, so a suite built on them fails when the
// implementation moves — which importing the module's own constants could
// never do (T3a, T7 and T8 pin their values from the spec the same way).
import { vi } from 'vitest';
import { cardsIn, installShell, slot, textOf } from './ui-fixtures.js';

/**
 * R1.2's copy, transcribed character for character from requirements.md
 * ("SHALL keep the current view and show the message 'Enter a search term'").
 * It belongs to public/js/ui.js, with every other visitor-facing word; the
 * suites assert that it appears there and NOT in the wiring layer.
 */
export const PROMPT = 'Enter a search term';

/**
 * The proxy's ceiling on `q` — `maxLength: 100` in
 * contracts/backend-api.openapi.yaml, counted in CHARACTERS (Unicode code
 * points), which is the unit an OpenAPI `maxLength` is defined in. A term
 * longer than this is a 400 at the proxy, so the browser must shorten it
 * before the request leaves (requirements.md § Edge cases, "over 100 chars →
 * trim").
 */
export const MAX_TERM_CHARACTERS = 100;

// The shell contract (public/index.html, T8). Written as literals here — and
// again in the implementation — so a renamed hook reds these suites instead of
// silently moving both sides.
export const formOf = (doc) => doc.querySelector('[data-role="search-form"]');
export const inputOf = (doc) => doc.querySelector('[data-role="search-input"]');
export const retryControlOf = (doc) => doc.querySelector('[data-role="retry"]');

/** What the visitor typed, put where a browser would have put it. */
export const type = (doc, term) => {
  inputOf(doc).value = term;
  return inputOf(doc);
};

/**
 * A submission of `term`, as a browser raises it: a cancelable, bubbling
 * `submit` event on the form. The EVENT is returned so a suite can assert the
 * page was never handed to the browser's own navigation (defaultPrevented).
 * Dispatching it directly is also the path R1.3's disabled control leaves
 * open — Enter in the input field, or a click that races the disable — which
 * is exactly the path rapid resubmission has to survive.
 */
export const submitSearch = (doc, term) => {
  if (term !== undefined) type(doc, term);
  const event = new Event('submit', { bubbles: true, cancelable: true });
  formOf(doc).dispatchEvent(event);
  return event;
};

/** R3.1's retry control, activated the way a visitor activates it. */
export const clickRetry = (doc) => retryControlOf(doc).click();

/**
 * Lets every pending microtask run. A macrotask turn, not a fixed number of
 * `await`s, so a suite never has to know how many promises deep a rendering
 * path is. No fake timers here: T7 owns the 5 s ceiling and this task adds no
 * timer of its own.
 */
export const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** The terms the api wrapper was really called with, in order. */
export const sentTerms = (search) => search.mock.calls.map(([term]) => term);

/** The card titles on screen, in order — R1.1's "display them as cards". */
export const titlesIn = (doc) => cardsIn(doc).map((card) => textOf(slot(card, 'title')));

/** A stand-in for api.js's fetchVideos that resolves the proxy's videos. */
export const resolving = (videos) => vi.fn(async () => videos);

/** A stand-in that fails the way api.js's contract says a search fails. */
export const rejecting = (error) => vi.fn(async () => { throw error; });

/**
 * A stand-in whose calls are settled BY THE TEST, one at a time. Two searches
 * in flight at once is the whole subject of rapid resubmission, and the only
 * way to assert what happens in whatever order they come back is to choose
 * that order here.
 */
export const deferredSearch = () => {
  const pending = [];
  const search = vi.fn((term) => new Promise((resolve, reject) => {
    pending.push({ term, resolve, reject });
  }));
  search.pending = pending;
  search.settle = async (index, videos) => {
    pending[index].resolve(videos);
    await flush();
  };
  search.fail = async (index, error) => {
    pending[index].reject(error);
    await flush();
  };
  return search;
};

/** The characters of `text`, counted the way the contract's maxLength counts. */
export const characters = (text) => [...text];

/**
 * True when `text` contains half of a surrogate pair — the wreckage a
 * code-unit slice leaves behind when it cuts an astral character in two. Such
 * a term is not the visitor's term at all: it carries a code point that was
 * never typed and cannot be encoded as valid UTF-8.
 */
export const hasLoneSurrogate = (text) =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

/** `count` characters whose positions differ, so a slice from the wrong end shows. */
export const asciiTerm = (count) => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  return [...Array(count)].map((_, index) => alphabet[index % alphabet.length]).join('');
};

/**
 * ONE character that JavaScript stores as TWO UTF-16 code units (U+1F600, an
 * astral-plane code point). It is what makes "count characters" and "count
 * String.length" different questions, and a term built from it is the case a
 * naive `String.slice` gets wrong in both directions.
 */
export const EMOJI = '\u{1F600}';

/** `count` characters, every one of them astral: 2 × count code units. */
export const astralTerm = (count) => EMOJI.repeat(count);

/**
 * Imports public/js/main.js with a valid shell installed in the live page, so
 * the module-scope start binds to it quietly instead of reporting a defective
 * one. The page is emptied again afterwards: suites that call startApp or
 * bootstrap themselves drive their own parsed shell, one per test.
 * `fresh` drops the module cache first, which is what makes the module-scope
 * start observable — it runs once per load, and this is the only way to
 * observe a load.
 */
export const loadMain = async ({ fresh = false, keepPage = false } = {}) => {
  if (fresh) vi.resetModules();
  if (!keepPage) installShell(document);
  const module = await import('../../public/js/main.js');
  if (!keepPage) document.body.replaceChildren();
  return module;
};
