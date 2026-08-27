// public/js/ui.js — TubeBoard's renderer: the ONE layer that speaks English at
// the visitor (specs/001-youtube-dashboard, tasks.md T8).
//
// design.md § Module layout: "public/js/ui.js — render cards, loading, empty
// and error states (R1.3, R2.x, R3.2)". Single responsibility (constitution
// P6): TURN A SEARCH'S OUTCOME INTO WHAT IS ON SCREEN. It fetches nothing,
// listens to no event, owns no form and keeps no state between calls —
// public/js/api.js (T7) does the fetching and public/js/main.js (T9) does the
// wiring, and this module must stay usable by any caller that can name an
// outcome.
//
// EVERY VISITOR-FACING WORD IN THIS FEATURE IS DEFINED HERE AND NOWHERE ELSE.
// The search service emits `viewCount: null` and no copy (design.md § Data
// model); the proxy answers a fixed developer-facing envelope and no copy
// (ADR-10); api.js carries a fixed developer-facing message and no copy
// (§ Client-side failure contract). R2.3's "stats unavailable", R3.1's
// "Couldn't load videos — try again" and R3.2's "No videos found for '<term>'"
// are all below, in one place, so the words a visitor reads cannot drift
// between layers.
//
// IT IS BROWSER-DELIVERED, so R4.1 applies directly: no API key, no credential
// of any kind, no import of a server-only module. It touches the DOM and
// nothing else — T11's scan of public/ is the enforcement.
//
// PUBLIC INTERFACE
//   createUi(options?): { showLoading, showResults, showEmpty, showFailure,
//                         showPrompt }
//     Binds to the shell's three hooks once and returns the four states a
//     search can be in, plus the one answer to a submission that never became
//     a search (showPrompt, R1.2). Exactly one of the four states is on screen
//     at a time: each first clears both regions, then renders its own content,
//     so no state is ever layered on the last one's leftovers.
//     `options.root` is the Document or Element to render inside (default:
//     globalThis.document — the page in a browser, a parsed shell in a test).
//     THROWS if the root is missing a region it would render into: rendering
//     into nowhere is the blank screen R3 exists to prevent, and a shell
//     without a region is a defect in the shell, so it says which one.
//
//     showLoading()        R1.3 — a loading indicator, and the submit control
//                          DISABLED. It is re-enabled by each of the other
//                          three, because R1.3 disables it only WHILE a
//                          request is in flight and a search that has ended
//                          must leave the visitor able to search again.
//     showResults(videos)  R1.1, R2.1 — one card per video of design.md
//                          § Data model, in the order given, each showing
//                          thumbnail, title, channel name, publish date and
//                          view count (R2.3's label when the count is
//                          unknown). An empty list renders an empty grid and
//                          NO message: R3.2's copy needs the term, and
//                          inventing it here would tell a visitor something
//                          this function was never told.
//     showEmpty(term)      R3.2 — "No videos found for '<term>'", the term
//                          inserted as TEXT and in full.
//     showFailure()        R3.1 — the failure copy and a retry control. Takes
//                          NOTHING: see WHAT A FAILURE MAY SAY.
//     showPrompt()         R1.2 — "Enter a search term". THE ONE THAT CLEARS
//                          NOTHING: the requirement says the current view is
//                          KEPT, so the results region and the submit control
//                          are left exactly as they were and only the message
//                          slot is written. Nothing was searched, so no state
//                          of a search has ended (T9 wires it, and issues no
//                          request at all on this path).
//
// WHAT A FAILURE MAY SAY. R3.1 forbids exposing provider error details, and
// api.js's SearchError carries three things: a fixed message, a `code` that is
// a DIAGNOSTIC for a developer at a console, and a `stack` full of absolute
// repository paths and line numbers (design.md § Client-side failure
// contract). None of them belongs on screen. Branching the copy on `code`
// would tell a visitor which failure occurred — the very detail the proxy's
// fixed envelope and api.js's fixed message both exist to withhold — so
// showFailure() ACCEPTS NO ERROR AT ALL: a value that never reaches this
// module cannot be rendered by it, by accident or by a later edit.
//
// A RESOLVED EMPTY LIST IS NOT A FAILURE. R3.2 is a search that worked and
// matched nothing; R3.1 is a search that did not work. They are separate
// functions with separate copy, and the retry control belongs only to the
// second — offering it for the first would tell a visitor to retry a search
// that already succeeded.
//
// EXTERNAL TEXT IS DATA, NEVER MARKUP (constitution P5). The search term is
// the visitor's and every card field is the provider's: both are inserted with
// textContent into nodes built here, never by assigning innerHTML, so a term
// or a title that looks like an HTML tag renders as those literal characters.
//
// NOT IMPLEMENTED HERE, deliberately: the form's submit handler, the
// client-side length cap and request supersession (T9 — and requirements.md
// R5/R6 are a PENDING, UNAPPROVED amendment); the card's youtube.com link and
// its new tab (T10 — a card is queried by `data-role`, so its contents can be
// wrapped in an anchor without disturbing anything here; note that T10 owns
// checking `video.url`'s scheme before it becomes an href); and any styling —
// this module ships structure, not CSS. R1.2's "Enter a search term" is here
// as of T9, in the message slot the note above always reserved for it: WHEN it
// is shown is the submit path's decision, but the WORDS are visitor-facing and
// no visitor-facing word is defined outside this module.

