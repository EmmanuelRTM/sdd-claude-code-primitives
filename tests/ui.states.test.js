// @vitest-environment jsdom
//
// Task T8 (specs/001-youtube-dashboard/tasks.md) — public/js/ui.js, the only
// layer of TubeBoard that speaks to a visitor, and public/index.html, the
// shell it renders into. The states that put a MESSAGE on screen, and the
// transitions between all four:
//
// R1.1 the search form the visitor submits a term with (the shell's half).
// R1.3 a loading indicator, and the submit control DISABLED while in flight.
// R3.1 "Couldn't load videos — try again" with a retry control, and no
//      provider error detail exposed.
// R3.2 "No videos found for '<term>'".
//
// THE SEAM. The state that puts CARDS on screen — showResults, R2.1's five
// fields and R2.3's "stats unavailable" label — lives in
// tests/ui.results.test.js, split out under constitution P6 (files under 500
// lines) along the line the states already draw: a search either produced
// cards or produced a message. No requirement crosses the seam, and the two
// files share only the fixtures in tests/support/ui-fixtures.js — never a
// helper that carries an assertion.
//
// R3.1 AND R3.2 ARE NOT THE SAME OUTCOME and this suite never lets them blur:
// api.js RESOLVES an empty array for a search that matched nothing (R3.2) and
// REJECTS for a search that failed (R3.1) — design.md § Client-side failure
// contract. Each state below carries its own copy and NOT the other's.
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: the
// form's submit handler, request supersession and the client-side length cap
// (T9); the card's youtube.com link and its new tab (T10 — every card query
// below goes through a data-role, so wrapping a card in an anchor reds
// nothing); the credential scan of public/ (T11); the end-to-end round trip,
// non-Latin one included (T12); and R1.2's "Enter a search term", which
// belongs to the submit path T9 wires.
import { describe, it, expect, afterEach } from 'vitest';
import { SearchError, SEARCH_ERROR_CODES } from '../public/js/api.js';
import { createUi } from '../public/js/ui.js';
import {
  COPY, HOSTILE, NON_LATIN, ROOT, SHELL_HTML, TWELVE,
  cardsIn, installShell, messageOf, resultsOf, retryOf, shell, statusOf,
  submitOf, textOf,
} from './support/ui-fixtures.js';

/** A parsed shell and a ui bound to it — the pair every state test starts from. */
const mounted = () => {
  const doc = shell();
  return { doc, ui: createUi({ root: doc }) };
};

afterEach(() => {
  document.body.replaceChildren();
});

describe('T8 the layout shell, public/index.html', () => {
  it('offers a search form with a text input and an enabled submit control', () => {
    const doc = shell();
    const form = doc.querySelector('[data-role="search-form"]');
    const input = doc.querySelector('[data-role="search-input"]');
    const submit = submitOf(doc);

    expect(form?.tagName).toBe('FORM');
    // T9 reads the term from the input and submits the form; both must be the
    // form's own, or the submit event never carries what was typed.
    expect(form.contains(input)).toBe(true);
    expect(form.contains(submit)).toBe(true);
    expect(input.tagName).toBe('INPUT');
    // A text-entry field, not a checkbox or a file picker: a term is typed.
    expect(['text', 'search']).toContain(input.getAttribute('type'));
    expect(submit.tagName).toBe('BUTTON');
    expect(submit.getAttribute('type')).toBe('submit');
    // R1.3 disables it WHILE a request is in flight — so the page it is served
    // as must not start disabled, or no search is ever possible.
    expect(submit.disabled).toBe(false);
  });

  it('offers the two empty regions ui.js renders into, and announces one of them', () => {
    const doc = shell();

    expect(statusOf(doc)).not.toBeNull();
    expect(resultsOf(doc)).not.toBeNull();
    // Served EMPTY: no card, no indicator, no message and no copy hardcoded in
    // the markup — ui.js owns every visitor-facing word, so anything this suite
    // finds afterwards was rendered there and nowhere else.
    expect(textOf(statusOf(doc)).trim()).toBe('');
    expect(cardsIn(doc)).toHaveLength(0);
    for (const role of ['loading', 'message', 'retry', 'video-card']) {
      expect(doc.querySelector(`[data-role="${role}"]`)).toBeNull();
    }
    for (const copy of [COPY.FAILURE, COPY.STATS_UNAVAILABLE, 'No videos found']) {
      expect(SHELL_HTML).not.toContain(copy);
    }
    // The loading indicator and both messages land in the status region, and a
    // visitor who cannot see it must still be told (R1.3, R3.1, R3.2).
    expect(statusOf(doc).getAttribute('role')).toBe('status');
    expect(statusOf(doc).getAttribute('aria-live')).toBe('polite');
  });

  it('carries no inline script logic — every script is a module loaded by src', () => {
    const doc = shell();
    const scripts = [...doc.querySelectorAll('script')];

    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(script.getAttribute('type')).toBe('module');
      expect(script.getAttribute('src')).toBeTruthy();
      // An inline body is where a key, a token or a duplicated copy string
      // would end up (R4.1, and T11 scans this directory for the first).
      expect(script.textContent.trim()).toBe('');
    }
    expect(scripts.some((s) => s.getAttribute('src').endsWith('js/main.js'))).toBe(true);
    expect(SHELL_HTML).not.toMatch(/\son\w+=/i); // no inline event handler attributes
  });
});

