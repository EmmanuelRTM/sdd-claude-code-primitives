// @vitest-environment jsdom
//
// Task T8 (specs/001-youtube-dashboard/tasks.md) — public/js/ui.js rendering
// THE STATE OF A SEARCH THAT FOUND SOMETHING: showResults, and the one label
// that stands in for a field it was not given.
//
// R2.1 per result: thumbnail, title, channel name, publish date, view count.
// R2.3 the label "stats unavailable" in place of an unknown view count — the
//      LABEL half; the data half (viewCount: null) is T3's, and design.md
//      § Test strategy requires both, since neither verifies the other.
//
// THE SEAM. This file was split out of tests/ui.states.test.js under
// constitution P6 (files under 500 lines) along the line the states themselves
// already draw: a search either produced CARDS or produced a MESSAGE. Here is
// the card — one video in, five slots out, whatever the data model carries.
// tests/ui.states.test.js keeps the shell, createUi's binding, and the three
// states that write to the STATUS region (R1.3 loading, R3.2 zero results,
// R3.1 failure) plus the transitions between all four. The seam holds because
// no requirement crosses it: R2.1 and R2.3 are wholly here, R1.3, R3.1 and
// R3.2 are wholly there, and the two files share only the fixtures in
// tests/support/ui-fixtures.js — never a helper that carries an assertion.
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// STILL NOT TESTED HERE, now that T10 has landed: the card's youtube.com link,
// its new tab and the check on `video.url`'s scheme all live in
// tests/ui.card-link.test.js — the seam this file's header draws, fields here
// and the link there. The prediction above held and was measured: wrapping a
// card's contents in an anchor reds not one assertion in this file, because
// every card query below goes through a data-role. Also not here, so nothing
// reds when they land: the credential scan of public/ (T11) and the end-to-end
// round trip (T12).
import { describe, it, expect } from 'vitest';
import { createUi } from '../public/js/ui.js';
import {
  COPY, HOSTILE, HOSTILE_URL, TWELVE,
  attributeNamesIn, cardsIn, resultsOf, shell, slot, statusOf, textOf, video,
} from './support/ui-fixtures.js';

/** A parsed shell and a ui bound to it — the pair every state test starts from. */
const mounted = () => {
  const doc = shell();
  return { doc, ui: createUi({ root: doc }) };
};

/**
 * The runner's own zone, resolved ONCE at import time, before any test can pin
 * a different one. `process.env.TZ` may be unset — Node then derives the zone
 * from the host — so naming the resolved value here lets the restore below be
 * an assignment in either case, never a delete, which is not guaranteed to
 * re-derive anything.
 */
const AMBIENT_TZ = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Runs `body` with the process pinned to `zone`: Node re-reads `process.env.TZ`
 * on assignment, so a `new Date(...)` inside reads its local parts in that
 * zone. The ambient zone is put back even when the body throws, so no other
 * test — in this file or after it — inherits the pin.
 */
const inTimeZone = (zone, body) => {
  process.env.TZ = zone;
  try {
    body();
  } finally {
    process.env.TZ = AMBIENT_TZ;
  }
};