/**
 * The shell's hooks (public/index.html). A `data-role` is the stable name; an
 * id is a styling handle. Only the three regions this module writes to are
 * listed — the form and the input are T9's to find.
 */
const SELECTORS = Object.freeze({
  STATUS: '[data-role="status"]',
  RESULTS: '[data-role="results"]',
  SUBMIT: '[data-role="search-submit"]',
});

/**
 * Everything a visitor reads. PROMPT, FAILURE and STATS_UNAVAILABLE are
 * transcribed character for character from requirements.md (R1.2, R3.1, R2.3),
 * as is emptyMessage's sentence (R3.2); LOADING and RETRY are this module's own
 * wording, since R1.3 requires an indicator and R3.1 a control without fixing
 * either one's words.
 */
const COPY = Object.freeze({
  LOADING: 'Searching…',
  PROMPT: 'Enter a search term',
  FAILURE: "Couldn't load videos — try again",
  RETRY: 'Retry',
  STATS_UNAVAILABLE: 'stats unavailable',
});

/** R3.2's sentence. The term is interpolated into a STRING, never into markup. */
const emptyMessage = (term) => `No videos found for '${term}'`;

/** Month names, so a rendered date depends on no locale data and no time zone. */
const MONTHS = Object.freeze([
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]);

/** A required region, or a developer-facing error naming exactly what is absent. */
const mustFind = (root, selector) => {
  const node = root.querySelector(selector);
  if (node === null) throw new Error(`The layout shell is missing the region ${selector}`);
  return node;
};

/**
 * A new element carrying a role and, when given, its text. `textContent` is
 * the only way text enters the DOM in this module: it assigns characters, it
 * never parses them, so nothing a provider or a visitor supplies can become an
 * element or an event handler.
 */
