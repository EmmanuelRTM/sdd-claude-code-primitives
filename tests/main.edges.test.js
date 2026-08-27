// @vitest-environment jsdom
//
// Task T9 (specs/001-youtube-dashboard/tasks.md) — public/js/main.js, second
// of three suites. This one owns the two behaviours requirements.md
// § Edge cases has always listed as prose, and nothing else:
//
//   "Very long search terms (over 100 chars → trim)"
//   "Rapid repeated submissions (in-flight request replaced, no duplicate
//    renders)"
//
// WHAT "TRIM" MEANS HERE. TRUNCATE to the 100-character limit, not strip
// surrounding whitespace: the trigger names a LENGTH, R1.2 already owns empty
// and whitespace-only input (tests/main.test.js), and
// contracts/backend-api.openapi.yaml makes an over-length `q` a rejected query
// (400, T4) rather than a trimmed one — so the only point at which a term can
// be shortened is in the browser, before the request is issued. tasks.md T9
// fixes this reading; tests/main.test.js pins the other half of it, that the
// spaces a visitor typed are still sent.
//
// HOW CHARACTERS ARE COUNTED. The contract's `maxLength: 100` counts
// CHARACTERS (Unicode code points); a JavaScript `String.length` slice counts
// UTF-16 code units. The two diverge for astral-plane characters — one such
// character is 1 character but 2 code units — so a naive slice both truncates
// a legal term and can cut a character in half, leaving a lone surrogate that
// the visitor never typed and that has no valid UTF-8 encoding. Both cases are
// below.
//
// PENDING AMENDMENT A1 IS NOT CITED. R5 and R6 (requirements.md) would give
// these two edge cases EARS IDs and observable outcomes, but they are NOT YET
// APPROVED. Every assertion below traces to the approved prose above and to
// the approved contract; nothing implements anything that exists only in A1 —
// in particular no visible truncation notice, no input-field rewrite, and no
// abort of a superseded request in transit (see the three assumptions in the
// task report).
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// DELIBERATELY NOT TESTED HERE, so nothing reds when later tasks land: the
// card's youtube.com link (T10), the credential scan of public/ (T11) and the
// end-to-end round trip (T12, which owns the non-Latin edge case at the one
// level where every hop is observable).
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { SEARCH_ERROR_CODES, SearchError } from '../public/js/api.js';
import { COPY, TWELVE, cardsIn, messageOf, shell, statusOf, submitOf, textOf, video }
  from './support/ui-fixtures.js';
import {
  EMOJI, MAX_TERM_CHARACTERS, asciiTerm, astralTerm, characters, clickRetry,
  deferredSearch, flush, hasLoneSurrogate, inputOf, loadMain, resolving,
  sentTerms, submitSearch, titlesIn,
} from './support/main-fixtures.js';

/** A result set that shares no title with TWELVE, so a stale render is visible. */
const SUPERSEDED = [video(90), video(91), video(92)];

let startApp;

beforeAll(async () => {
  // See tests/main.test.js: imported with a shell in the live page so the
  // module-scope start binds to a valid one instead of reporting a defective
  // page as a side effect of collecting this file.
  ({ startApp } = await loadMain());
});

afterEach(() => {
  document.body.replaceChildren();
});

const wired = (search) => {
  const doc = shell();
  startApp({ root: doc, fetchVideos: search });
  return { doc, search };
};

