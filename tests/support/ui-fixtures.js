// Shared fixtures for T8's DOM suite — tests/ui.states.test.js (the loading,
// results, empty and failure states of public/js/ui.js, plus the layout shell
// public/index.html those states render into). Split out under constitution P6
// for the same reason tests/support/api-fixtures.js was: the suite stays about
// behaviour, this file holds what it renders WITH, and both stay well under
// 500 lines.
//
// This module is NOT a suite: vitest.config.js collects `tests/**/*.test.js`,
// which this name does not match, so it contributes no test and no assertion.
// It contains no assertion for that reason.
//
// It imports NOTHING from public/js/ui.js on purpose. Every string and every
// selector below is transcribed from requirements.md, design.md or the shell
// contract, so a suite built on them fails when the implementation moves —
// which importing the module's own constants could never do (T3a and T7 pin
// their numbers from the requirement the same way).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository root — this file is two directories below it. */
export const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * The REAL shipped shell, read from disk rather than hand-written here: the
 * states are worth nothing if they render into a page that does not carry the
 * regions they target, so every test below runs against the file a browser
 * would actually receive (design.md § Module layout, "public/index.html —
 * layout shell").
 */
export const SHELL_HTML = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');

/** A fresh, script-free parse of that shell — one per test, never shared. */
export const shell = () => new DOMParser().parseFromString(SHELL_HTML, 'text/html');

/**
 * The shell's body copied into the live page document, minus its <script>
 * elements (nothing here executes browser modules; T9 owns the wiring). For
 * the one test that exercises the default root.
 */
export const installShell = (doc = document) => {
  const parsed = shell();
  parsed.querySelectorAll('script').forEach((script) => script.remove());
  doc.body.replaceChildren(...[...parsed.body.childNodes].map((node) => doc.importNode(node, true)));
  return doc;
};

/**
 * Visitor-facing copy, transcribed character for character from
 * requirements.md (R2.3, R3.1, R3.2) and matched by
 * specs/001-youtube-dashboard/tests/dashboard.feature. The dash in FAILURE is
 * an em dash and the quotes around a term are straight ASCII apostrophes,
 * exactly as the requirement writes them.
 */
export const COPY = Object.freeze({
  FAILURE: "Couldn't load videos — try again",
  STATS_UNAVAILABLE: 'stats unavailable',
  emptyFor: (term) => `No videos found for '${term}'`,
});

/** design.md § Data model — one already-normalized video, as the proxy sends it. */
export const video = (n, overrides = {}) => ({
  id: `vid-${n}`,
  title: `Video ${n}`,
  channelTitle: `Channel ${n}`,
  publishedAt: '2026-03-07T23:30:00Z',
  thumbnailUrl: `https://i.example.test/${n}.jpg`,
  viewCount: n * 1000 + 234,
  url: `https://www.youtube.com/watch?v=vid-${n}`,
  ...overrides,
});

/** R1.1's ceiling of twelve, in order. */
export const TWELVE = [...Array(12)].map((_, index) => video(index + 1));

/**
 * A term that is markup. Rendered with innerHTML it becomes an element with an
 * event handler; rendered as text it stays these literal characters. The term
 * is visitor-supplied, so which of the two happens is a security property, not
 * a cosmetic one (constitution P5).
 */
export const HOSTILE = '<img src=x onerror=alert(1)>';

/**
 * A URL that is an ATTRIBUTE BREAKOUT rather than markup. It is the provider's
 * thumbnailUrl, and a thumbnail is the one field of a card that does not land
 * in text, so quoting-by-textContent cannot protect it: set with setAttribute
 * this whole string stays one value, but interpolated into a markup template
 * the embedded quote closes `src` and the rest becomes a REAL event handler
 * that a browser runs on the first failed load. Same rule as HOSTILE
 * (constitution P5), different insertion point.
 */
export const HOSTILE_URL = 'x" onerror="alert(1)';

/** A non-Latin term. T12 owns the end-to-end round trip; here, only rendering. */
export const NON_LATIN = '日本語 音楽';

// The shell contract: what public/index.html offers and public/js/ui.js
// targets. Written as literals here — and again in the implementation — so
// that a renamed hook reds this suite instead of silently moving both sides.
export const statusOf = (doc) => doc.querySelector('[data-role="status"]');
export const resultsOf = (doc) => doc.querySelector('[data-role="results"]');
export const submitOf = (doc) => doc.querySelector('[data-role="search-submit"]');
export const messageOf = (doc) => statusOf(doc).querySelector('[data-role="message"]');
export const retryOf = (doc) => statusOf(doc).querySelector('[data-role="retry"]');
export const cardsIn = (doc) => [...resultsOf(doc).querySelectorAll('[data-role="video-card"]')];

/**
 * One slot of a card, by role. Queried by role rather than by tag or position
 * so that T10 wrapping a card's contents in a youtube.com link (R2.2) does not
 * red a single assertion here.
 */
export const slot = (card, role) => card.querySelector(`[data-role="${role}"]`);

export const textOf = (node) => node?.textContent ?? '';

/**
 * Every attribute NAME on a subtree, the root element included. Read off the
 * live DOM rather than off serialized HTML, so an assertion about what a
 * rendered node carries cannot be satisfied by escaping in the serializer: an
 * `onerror` that a parser produced is an `onerror` here whatever it prints as.
 */
export const attributeNamesIn = (node) =>
  [node, ...node.querySelectorAll('*')].flatMap((el) => [...el.attributes].map((a) => a.name));