const element = (doc, tag, role, text) => {
  const node = doc.createElement(tag);
  node.dataset.role = role;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** A string field of the data model, or '' for anything that is not one. */
const stringOf = (value) => (typeof value === 'string' ? value : '');

/** Thousands separators without a locale, so one card reads the same everywhere. */
const grouped = (count) => String(count).replace(/\B(?=(\d{3})+$)/g, ',');

/**
 * R2.1's view count, or R2.3's label in its place. "Missing statistics" is any
 * value that is not an exact non-negative integer — design.md ADR-7 already
 * normalizes an unusable count to null, and this treats an absent field the
 * same way. ZERO IS A COUNT, not a missing one: the provider said zero, and
 * saying "stats unavailable" instead would report something it never sent.
 */
const viewsText = (viewCount) =>
  Number.isInteger(viewCount) && viewCount >= 0
    ? `${grouped(viewCount)} ${viewCount === 1 ? 'view' : 'views'}`
    : COPY.STATS_UNAVAILABLE;

/**
 * R2.1's publish date, read in UTC so a card shows one calendar day to every
 * visitor rather than shifting by their offset. '' — design.md ADR-5's "the
 * provider offered nothing usable" — and any timestamp that cannot be read
 * both render as NOTHING: the spec gives a label for missing statistics only,
 * so inventing one for a missing date would put words on screen no requirement
 * asked for, and "Invalid Date" would be worse than either.
 */
const publishedText = (publishedAt) => {
  const parsed = new Date(stringOf(publishedAt));
  if (Number.isNaN(parsed.getTime())) return '';
  return `${MONTHS[parsed.getUTCMonth()]} ${parsed.getUTCDate()}, ${parsed.getUTCFullYear()}`;
};

/**
 * The thumbnail slot. The slot is always there, so every card has the same
 * shape; the <img> is there only when the provider gave a URL. No placeholder
 * image is derived or invented (ADR-5, ADR-6), and no `<img src="">` is left
 * behind — a browser resolves an empty src against the page itself and
 * re-requests the document. `alt` is empty because the image is decorative:
 * the title it illustrates is the next element.
 */
const thumbnailOf = (doc, video) => {
  const frame = element(doc, 'div', 'thumbnail');
  const source = stringOf(video.thumbnailUrl);
  if (source !== '') {
    const image = doc.createElement('img');
    image.setAttribute('src', source);
    image.setAttribute('alt', '');
    frame.append(image);
  }
  return frame;
};

/** One card: R2.1's five fields, in one shape whatever the data model carries. */
const cardOf = (doc, video) => {
  const card = element(doc, 'li', 'video-card');
  const published = element(doc, 'time', 'published', publishedText(video.publishedAt));
  // The machine-readable value only when there is one to state.
  if (published.textContent !== '') published.setAttribute('datetime', stringOf(video.publishedAt));
  card.append(
    thumbnailOf(doc, video),
    element(doc, 'h2', 'title', stringOf(video.title)),
    element(doc, 'p', 'channel', stringOf(video.channelTitle)),
    published,
    element(doc, 'p', 'views', viewsText(video.viewCount)),
  );
  return card;
};

/**
 * R3.1's retry control. Rendered, not wired: a retry is simply another search,
 * and the submit path is T9's. `type="button"` so that moving it inside a form
 * later cannot turn it into a stray submit.
 */
const retryControl = (doc) => {
  const button = element(doc, 'button', 'retry', COPY.RETRY);
  button.setAttribute('type', 'button');
  return button;
};

/**
 * @param {{root?: Document|Element}} [options] see PUBLIC INTERFACE.
 * @returns {{showLoading: Function, showResults: Function, showEmpty: Function,
 *            showFailure: Function, showPrompt: Function}} the four states a
 *            search can be in, plus the one answer to a submission that never
 *            became a search (showPrompt, R1.2).
 * @throws {Error} when `root` lacks a region this module renders into.
 */
export function createUi(options = {}) {
  const root = options.root ?? globalThis.document;
  // Nodes are created by the document that will own them, not by whichever
  // document happens to be global.
  const doc = root.ownerDocument ?? root;
  const status = mustFind(root, SELECTORS.STATUS);
  const results = mustFind(root, SELECTORS.RESULTS);
  const submit = mustFind(root, SELECTORS.SUBMIT);

  /**
   * The one transition every state makes first: both regions emptied, and the
   * submit control disabled exactly while a request is in flight (R1.3).
   */
  const reset = (inFlight) => {
    status.replaceChildren();
    results.replaceChildren();
    submit.disabled = inFlight;
  };

  return {
    /** R1.3 — an indicator, and no way to submit again until this search ends. */
    showLoading() {
      reset(true);
      status.append(element(doc, 'p', 'loading', COPY.LOADING));
    },

    /** R1.1, R2.1 — one card per video, replacing whatever was on screen. */
    showResults(videos) {
      reset(false);
      // A caller with nothing to show gets an empty grid rather than an
      // exception: a renderer that throws leaves exactly the blank screen R3
      // exists to prevent.
      const list = Array.isArray(videos) ? videos : [];
      results.append(...list.map((video) => cardOf(doc, video ?? {})));
    },

    /** R3.2 — the term, in full and as text, in the sentence the spec fixes. */
    showEmpty(term) {
      reset(false);
      status.append(element(doc, 'p', 'message', emptyMessage(String(term ?? ''))));
    },

    /** R3.1 — one fixed sentence and a retry control, whatever went wrong. */
    showFailure() {
      reset(false);
      status.append(element(doc, 'p', 'message', COPY.FAILURE), retryControl(doc));
    },

    /**
     * R1.2 — the message, and the view left exactly as it is. It does NOT call
     * reset: the requirement says the current view is KEPT, so the cards of
     * the last search stay on screen, and the submit control keeps whatever
     * state it had — re-enabling it here would re-enable it in the middle of a
     * search that is still running, which is precisely what R1.3 forbids.
     * Only the message slot is written, so the prompt cannot pile up when a
     * visitor submits an empty term twice.
     */
    showPrompt() {
      status.replaceChildren(element(doc, 'p', 'message', COPY.PROMPT));
    },
  };
}