describe('T8 the results grid (R2.1)', () => {
  it('renders one card per video, in the order the proxy sent them', () => {
    const { doc, ui } = mounted();

    ui.showResults(TWELVE);

    const cards = cardsIn(doc);
    expect(cards).toHaveLength(12);
    expect(cards.map((card) => textOf(slot(card, 'title')))).toEqual(TWELVE.map((v) => v.title));
    expect(cards.map((c) => textOf(slot(c, 'channel')))).toEqual(TWELVE.map((v) => v.channelTitle));
    // A grid is not a message: nothing in the status region claims anything.
    expect(textOf(statusOf(doc)).trim()).toBe('');
  });

  it('shows thumbnail, title, channel name, publish date and view count on each card', () => {
    const { doc, ui } = mounted();
    const only = video(1, {
      title: 'Lo-fi beats to spec by',
      channelTitle: 'Chill Channel',
      thumbnailUrl: 'https://i.example.test/lofi.jpg',
      viewCount: 1234567,
    });

    ui.showResults([only]);

    const [card] = cardsIn(doc);
    const image = slot(card, 'thumbnail').querySelector('img');
    expect(image.getAttribute('src')).toBe(only.thumbnailUrl);
    expect(image.getAttribute('alt')).toBe(''); // decorative: the title is beside it
    expect(textOf(slot(card, 'title'))).toBe('Lo-fi beats to spec by');
    expect(textOf(slot(card, 'channel'))).toBe('Chill Channel');
    expect(textOf(slot(card, 'published'))).toBe('Mar 7, 2026');
    expect(textOf(slot(card, 'views'))).toBe('1,234,567 views');
    // All five, and not one of them an empty box.
    for (const role of ['title', 'channel', 'published', 'views']) {
      expect(textOf(slot(card, role)).trim()).not.toBe('');
    }
  });

  it('reads the publish date in UTC, so a card shows one date everywhere', () => {
    // Two timestamps that straddle a New Year midnight from opposite sides,
    // each read under a zone on the far side of it: read locally, the calendar
    // DAY, MONTH and YEAR all come out different, so substituting any one of
    // getUTCDate, getUTCMonth or getUTCFullYear for its local twin changes the
    // card — in both directions of offset.
    //
    // THE ZONE IS PINNED, not inherited from the runner. On a UTC box local IS
    // UTC, the two readings are indistinguishable, and an ambient-zone version
    // of this test asserts nothing whatsoever — which is the entire content of
    // the requirement it claims to cover. Both zones below are fixed-offset
    // (no DST), one east of UTC and one west.
    for (const { zone, publishedAt, expected } of [
      { zone: 'Asia/Tokyo', publishedAt: '2019-12-31T23:30:00Z', expected: 'Dec 31, 2019' },
      { zone: 'Pacific/Honolulu', publishedAt: '2020-01-01T00:30:00Z', expected: 'Jan 1, 2020' },
    ]) {
      inTimeZone(zone, () => {
        // Non-vacuity, and the pin's own smoke test: this timestamp really
        // does read as a different day AND month AND year locally than in UTC.
        // Without this, a runtime that ignored the pin would quietly turn the
        // case below back into the tautology it exists to replace.
        const local = new Date(publishedAt);
        expect(local.getDate()).not.toBe(local.getUTCDate());
        expect(local.getMonth()).not.toBe(local.getUTCMonth());
        expect(local.getFullYear()).not.toBe(local.getUTCFullYear());

        const { doc, ui } = mounted();
        ui.showResults([video(1, { publishedAt })]);

        const [card] = cardsIn(doc);
        expect(textOf(slot(card, 'published'))).toBe(expected);
        // The machine-readable value stays the timestamp the provider sent.
        expect(slot(card, 'published').getAttribute('datetime')).toBe(publishedAt);
      });
    }
  });

  it('replaces the previous grid instead of appending to it', () => {
    const { doc, ui } = mounted();
    ui.showResults(TWELVE);

    ui.showResults([video(99)]);

    const cards = cardsIn(doc);
    expect(cards).toHaveLength(1);
    expect(textOf(slot(cards[0], 'title'))).toBe('Video 99');
  });

  it('renders a video with no thumbnail and no publish date without inventing either', () => {
    // design.md ADR-5: '' is the provider-offered-nothing-usable value for both
    // fields, and no URL is ever derived. ADR-7 keeps viewCount honest the same
    // way. The card must still be a card (R1.1 displays results as cards).
    const { doc, ui } = mounted();

    ui.showResults([video(1, { thumbnailUrl: '', publishedAt: '' })]);

    const [card] = cardsIn(doc);
    expect(slot(card, 'thumbnail')).not.toBeNull();
    expect(slot(card, 'thumbnail').querySelector('img')).toBeNull();
    // No <img src=""> either: a browser resolves that against the page itself.
    expect(card.querySelector('[src=""]')).toBeNull();
    expect(textOf(slot(card, 'published'))).toBe('');
    expect(slot(card, 'published').hasAttribute('datetime')).toBe(false);
    expect(textOf(card)).not.toMatch(/undefined|null|NaN|Invalid Date/);
    expect(textOf(slot(card, 'title'))).toBe('Video 1');
    expect(textOf(slot(card, 'channel'))).toBe('Channel 1');
  });

  it('treats a publish date it cannot read as unknown, never as "Invalid Date"', () => {
    const { doc, ui } = mounted();

    ui.showResults([video(1, { publishedAt: 'not-a-timestamp' })]);

    const [card] = cardsIn(doc);
    expect(textOf(slot(card, 'published'))).toBe('');
    expect(textOf(card)).not.toContain('Invalid Date');
    expect(textOf(card)).not.toContain('not-a-timestamp');
  });

  it('renders provider text as text, so a title that is markup stays characters', () => {
    // The provider's response is data, never instructions (constitution P5) —
    // the same rule the empty state applies to the visitor's own term.
    const { doc, ui } = mounted();

    ui.showResults([video(1, { title: HOSTILE, channelTitle: HOSTILE })]);

    const [card] = cardsIn(doc);
    expect(textOf(slot(card, 'title'))).toBe(HOSTILE);
    expect(textOf(slot(card, 'channel'))).toBe(HOSTILE);
    expect(slot(card, 'title').childElementCount).toBe(0);
    expect(card.querySelector('[onerror]')).toBeNull();
    expect(card.querySelector('[src="x"]')).toBeNull();
    expect(resultsOf(doc).innerHTML).toContain('&lt;img');
  });

  it('renders a provider thumbnail URL as an attribute VALUE, never as more markup', () => {
    // The sibling case above covers the fields that become TEXT. This one
    // covers the field that becomes an ATTRIBUTE — the path textContent does
    // not defend, and the only one left where a provider string can still turn
    // into an event handler. Built with setAttribute the URL stays a single
    // value however many quotes it contains; assembled into a markup template
    // it does not, and the visitor's browser runs what the provider wrote.
    const { doc, ui } = mounted();

    ui.showResults([video(1, { thumbnailUrl: HOSTILE_URL })]);

    const [card] = cardsIn(doc);
    const image = slot(card, 'thumbnail').querySelector('img');
    // The whole string is the URL, quotes and all: nothing was parsed out of it.
    expect(image.getAttribute('src')).toBe(HOSTILE_URL);
    // EXACTLY the two attributes this slot is specified to carry (R2.1's
    // thumbnail, decorative alt). An <img> that grew a third one grew it out
    // of the provider's string, whatever the third one happens to be called.
    expect([...image.attributes].map((a) => a.name).sort()).toEqual(['alt', 'src']);
    // And no event handler anywhere in the grid — not on the image, not on a
    // node the URL might have spawned beside it.
    const names = attributeNamesIn(resultsOf(doc));
    expect(names).toContain('src'); // non-vacuity: the walk really reaches attributes
    expect(names.filter((name) => /^on/i.test(name))).toEqual([]);
  });

  it('renders nothing rather than throwing when handed no list at all', () => {
    const { doc, ui } = mounted();

    expect(() => ui.showResults([])).not.toThrow();
    expect(() => ui.showResults(undefined)).not.toThrow();

    expect(cardsIn(doc)).toHaveLength(0);
    // An empty resolution is NOT the empty state: R3.2's copy needs the term
    // and belongs to showEmpty. This renderer never guesses it.
    expect(textOf(statusOf(doc)).trim()).toBe('');
  });
});