describe('T8 createUi binds to a document', () => {
  it('defaults to the page it is running in', () => {
    installShell();

    const ui = createUi();
    ui.showLoading();

    expect(submitOf(document).disabled).toBe(true);
    expect(textOf(statusOf(document)).trim()).not.toBe('');
  });

  it('refuses a document without the region it would render into, naming what is missing', () => {
    const doc = shell();
    resultsOf(doc).remove();

    // Silently rendering nowhere is the blank screen R3 exists to prevent; a
    // shell missing a region is a defect in the shell, and it should say so.
    expect(() => createUi({ root: doc })).toThrow(/\[data-role="results"\]/);
  });
});

describe('T8 the loading state (R1.3)', () => {
  it('renders a loading indicator and disables the submit control', () => {
    const { doc, ui } = mounted();

    ui.showLoading();

    const indicator = statusOf(doc).querySelector('[data-role="loading"]');
    expect(indicator).not.toBeNull();
    expect(textOf(indicator).trim()).not.toBe('');
    expect(submitOf(doc).disabled).toBe(true);
  });

  it('clears what the previous search left on screen, so one view means one search', () => {
    const { doc, ui } = mounted();
    ui.showResults(TWELVE);

    ui.showLoading();

    expect(cardsIn(doc)).toHaveLength(0);
    expect(statusOf(doc).querySelector('[data-role="loading"]')).not.toBeNull();
  });

  it('re-enables the submit control for every state that is not in flight', () => {
    // R1.3 disables it WHILE a request is in flight. A search that has ended —
    // with results, with none, or with a failure — must leave the visitor able
    // to search again.
    for (const render of [
      (ui) => ui.showResults(TWELVE),
      (ui) => ui.showEmpty('chess'),
      (ui) => ui.showFailure(),
    ]) {
      const { doc, ui } = mounted();
      ui.showLoading();
      expect(submitOf(doc).disabled).toBe(true);

      render(ui);

      expect(submitOf(doc).disabled).toBe(false);
      expect(statusOf(doc).querySelector('[data-role="loading"]')).toBeNull();
    }
  });
});

describe('T8 zero results (R3.2)', () => {
  it("shows 'No videos found for <term>' with the submitted term", () => {
    const { doc, ui } = mounted();

    ui.showEmpty('zzzzqqqq');

    expect(textOf(messageOf(doc))).toBe("No videos found for 'zzzzqqqq'");
    expect(cardsIn(doc)).toHaveLength(0);
  });

  it('is a search that worked: no retry control and none of the failure copy', () => {
    const { doc, ui } = mounted();

    ui.showEmpty('zzzzqqqq');

    // R3.2 is a RESOLVED empty list; R3.1 is a REJECTION. Conflating them tells
    // a visitor their search broke when it simply matched nothing.
    expect(retryOf(doc)).toBeNull();
    expect(textOf(statusOf(doc))).not.toContain(COPY.FAILURE);
  });

  it('inserts the term as text, so a term that is markup renders as characters', () => {
    const { doc, ui } = mounted();

    ui.showEmpty(HOSTILE);

    expect(textOf(messageOf(doc))).toBe(COPY.emptyFor(HOSTILE));
    expect(messageOf(doc).childElementCount).toBe(0);
    expect(statusOf(doc).querySelector('img')).toBeNull();
    expect(statusOf(doc).querySelector('[onerror]')).toBeNull();
    expect(statusOf(doc).innerHTML).toContain('&lt;img');
  });

  it('renders a non-Latin term exactly as submitted', () => {
    const { doc, ui } = mounted();

    ui.showEmpty(NON_LATIN);

    const rendered = textOf(messageOf(doc));
    expect(rendered).toBe(`No videos found for '${NON_LATIN}'`);
    expect([...rendered]).toEqual([...`No videos found for '${NON_LATIN}'`]);
    expect(rendered).not.toContain('�'); // no replacement character
    expect(rendered).not.toContain('&#'); // and no numeric entity standing in
  });

  it('shortens nothing: the length cap is on the request, not on this message', () => {
    // T9 caps the term the REQUEST carries. What is rendered back is whatever
    // this function was handed, in full — a renderer that also truncated would
    // show a visitor something they never typed.
    const { doc, ui } = mounted();
    const long = 'ab'.repeat(60);

    ui.showEmpty(long);

    expect(textOf(messageOf(doc))).toBe(COPY.emptyFor(long));
    expect(textOf(messageOf(doc))).toContain(long);
  });
});

