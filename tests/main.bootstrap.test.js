// @vitest-environment jsdom
//
// Task T9 (specs/001-youtube-dashboard/tasks.md) — public/js/main.js, third of
// three suites. This one owns HOW THE MODULE ATTACHES ITSELF TO A PAGE, which
// the other two take as given:
//
//   - the shipped shell loads it and is wired, with no test calling anything.
//     public/index.html carries no inline script (T8 asserts that, R4.1), so
//     if this module does not start itself, nothing ever starts it and the
//     search form is decoration.
//   - it starts AFTER the document is parsed. The regions it renders into do
//     not exist before then, and public/js/ui.js's createUi THROWS when one is
//     missing (T8) — a start that ran too early would take the whole module
//     down with it.
//   - a shell that really is missing a region is REPORTED, not thrown. An
//     uncaught error here leaves the visitor on a blank page with a dead form,
//     which is exactly the outcome R3 exists to prevent; a logged one leaves a
//     maintainer something to read.
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// NOTHING HERE TOUCHES THE NETWORK. The one test that exercises the real
// public/js/api.js stubs globalThis.fetch, exactly as T7's suites do.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createUi } from '../public/js/ui.js';
import {
  TWELVE, cardsIn, installShell, resultsOf, shell, statusOf, textOf,
} from './support/ui-fixtures.js';
import {
  flush, formOf, inputOf, loadMain, resolving, sentTerms, submitSearch,
} from './support/main-fixtures.js';

const TERM = 'chess openings';

/** Everything the logger was handed, as one searchable string. */
const logged = (spy) => spy.mock.calls.flat().map(String).join('\n');

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('T9 the page the browser really loads', () => {
  it('wires the shipped shell to the real api on load, with no test calling anything', async () => {
    // The whole default path at once: the default root (the page), the default
    // renderer (createUi on it) and the default search (public/js/api.js,
    // whose fetch is stubbed — T7 owns what it does with a response).
    installShell(document);
    const fetchImpl = vi.fn(async () => ({ status: 200, json: async () => ({ videos: TWELVE }) }));
    vi.stubGlobal('fetch', fetchImpl);

    await loadMain({ fresh: true, keepPage: true });

    submitSearch(document, TERM);
    await flush();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url] = fetchImpl.mock.calls[0];
    expect(new URL(String(url), 'https://app.test').searchParams.get('q')).toBe(TERM);
    expect(cardsIn(document)).toHaveLength(TWELVE.length);
  });
});

describe('T9 starting after the document is parsed', () => {
  it('waits for a document that is still being parsed, then wires it', async () => {
    const { bootstrap } = await loadMain();
    const doc = shell();
    // A document mid-parse. The shell happens to be complete here, but a real
    // one is not: the regions ui.js binds to may not exist yet, and binding to
    // a document in this state is what the wait exists to avoid.
    Object.defineProperty(doc, 'readyState', { value: 'loading', configurable: true });
    const search = resolving([]);

    bootstrap({ root: doc, fetchVideos: search });

    submitSearch(doc, TERM);
    await flush();
    expect(search).not.toHaveBeenCalled(); // nothing is wired yet

    doc.dispatchEvent(new Event('DOMContentLoaded'));
    submitSearch(doc, TERM);
    await flush();

    expect(sentTerms(search)).toEqual([TERM]);
  });

  it('wires the document once, however many times the parse is announced', async () => {
    const { bootstrap } = await loadMain();
    const doc = shell();
    Object.defineProperty(doc, 'readyState', { value: 'loading', configurable: true });
    const search = resolving([]);
    bootstrap({ root: doc, fetchVideos: search });

    doc.dispatchEvent(new Event('DOMContentLoaded'));
    doc.dispatchEvent(new Event('DOMContentLoaded'));
    submitSearch(doc, TERM);
    await flush();

    // Wiring twice binds the submit handler twice, and one submission then
    // issues two identical searches — the very duplication rapid resubmission
    // is guarded against, caused by the page rather than by the visitor.
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('starts at once on a document that is already parsed, and reports nothing', async () => {
    const { bootstrap } = await loadMain();
    const doc = shell();
    const search = resolving(TWELVE);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    bootstrap({ root: doc, fetchVideos: search });
    submitSearch(doc, TERM);
    await flush();

    expect(doc.readyState).toBe('complete'); // non-vacuity: the other branch
    expect(sentTerms(search)).toEqual([TERM]);
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('T9 a shell that is missing a region', () => {
  it('reports which region is missing instead of throwing', async () => {
    const { bootstrap } = await loadMain();
    const doc = shell();
    resultsOf(doc).remove();
    // Non-vacuity: this document really does break the renderer (T8 —
    // rendering into nowhere is the blank screen R3 exists to prevent, so
    // createUi refuses to be built at all).
    expect(() => createUi({ root: doc })).toThrow(/\[data-role="results"\]/);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => bootstrap({ root: doc, fetchVideos: resolving([]) })).not.toThrow();

    expect(error).toHaveBeenCalled();
    // Named, so a maintainer reads which region is absent rather than guessing.
    expect(logged(error)).toContain('[data-role="results"]');
  });

  it.each([
    ['the form', '[data-role="search-form"]', (doc) => formOf(doc).removeAttribute('data-role')],
    ['the input', '[data-role="search-input"]', (doc) => inputOf(doc).remove()],
  ])('names %s when the hook the wiring itself needs is gone', async (_name, selector, break_) => {
    const { bootstrap } = await loadMain();
    const doc = shell();
    break_(doc);
    // Non-vacuity: the RENDERER is intact — these two hooks are the wiring's
    // own, so nothing but this module can notice they are missing.
    expect(() => createUi({ root: doc })).not.toThrow();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => bootstrap({ root: doc, fetchVideos: resolving([]) })).not.toThrow();

    expect(logged(error)).toContain(selector);
  });

  it('reports it to the console and not to the visitor', async () => {
    const { bootstrap } = await loadMain();
    const doc = shell();
    resultsOf(doc).remove();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    bootstrap({ root: doc, fetchVideos: resolving([]) });

    // A developer-facing diagnostic carries a file path and a stack; ui.js is
    // the only layer that speaks English at a visitor, and it is precisely the
    // layer that could not be built here. Nothing is written to the page.
    expect(textOf(statusOf(doc)).trim()).toBe('');
    expect(logged(error).length).toBeGreaterThan(0);
  });
});