describe('T9 a term longer than 100 characters', () => {
  it('issues the request with the first 100 characters of what was typed', async () => {
    const typed = asciiTerm(120);
    const { doc, search } = wired(resolving(TWELVE));
    // Non-vacuity: the term really is over the ceiling before it is sent.
    expect(characters(typed)).toHaveLength(120);

    submitSearch(doc, typed);
    await flush();

    expect(search).toHaveBeenCalledTimes(1);
    const [sent] = sentTerms(search);
    // The assertion is on the term THE OUTGOING REQUEST CARRIES, not on the
    // input field: the proxy's maxLength is what rejects, and it only ever
    // sees this value.
    expect(characters(sent)).toHaveLength(MAX_TERM_CHARACTERS);
    expect(sent).toBe([...typed].slice(0, MAX_TERM_CHARACTERS).join(''));
    expect(sent).not.toBe(typed);
  });

  it('says nothing about it: the field keeps what the visitor typed and no notice appears', async () => {
    // ASSUMPTION, stated in the task report and awaiting human ratification:
    // truncation is SILENT. The approved prose fixes only that an over-long
    // term is shortened, and requirements.md § Out of scope already excludes a
    // visible notice, a counter and an input-field rewrite. Rewriting the
    // field would also destroy text the visitor may still want to edit.
    const typed = asciiTerm(120);
    const { doc, search } = wired(resolving(TWELVE));

    submitSearch(doc, typed);
    await flush();

    expect(inputOf(doc).value).toBe(typed);
    expect(sentTerms(search)[0]).not.toBe(typed); // non-vacuity: it WAS shortened
    // The results state owns the screen; nothing was added to explain the cut.
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(textOf(statusOf(doc)).trim()).toBe('');
  });

  it.each([1, 26, 99, MAX_TERM_CHARACTERS])(
    'sends a term of %i characters exactly as typed',
    async (length) => {
      const typed = asciiTerm(length);
      const { doc, search } = wired(resolving([]));

      submitSearch(doc, typed);
      await flush();

      expect(sentTerms(search)).toEqual([typed]);
    },
  );

  it('counts characters, not code units: 100 astral characters go through untouched', async () => {
    const typed = astralTerm(MAX_TERM_CHARACTERS);
    // Non-vacuity: this is the case where the two counts disagree. It is 100
    // characters and 200 code units, so a `String.length` test calls it
    // over-length and a `slice(0, 100)` cuts it in half.
    expect(characters(typed)).toHaveLength(MAX_TERM_CHARACTERS);
    expect(typed.length).toBe(2 * MAX_TERM_CHARACTERS);
    const { doc, search } = wired(resolving([]));

    submitSearch(doc, typed);
    await flush();

    const [sent] = sentTerms(search);
    expect(sent).toBe(typed);
    expect(hasLoneSurrogate(sent)).toBe(false);
  });

  it('never cuts a character in half: 120 astral characters become 100 whole ones', async () => {
    const typed = astralTerm(120);
    const { doc, search } = wired(resolving([]));

    submitSearch(doc, typed);
    await flush();

    const [sent] = sentTerms(search);
    expect(characters(sent)).toHaveLength(MAX_TERM_CHARACTERS);
    expect(sent).toBe([...typed].slice(0, MAX_TERM_CHARACTERS).join(''));
    // A term ending in half a surrogate pair carries a code point nobody typed
    // and cannot be encoded as valid UTF-8 on the way to the proxy.
    expect(hasLoneSurrogate(sent)).toBe(false);
  });

  it('handles the boundary a code-unit slice gets wrong: 99 plain + 1 astral character', async () => {
    const typed = `${asciiTerm(99)}${EMOJI}`;
    expect(characters(typed)).toHaveLength(MAX_TERM_CHARACTERS); // legal…
    expect(typed.length).toBe(101); // …but 101 code units
    const { doc, search } = wired(resolving([]));

    submitSearch(doc, typed);
    await flush();

    const [sent] = sentTerms(search);
    expect(sent).toBe(typed);
    expect(hasLoneSurrogate(sent)).toBe(false);
  });

  it('issues no request whose q is longer than 100 characters, whatever was typed', async () => {
    // The proxy answers 400 for an over-length q (T4), so a term that got
    // through would turn a long search into a failure the visitor cannot act
    // on. This is the general claim; the cases above are the interesting
    // instances of it.
    const typed = [
      asciiTerm(1), asciiTerm(99), asciiTerm(MAX_TERM_CHARACTERS), asciiTerm(101),
      asciiTerm(250), astralTerm(50), astralTerm(101), `${asciiTerm(99)}${EMOJI}`,
      `${asciiTerm(98)}${EMOJI}${EMOJI}`, `  ${asciiTerm(120)}  `,
    ];
    const { doc, search } = wired(resolving([]));

    for (const term of typed) {
      submitSearch(doc, term);
      await flush();
    }

    expect(search).toHaveBeenCalledTimes(typed.length); // non-vacuity: all asked
    for (const sent of sentTerms(search)) {
      expect(characters(sent).length).toBeLessThanOrEqual(MAX_TERM_CHARACTERS);
      expect(hasLoneSurrogate(sent)).toBe(false);
    }
  });

  it("re-runs the capped term when the retry control is used", async () => {
    // A retry that re-sent the original over-long term would be answered with
    // the 400 the cap exists to prevent — every time, forever.
    const typed = asciiTerm(120);
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, typed);
    await search.fail(0, new SearchError(SEARCH_ERROR_CODES.NETWORK));

    clickRetry(doc);
    await flush();

    expect(sentTerms(search)).toHaveLength(2);
    for (const sent of sentTerms(search)) {
      expect(characters(sent)).toHaveLength(MAX_TERM_CHARACTERS);
    }
    expect(sentTerms(search)[1]).toBe(sentTerms(search)[0]);
  });
});