describe('T8 a failed search (R3.1)', () => {
  it("shows 'Couldn't load videos — try again' with a usable retry control", () => {
    const { doc, ui } = mounted();
    ui.showResults(TWELVE);

    ui.showFailure();

    expect(textOf(messageOf(doc))).toBe(COPY.FAILURE);
    const retry = retryOf(doc);
    expect(retry).not.toBeNull();
    expect(retry.tagName).toBe('BUTTON');
    expect(retry.getAttribute('type')).toBe('button'); // never a stray form submit
    expect(retry.disabled).toBe(false);
    expect(textOf(retry).trim()).not.toBe('');
    // A failure is not a result set, and it is not R3.2's empty message.
    expect(cardsIn(doc)).toHaveLength(0);
    expect(textOf(statusOf(doc))).not.toContain('No videos found');
  });

  it('renders identical copy for every failure code, and for no error at all', () => {
    // api.js's `code` is a DIAGNOSTIC for a developer at a console, never a
    // switch for visitor copy (design.md § Client-side failure contract):
    // branching on it would tell a visitor which failure occurred, the detail
    // R3.1's fixed wording exists to withhold.
    const { TIMEOUT, NETWORK, RESPONSE } = SEARCH_ERROR_CODES;
    const codes = [TIMEOUT, NETWORK, RESPONSE];
    expect(new Set(codes).size).toBe(3); // non-vacuity: three distinct causes

    const renderings = codes.map((code) => {
      const { doc, ui } = mounted();
      ui.showFailure(new SearchError(code));
      return statusOf(doc).innerHTML;
    });
    const { doc, ui } = mounted();
    ui.showFailure();
    renderings.push(statusOf(doc).innerHTML);

    expect(new Set(renderings).size).toBe(1);
    expect(renderings[0]).toContain(COPY.FAILURE);
    expect(renderings[0]).toContain('data-role="retry"');
    for (const code of codes) expect(renderings[0]).not.toContain(code);
  });

  it('never lets the error itself reach the DOM — no stack, no name, no diagnostic', () => {
    const { doc, ui } = mounted();
    const error = new SearchError(SEARCH_ERROR_CODES.RESPONSE);
    // Non-vacuity: the stack really does carry absolute repository paths and
    // line numbers, which is exactly why it is never rendered (the reason T6a
    // keeps one out of the 500 body).
    expect(error.stack).toContain(ROOT);
    expect(error.stack).toMatch(/\.js:\d+/);

    ui.showFailure(error);

    // THE WHOLE DOCUMENT, because the guarantee is the whole document: the
    // error is never inserted into the DOM, not merely never inserted into the
    // status region's children. A stack reaches a page just as easily as a
    // `title` on the region itself, as a node appended to the results grid, or
    // as anything hung on the body. `outerHTML` of the root element serializes
    // all three — every element, every ATTRIBUTE VALUE and every comment — so
    // what is asserted here is what the sentence above claims, rather than one
    // branch of it.
    const html = doc.documentElement.outerHTML;
    expect(html).toContain(COPY.FAILURE); // non-vacuity: the failure really did render
    expect(html).not.toContain(ROOT);
    expect(html).not.toContain('SearchError');
    expect(html).not.toContain(error.message);
    expect(html).not.toMatch(/\.js:/);
    for (const frame of error.stack.split('\n').map((line) => line.trim())) {
      if (frame !== '') expect(html).not.toContain(frame);
    }
    // No digit at all: not a status code, not a line number, not a count. This
    // one stays scoped to what the failure itself rendered — the shell around
    // it legitimately carries digits (a heading level, a charset, a scale).
    expect(statusOf(doc).innerHTML).not.toMatch(/\d/);
  });
});

describe('T8 one state at a time', () => {
  it('replaces the state on screen instead of layering states on top of it', () => {
    const { doc, ui } = mounted();

    ui.showFailure();
    ui.showResults(TWELVE);
    expect(retryOf(doc)).toBeNull();
    expect(textOf(statusOf(doc)).trim()).toBe('');
    expect(cardsIn(doc)).toHaveLength(12);

    ui.showEmpty('chess');
    expect(cardsIn(doc)).toHaveLength(0);
    expect(textOf(messageOf(doc))).toBe(COPY.emptyFor('chess'));

    ui.showFailure();
    expect(textOf(messageOf(doc))).toBe(COPY.FAILURE);
    expect(textOf(statusOf(doc))).not.toContain('No videos found');
  });
});
