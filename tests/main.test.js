// @vitest-environment jsdom
//
// Task T9 (specs/001-youtube-dashboard/tasks.md) — public/js/main.js, the one
// module that knows about both public/js/api.js and public/js/ui.js. This
// suite owns ONE SEARCH: what a submission asks for, what each of its three
// outcomes puts on screen, what an empty term does instead, and what R3.1's
// retry control re-runs.
//
// R1.1 the visitor submits a term → up to 12 matching videos, displayed as cards.
// R1.2 an empty or whitespace-only term → the current view is KEPT and the
//      message "Enter a search term" is shown. No request is issued: the
//      assertion that fetchVideos is never called is this requirement's
//      browser-side half, and T4's 400 is its server-side half.
// R1.3 while the request is in flight, a loading indicator and a disabled
//      submit control (rendered by ui.js, T8; INVOKED here).
// R3.1 a failed search → the failure copy and a retry control, with no
//      provider detail — and the error itself never crosses into ui.js.
// R3.2 zero results → "No videos found for '<term>'".
//
// THE SEAMS. tests/main.edges.test.js owns the two behaviours requirements.md
// § Edge cases lists as prose — an over-long term ("over 100 chars → trim")
// and rapid repeated submissions — and tests/main.bootstrap.test.js owns how
// this module attaches itself to a page. Split under constitution P6 (files
// under 500 lines) along lines the task itself already draws; the three share
// only tests/support/main-fixtures.js and tests/support/ui-fixtures.js, never
// a helper that carries an assertion.
//
// PENDING AMENDMENT A1 IS NOT IMPLEMENTED HERE. R5 and R6 (requirements.md)
// would give the two edge cases EARS IDs, but they are NOT YET APPROVED, so
// nothing below cites them and nothing below implements anything that exists
// only in them. What is implemented is the approved prose, which has always
// been in § Edge cases.
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: the
// card's youtube.com link and its new tab (T10 — every card query below goes
// through a data-role, so wrapping a card's contents in an anchor reds
// nothing); the credential scan of public/ (T11); and the end-to-end Gherkin
// pass, non-Latin round trip included (T12, the single owner of that edge
// case).
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SEARCH_ERROR_CODES, SearchError } from '../public/js/api.js';
import { createUi } from '../public/js/ui.js';
import {
  COPY, ROOT, TWELVE, cardsIn, installShell, messageOf, retryOf, shell, statusOf,
  submitOf, textOf,
} from './support/ui-fixtures.js';
import {
  PROMPT, clickRetry, deferredSearch, flush, inputOf, loadMain, rejecting,
  resolving, sentTerms, submitSearch, titlesIn,
} from './support/main-fixtures.js';

const TERM = 'spec-driven development';

let startApp;

beforeAll(async () => {
  // Imported with a shell in the live page so the module-scope start (T9's
  // bootstrap, tests/main.bootstrap.test.js) binds to a valid one rather than
  // reporting a defective page as a side effect of collecting this file. Every
  // test below drives its own freshly parsed shell instead.
  ({ startApp } = await loadMain());
});

afterEach(() => {
  document.body.replaceChildren();
});

/** A parsed shell with the wiring bound to it, and the search it will call. */
const wired = (search, options = {}) => {
  const doc = shell();
  startApp({ root: doc, fetchVideos: search, ...options });
  return { doc, search };
};