describe('T9 rapid repeated submissions', () => {
  it('renders the latest response when the superseded one arrives FIRST', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);

    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();
    expect(search).toHaveBeenCalledTimes(2); // non-vacuity: two are in flight

    await search.settle(0, SUPERSEDED);
    // The superseded response is discarded WITHOUT being rendered — not
    // rendered and then replaced. Nothing of it ever reaches the screen.
    expect(cardsIn(doc)).toHaveLength(0);

    await search.settle(1, TWELVE);
    expect(titlesIn(doc)).toEqual(TWELVE.map((item) => item.title));
  });

  it('renders the latest response when the superseded one arrives LAST', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();

    await search.settle(1, TWELVE);
    expect(titlesIn(doc)).toEqual(TWELVE.map((item) => item.title));

    await search.settle(0, SUPERSEDED);

    // A late loser must not overwrite the winner: the visitor would be left
    // looking at the results of a search they had already replaced.
    expect(titlesIn(doc)).toEqual(TWELVE.map((item) => item.title));
  });

  it('leaves exactly one card per video of the latest response and no other card', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();

    await search.settle(0, SUPERSEDED);
    await search.settle(1, TWELVE);

    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
    expect(titlesIn(doc)).toEqual(TWELVE.map((item) => item.title));
    // No duplicate render: not one leftover card from the superseded set, and
    // not a second copy of the winning set appended to the first.
    for (const stale of SUPERSEDED) expect(titlesIn(doc)).not.toContain(stale.title);
    expect(new Set(titlesIn(doc)).size).toBe(TWELVE.length);
  });

  it('never lets a superseded FAILURE reach the screen while the newer search runs', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();

    await search.fail(0, new SearchError(SEARCH_ERROR_CODES.TIMEOUT));

    // The search the visitor is waiting for has not failed. Showing R3.1's
    // copy and its retry control here reports a failure of a search they
    // already replaced, and it does it in place of that search's own state.
    expect(textOf(statusOf(doc))).not.toContain(COPY.FAILURE);
    expect(statusOf(doc).querySelector('[data-role="loading"]')).not.toBeNull();

    await search.settle(1, TWELVE);
    expect(titlesIn(doc)).toEqual(TWELVE.map((item) => item.title));
  });

  it('never lets a superseded FAILURE replace results the newer search rendered', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();

    await search.settle(1, TWELVE);
    await search.fail(0, new SearchError(SEARCH_ERROR_CODES.TIMEOUT));

    // The visitor's latest search succeeded. Telling them it failed, because
    // an abandoned one did, is a lie about the search they are looking at —
    // and it throws away the results they are reading.
    expect(textOf(statusOf(doc))).not.toContain(COPY.FAILURE);
    expect(titlesIn(doc)).toEqual(TWELVE.map((item) => item.title));
  });

  it('never lets a superseded EMPTY result replace the newer search', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();

    await search.settle(1, TWELVE);
    await search.settle(0, []);

    expect(messageOf(doc)).toBeNull();
    expect(textOf(statusOf(doc))).not.toContain('No videos found');
    expect(cardsIn(doc)).toHaveLength(TWELVE.length);
  });

  it('does not end the loading state of the search that replaced it (R1.3)', async () => {
    const search = deferredSearch();
    const { doc } = wired(search);
    submitSearch(doc, 'first term');
    await flush();
    submitSearch(doc, 'second term');
    await flush();

    await search.settle(0, SUPERSEDED);

    // The second search is still in flight, so R1.3 still holds for it: the
    // indicator stays and the submit control stays disabled until the search
    // the visitor is waiting for ends.
    expect(statusOf(doc).querySelector('[data-role="loading"]')).not.toBeNull();
    expect(submitOf(doc).disabled).toBe(true);

    await search.settle(1, TWELVE);
    expect(submitOf(doc).disabled).toBe(false);
  });
});