describe('T8 the view-count label (R2.3)', () => {
  it("renders 'stats unavailable' in place of the view count", () => {
    const { doc, ui } = mounted();

    ui.showResults([video(1, { viewCount: null }), video(2, { viewCount: 4321 })]);

    const [missing, known] = cardsIn(doc);
    const missingSlot = textOf(slot(missing, 'views'));
    expect(missingSlot).toContain(COPY.STATS_UNAVAILABLE);
    expect(missingSlot).not.toMatch(/\d/); // no count, and no 0 standing in for one
    const knownSlot = textOf(slot(known, 'views'));
    expect(knownSlot).toBe('4,321 views');
    expect(knownSlot).not.toContain(COPY.STATS_UNAVAILABLE);
  });

  it('keeps the label in the UI layer only — the card, not the whole page', () => {
    const { doc, ui } = mounted();

    ui.showResults([video(1, { viewCount: null })]);

    // The service emits viewCount: null and no copy (design.md § Data model);
    // the label appears exactly where the count would have been.
    expect(textOf(statusOf(doc))).not.toContain(COPY.STATS_UNAVAILABLE);
    expect(resultsOf(doc).textContent.split(COPY.STATS_UNAVAILABLE)).toHaveLength(2);
  });

  it('counts what the provider sent: zero is a count, and one is singular', () => {
    // ADR-7: null is never replaced by 0 — and 0 is never replaced by the
    // label either, or a card would claim the statistics were missing when the
    // provider sent an exact zero.
    const { doc, ui } = mounted();

    ui.showResults([
      video(1, { viewCount: 0 }),
      video(2, { viewCount: 1 }),
      video(3, { viewCount: 9876543210 }),
      video(4, { viewCount: undefined }),
    ]);

    const views = cardsIn(doc).map((card) => textOf(slot(card, 'views')));
    expect(views).toEqual(['0 views', '1 view', '9,876,543,210 views', COPY.STATS_UNAVAILABLE]);
  });
});