describe('T9 what a submission asks for and what it renders (R1.1)', () => {
  it('calls the api wrapper with the entered term and renders the videos it resolves', async () => {
    const { doc, search } = wired(resolving(TWELVE));

    submitSearch(doc, TERM);
    await flush();

    expect(search).toHaveBeenCalledTimes(1);
    expect(sentTerms(search)).toEqual([TERM]);
    // R1.1's "display them as cards": one card per video the proxy sent, in
    // the order it sent them — the renderer's own guarantees are T8's.
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(titlesIn(doc)).toEqual(TWELVE.map((video) => video.title));
  });

  it('defaults to the page it is running in', async () => {
    // The shipped page calls nothing and passes nothing (public/index.html
    // carries no inline script, T8), so the defaults are the whole browser
    // path: this asserts the root default the way T8 asserts createUi's.
    installShell(document);
    const search = resolving(TWELVE);
    startApp({ fetchVideos: search });

    submitSearch(document, TERM);
    await flush();

    expect(sentTerms(search)).toEqual([TERM]);
    expect(cardsIn(document)).toHaveLength(TWELVE.length);
  });

  it('keeps the term the visitor typed, spaces and all, rather than rewriting it', async () => {
    // requirements.md § Out of scope: "the term is searched as submitted" — no
    // case folding, no whitespace collapsing, and no surrounding-whitespace
    // strip. T5 pins the other side of that: the proxy measures maxLength on
    // the SUBMITTED value, before trimming.
    const { doc, search } = wired(resolving([]));

    submitSearch(doc, '  chess  ');
    await flush();

    expect(sentTerms(search)).toEqual(['  chess  ']);
  });

  it('handles the submission itself, so the browser never reloads the page', async () => {
    const { doc } = wired(resolving(TWELVE));

    const event = submitSearch(doc, TERM);
    await flush();

    // Non-vacuity: a submit event that was not cancelable could report
    // defaultPrevented false for a reason that has nothing to do with the
    // handler.
    expect(event.cancelable).toBe(true);
    // Without this, the form navigates: the browser leaves for /?q=… and
    // everything the wiring just rendered is thrown away with the document.
    expect(event.defaultPrevented).toBe(true);
  });

  it('shows the loading state while the request is in flight and ends it when the search does (R1.3)', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);

    submitSearch(doc, TERM);
    await flush();

    expect(statusOf(doc).querySelector('[data-role="loading"]')).not.toBeNull();
    expect(submitOf(doc).disabled).toBe(true);

    await search.settle(0, TWELVE);

    expect(statusOf(doc).querySelector('[data-role="loading"]')).toBeNull();
    expect(submitOf(doc).disabled).toBe(false);
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
  });

  it("shows R3.2's message, not an empty grid, when the search matched nothing", async () => {
    // api.js RESOLVES an empty array for a search that worked and matched
    // nothing, and ui.js's showResults renders an empty list with NO message
    // (design.md § Client-side failure contract, T8). Choosing between the two
    // states is this module's job; getting it wrong leaves the visitor on the
    // blank screen R3 exists to prevent.
    const { doc, search } = wired(resolving([]));

    submitSearch(doc, 'zzzzqqqq');
    await flush();

    expect(sentTerms(search)).toEqual(['zzzzqqqq']);
    expect(textOf(messageOf(doc))).toBe(COPY.emptyFor('zzzzqqqq'));
    expect(cardsIn(doc)).toHaveLength(0);
    expect(retryOf(doc)).toBeNull(); // a search that worked is not a failure
  });

  it("shows R3.1's failure with a retry control when the search rejects", async () => {
    const error = new SearchError(SEARCH_ERROR_CODES.RESPONSE);
    const { doc } = wired(rejecting(error));

    submitSearch(doc, TERM);
    await flush();

    expect(textOf(messageOf(doc))).toBe(COPY.FAILURE);
    expect(retryOf(doc)).not.toBeNull();
    expect(cardsIn(doc)).toHaveLength(0);
    expect(textOf(statusOf(doc))).not.toContain('No videos found');
  });

  it('hands the error to nothing: showFailure is called with no arguments at all', async () => {
    // design.md § Client-side failure contract: `code` is a DIAGNOSTIC for a
    // developer at a console and `stack` carries absolute repository paths, so
    // ui.js's showFailure ACCEPTS NO ERROR (T8). A value that never crosses
    // this boundary cannot be rendered by a later edit on the other side.
    const doc = shell();
    const ui = createUi({ root: doc });
    vi.spyOn(ui, 'showFailure');
    const error = new SearchError(SEARCH_ERROR_CODES.TIMEOUT);
    // Non-vacuity: the error really does carry what must not cross.
    expect(error.stack).toContain(ROOT);
    startApp({ root: doc, fetchVideos: rejecting(error), ui });

    submitSearch(doc, TERM);
    await flush();

    expect(ui.showFailure).toHaveBeenCalledTimes(1);
    expect(ui.showFailure.mock.calls[0]).toEqual([]);
    const html = doc.documentElement.outerHTML;
    expect(html).toContain(COPY.FAILURE); // non-vacuity: the failure did render
    expect(html).not.toContain('SearchError');
    expect(html).not.toContain(SEARCH_ERROR_CODES.TIMEOUT);
    expect(html).not.toContain(ROOT);
  });
});

describe('T9 an empty or whitespace-only term (R1.2)', () => {
  it.each([
    ['nothing typed at all', ''],
    ['one space', ' '],
    ['several spaces', '     '],
    ['a tab', '\t'],
    ['a newline', '\n'],
    ['a non-breaking space', '\u00a0'],
  ])('shows the prompt and issues no request for %s', async (_name, term) => {
    const { doc, search } = wired(resolving(TWELVE));

    submitSearch(doc, term);
    await flush();

    // The requirement's own words, and the request that must not happen: an
    // empty q is a 400 at the proxy (T4), so asking at all would spend a round
    // trip to be told what the browser already knows.
    expect(textOf(messageOf(doc))).toBe(PROMPT);
    expect(search).not.toHaveBeenCalled();
  });

  it('answers repeated blank submissions with ONE prompt, not a pile of them', async () => {
    // The prompt is the one answer that clears nothing — R1.2 keeps the
    // current view, so ui.js's showPrompt leaves the results region and the
    // submit control exactly as they were. That makes it the one answer that
    // could ACCUMULATE, and a visitor who hits Enter on an empty field three
    // times must read the message once rather than three times.
    const { doc, search } = wired(resolving(TWELVE));

    submitSearch(doc, '');
    submitSearch(doc, ' ');
    submitSearch(doc, '\t');
    await flush();

    expect(statusOf(doc).querySelectorAll('[data-role="message"]')).toHaveLength(1);
    expect(textOf(messageOf(doc))).toBe(PROMPT);
    // The whole region, not just its message slots: a second copy of the
    // sentence is a second copy wherever it landed.
    expect(textOf(statusOf(doc)).trim()).toBe(PROMPT);
    // Non-vacuity: all three really did take R1.2's path — a submission that
    // had issued a request would have been answered by a state that clears.
    expect(search).not.toHaveBeenCalled();
  });

  it('keeps the current view: the cards of the last search stay on screen', async () => {
    const { doc, search } = wired(resolving(TWELVE));
    submitSearch(doc, TERM);
    await flush();
    expect(cardsIn(doc)).toHaveLength(TWELVE.length); // non-vacuity: a view to keep

    submitSearch(doc, '   ');
    await flush();

    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(titlesIn(doc)).toEqual(TWELVE.map((video) => video.title));
    expect(textOf(messageOf(doc))).toBe(PROMPT);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('does not weaken R1.3: a blank submit during a search leaves the control disabled', async () => {
    // R1.3 disables the submit control WHILE a request is in flight, which is
    // why this path is reached mainly by Enter in the input or by racing the
    // disable. Answering it must not re-enable the control or cancel the
    // search that is still running.
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, TERM);
    await flush();
    expect(submitOf(doc).disabled).toBe(true);

    submitSearch(doc, '  ');
    await flush();

    expect(search).toHaveBeenCalledTimes(1);
    expect(submitOf(doc).disabled).toBe(true);
    expect(textOf(messageOf(doc))).toBe(PROMPT);

    // And the search that was already running still lands.
    await search.settle(0, TWELVE);
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(submitOf(doc).disabled).toBe(false);
  });

  it('leaves the copy in ui.js: the wiring layer never spells the message out', () => {
    // Every visitor-facing word in this feature is defined in public/js/ui.js
    // and nowhere else (T8). Getting the prompt from there rather than
    // repeating the literal here is what keeps that true — two copies drift,
    // and a reader cannot tell which one a visitor saw.
    const source = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
    const wiring = source('public', 'js', 'main.js');

    expect(wiring.length).toBeGreaterThan(0); // non-vacuity: the file was read
    expect(wiring).not.toContain(PROMPT);
    expect(source('public', 'js', 'ui.js')).toContain(PROMPT);
  });
});

describe("T9 R3.1's retry control", () => {
  it('re-runs the search that failed', async () => {
    const search = vi.fn()
      .mockRejectedValueOnce(new SearchError(SEARCH_ERROR_CODES.NETWORK))
      .mockResolvedValue(TWELVE);
    const { doc } = wired(search);
    submitSearch(doc, TERM);
    await flush();
    expect(textOf(messageOf(doc))).toBe(COPY.FAILURE); // non-vacuity: it failed

    clickRetry(doc);
    await flush();

    expect(search).toHaveBeenCalledTimes(2);
    expect(sentTerms(search)).toEqual([TERM, TERM]);
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(retryOf(doc)).toBeNull();
  });

  it('re-runs the term that was searched, not whatever the input now holds', async () => {
    // The retry control is rendered outside the form and belongs to the search
    // that failed. A visitor who has since typed something else has not
    // submitted it, and a retry that quietly searched for it would answer a
    // question nobody asked.
    const search = vi.fn()
      .mockRejectedValueOnce(new SearchError(SEARCH_ERROR_CODES.TIMEOUT))
      .mockResolvedValue([]);
    const { doc } = wired(search);
    submitSearch(doc, TERM);
    await flush();

    inputOf(doc).value = 'something else entirely';
    clickRetry(doc);
    await flush();

    expect(sentTerms(search)).toEqual([TERM, TERM]);
    expect(textOf(messageOf(doc))).toBe(COPY.emptyFor(TERM));
  });

  it('works for the second failure too, not only the first', async () => {
    // ui.js renders a NEW retry control on every failure (T8), so wiring only
    // the first button leaves a visitor with a dead control the second time —
    // exactly when they are most likely to use it.
    const search = vi.fn().mockRejectedValue(new SearchError(SEARCH_ERROR_CODES.RESPONSE));
    const { doc } = wired(search);
    submitSearch(doc, TERM);
    await flush();
    const first = retryOf(doc);

    clickRetry(doc);
    await flush();
    const second = retryOf(doc);
    clickRetry(doc);
    await flush();

    expect(second).not.toBe(first); // non-vacuity: it really is a new control
    expect(search).toHaveBeenCalledTimes(3);
    expect(sentTerms(search)).toEqual([TERM, TERM, TERM]);
    expect(textOf(messageOf(doc))).toBe(COPY.FAILURE);
  });

  it('ignores clicks that are not on it', async () => {
    // The control is caught by delegation, which means every click on the page
    // reaches this listener. A listener that did not check what was clicked
    // would re-run the last search on any click at all — including, once T10
    // lands, a click on a card, whose job is to open the video.
    const { doc, search } = wired(resolving(TWELVE));
    submitSearch(doc, TERM);
    await flush();
    expect(search).toHaveBeenCalledTimes(1); // non-vacuity: there is one to re-run

    for (const node of [doc.querySelector('h1'), inputOf(doc), statusOf(doc)]) node.click();
    await flush();

    expect(search).toHaveBeenCalledTimes(1);
  });

  it('issues nothing when a retry control is activated before any search', async () => {
    // Nothing has been searched yet, so there is nothing to retry: a request
    // built from the absence of a term would ask the proxy for `q=undefined`.
    const doc = shell();
    const ui = createUi({ root: doc });
    const search = resolving(TWELVE);
    startApp({ root: doc, fetchVideos: search, ui });
    ui.showFailure();

    clickRetry(doc);
    await flush();

    expect(search).not.toHaveBeenCalled();
    expect(textOf(messageOf(doc))).toBe(COPY.FAILURE);
  });
});
