// @vitest-environment jsdom
//
// Task T10 (specs/001-youtube-dashboard/tasks.md) — public/js/ui.js:
// THE CARD'S LINK. R2.2: "WHEN a card is activated, the system SHALL open the
// video on youtube.com in a new browser tab."
//
// WHY A FILE OF ITS OWN. tests/ui.results.test.js already declares this out of
// its scope in its own header ("DELIBERATELY NOT TESTED HERE ... the card's
// youtube.com link and its new tab (T10)"), and it is 287 lines: the suite
// below is 200-odd, so folding the two together lands within a few lines of
// constitution P6's 500-line cap with no room for the next case. The seam is
// the one T8 already cut and T9 followed — ui.results.test.js owns R2.1's five
// FIELDS and R2.3's label, this file owns R2.2's LINK — and the two share only
// tests/support/ui-fixtures.js, never a helper carrying an assertion.
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
//
// THE SECURITY HALF, and why it is half of a task about a hyperlink. `video.url`
// is PROVIDER-DERIVED (design.md § Data model), and constitution P5 makes
// external content data, never instructions. T8 proved a hostile provider
// string cannot become markup or an event handler, because every text field
// goes through textContent and the thumbnail through setAttribute — and a
// `javascript:` URL in an `img src` is INERT, which is why T8's probes came
// back clean. An href is neither: its VALUE is executable all by itself, so
// `<a href="javascript:alert(1)">` runs the provider's script in the visitor's
// page on the first click, with no injected element and no event handler
// anywhere in the DOM for T8's assertions to catch. Nothing in the suite as it
// stood caught it. That is what the second describe below exists for.
import { describe, it, expect } from 'vitest';
import { createUi } from '../public/js/ui.js';
import {
  TWELVE, attributeNamesIn, cardsIn, resultsOf, shell, slot, textOf, video,
} from './support/ui-fixtures.js';

/** A parsed shell and a ui bound to it — the pair every case here starts from. */
const mounted = () => {
  const doc = shell();
  return { doc, ui: createUi({ root: doc }) };
};

/** The one card produced by rendering exactly one video. */
const cardFor = (attributes) => {
  const { doc, ui } = mounted();
  ui.showResults([video(1, attributes)]);
  const [card] = cardsIn(doc);
  return { doc, card };
};

/**
 * The link, by its role. Named here as a LITERAL rather than imported from
 * public/js/ui.js, for the reason tests/support/ui-fixtures.js states: a
 * selector the implementation hands us cannot fail when the implementation
 * moves.
 */
const linkIn = (card) => card.querySelector('[data-role="card-link"]');

/** Every attribute of a subtree as name/value pairs, read off the live DOM. */
const attributesIn = (node) =>
  [node, ...node.querySelectorAll('*')].flatMap((el) => [...el.attributes]);

/** R2.1's five slots — a rejected URL must not cost the visitor any of them. */
const FIELDS = Object.freeze(['thumbnail', 'title', 'channel', 'published', 'views']);

/**
 * URLs a card must never turn into an href, each paired with what it attacks.
 * The provider supplies this field, so every one of them is a value the
 * dashboard can be handed — the first five are code execution, the next five
 * are a link that says youtube.com and goes somewhere else, and the last three
 * are values an unguarded `setAttribute('href', ...)` resolves against the
 * PAGE, sending the visitor to a URL nobody wrote.
 */
const REJECTED = Object.freeze([
  ['a javascript: URL, which an href executes though an img src ignores it', 'javascript:alert(1)'],
  ['that scheme obfuscated by leading whitespace and mixed case', '  JaVaScRiPt:alert(1)'],
  ['that scheme split by a tab, which a URL parser silently strips', 'java\tscript:alert(1)'],
  ['a data: URL carrying an entire HTML document', 'data:text/html,<script>alert(1)</script>'],
  ['vbscript:, the other executable scheme a browser has shipped', 'vbscript:msgbox(1)'],
  ['a non-TLS watch URL, right host and all', 'http://www.youtube.com/watch?v=vid-1'],
  ['a watch URL on another host entirely', 'https://evil.test/watch?v=vid-1'],
  ['a host that merely STARTS with the right one', 'https://www.youtube.com.evil.test/watch?v=vid-1'],
  // Its mirror image, and the one a suffix test lets through: `endsWith`
  // instead of an exact match makes this host youtube.com.
  ['a host that merely ENDS with the right one', 'https://evil-youtube.com/watch?v=vid-1'],
  ['credentials that make another host READ like youtube.com', 'https://www.youtube.com@evil.test/watch?v=vid-1'],
  // Caught by the CREDENTIALS clause and by nothing else: the host really is
  // youtube.com, and what the visitor's address bar leads with is not.
  ['credentials carried on the right host', 'https://viewer:pw@www.youtube.com/watch?v=vid-1'],
  ['the right host on a port the site does not answer on', 'https://www.youtube.com:8443/watch?v=vid-1'],
  // Caught by the PATH clause and by nothing else — and not a hypothetical:
  // this is youtube.com's own endpoint for sending a visitor off youtube.com.
  ['youtube.com\'s own offsite redirect endpoint', 'https://www.youtube.com/redirect?v=vid-1&q=https%3A%2F%2Fevil.test'],
  // Caught by the `v` clause and by nothing else: the site, not the video.
  ['the watch path with no video to watch', 'https://www.youtube.com/watch'],
  ['the watch path with an empty v', 'https://www.youtube.com/watch?v='],
  ['a protocol-relative URL, which an href resolves to that other host', '//evil.test/watch?v=vid-1'],
  ['a page-relative URL, which is a video nowhere', '/watch?v=vid-1'],
  ['the empty string', ''],
]);

/** Provider values that are not strings at all — the field is only nominally one. */
const NOT_STRINGS = Object.freeze([
  ['null', null],
  ['undefined', undefined],
  ['a number', 42],
  ['an object whose toString is the attack', { toString: () => 'javascript:alert(1)' }],
  // Not redundant with the row above: a URL parser COERCES its argument, so
  // this one survives every later clause of the guard and is refused on the
  // type alone. The data model declares `url` a string; an object that merely
  // renders as one is not the provider field, it is something that reached the
  // renderer by another route.
  ['an object whose toString is a valid-looking watch URL', { toString: () => 'https://www.youtube.com/watch?v=vid-1' }],
]);

describe('T10 the card links to the video on youtube.com (R2.2)', () => {
  it('wraps the card in an anchor to youtube.com/watch?v=<id>, opened in a new tab', () => {
    const { card } = cardFor({ id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });

    const link = linkIn(card);
    expect(link).not.toBeNull();
    expect(link.tagName).toBe('A');
    // The literal attribute, not the resolved property: a property would report
    // a page-relative value as absolute and hide exactly the bug this pins.
    expect(link.getAttribute('href')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    const href = new URL(link.getAttribute('href'));
    expect(href.protocol).toBe('https:');
    expect(href.host).toBe('www.youtube.com');
    expect(href.pathname).toBe('/watch');
    expect(href.searchParams.get('v')).toBe('dQw4w9WgXcQ');
    // "in a new browser tab" — R2.2's second clause, and the whole reason rel
    // is asserted beside it two cases below.
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('carries rel="noopener noreferrer" on that new tab', () => {
    // A target="_blank" link WITHOUT rel hands the opened page a live
    // window.opener reference to ours, which lets it navigate this tab
    // somewhere else while the visitor is watching the video; noreferrer
    // additionally withholds the Referer header. Both tokens, one assertion
    // each, because dropping either one is a separate regression.
    const { card } = cardFor({});

    const rel = (linkIn(card).getAttribute('rel') ?? '').trim().split(/\s+/);
    expect(rel).toContain('noopener');
    expect(rel).toContain('noreferrer');
  });

  it('links every card to its OWN video, not one URL twelve times', () => {
    const { doc, ui } = mounted();

    ui.showResults(TWELVE);

    const hrefs = cardsIn(doc).map((card) => linkIn(card)?.getAttribute('href'));
    expect(hrefs).toEqual(TWELVE.map((v) => v.url));
    expect(new Set(hrefs).size).toBe(12); // non-vacuity: twelve DISTINCT targets
  });

  it('keeps R2.1 five fields inside the link, so activating the card opens the video', () => {
    // R2.2 says "when a CARD is activated", not "when its title is clicked":
    // every slot the card shows sits inside the anchor, so a click anywhere on
    // it opens the video. This is also the assertion that keeps T8's queries
    // honest — each slot is still reachable by its data-role, now one level
    // deeper.
    const { card } = cardFor({});

    const link = linkIn(card);
    for (const role of FIELDS) {
      expect(slot(card, role)).not.toBeNull();
      expect(link.contains(slot(card, role))).toBe(true);
    }
  });

  it('is keyboard-activatable and has an accessible name', () => {
    // Achieved by construction, not by an ARIA patch: an <a> that HAS an href
    // is a link in the tab order and is activated by Enter, and its accessible
    // name is computed from its contents — which include R2.1's title. So the
    // assertions are (a) anchor-with-href, (b) nothing put it back out of the
    // tab order, (c) nothing hid or overrode the name.
    const { card } = cardFor({ title: 'Lo-fi beats to spec by' });

    const link = linkIn(card);
    expect(link.tagName).toBe('A');
    expect(link.hasAttribute('href')).toBe(true);
    expect(link.getAttribute('href')).not.toBe('');
    // Not removed from the tab order, not hidden from assistive technology,
    // not relabelled as something that is not a link.
    expect(link.hasAttribute('tabindex')).toBe(false);
    expect(link.getAttribute('aria-hidden')).toBeNull();
    expect(link.hasAttribute('role')).toBe(false);
    // The name comes from the contents, and the title is one of them.
    expect(link.contains(slot(card, 'title'))).toBe(true);
    expect(textOf(link)).toContain('Lo-fi beats to spec by');
    expect(textOf(link).trim()).not.toBe('');
  });

  it('assigns the URL it VALIDATED, so the href cannot differ from what was checked', () => {
    // A scheme and host survive a URL parse case-folded. Assigning the parsed
    // form rather than the provider's raw string means the attribute a browser
    // will resolve is byte-for-byte the value the guard approved, with no
    // second parse in between to disagree with the first.
    const { card } = cardFor({ url: 'HTTPS://WWW.YOUTUBE.COM/watch?v=vid-1' });

    expect(linkIn(card).getAttribute('href')).toBe('https://www.youtube.com/watch?v=vid-1');
  });

  it('accepts the other youtube.com hosts the requirement names', () => {
    // Non-vacuity for the guard as a whole: it is an allowlist of youtube.com
    // hosts, not a single hardcoded string, and a guard that rejected these
    // would be indistinguishable from one that rejects everything.
    for (const host of ['www.youtube.com', 'youtube.com', 'm.youtube.com']) {
      const url = `https://${host}/watch?v=vid-1`;
      const { card } = cardFor({ url });
      expect(linkIn(card)?.getAttribute('href')).toBe(url);
    }
  });
});

describe('T10 a URL that is not an https youtube.com watch URL never becomes an href', () => {
  // POLICY, stated once here and once at the point of definition in
  // public/js/ui.js: a card links only when `video.url` parses as an ABSOLUTE
  // URL that is https:, on one of the three youtube.com hosts (no port, no
  // embedded credentials), with the path /watch and a non-empty `v`. Anything
  // else renders the card with NO anchor at all — every field still on screen,
  // nothing to click. T3's normalizer builds this URL itself, so a value that
  // fails the test is already anomalous and there is nothing safe to link to.
  for (const [what, url] of [...REJECTED, ...NOT_STRINGS]) {
    it(`renders no link for ${what}`, () => {
      const { doc, card } = cardFor({ url });

      // No anchor at all — not one with a neutralised href, not an empty one.
      expect(card.querySelector('a')).toBeNull();
      expect(linkIn(card)).toBeNull();
      // And nothing anywhere in the grid that a browser would navigate.
      const names = attributeNamesIn(resultsOf(doc));
      expect(names).toContain('src'); // non-vacuity: the walk reaches attributes
      expect(names).not.toContain('href');
      expect(names).not.toContain('target');
      // No attribute VALUE carries an executable scheme, whatever it is called.
      for (const attribute of attributesIn(resultsOf(doc))) {
        expect(attribute.value).not.toMatch(/^\s*(javascript|data|vbscript)\s*:/i);
      }
      // The rejected value is not smuggled in anywhere else either — not as an
      // attribute under another name, not as text.
      if (typeof url === 'string' && url.trim() !== '') {
        expect(resultsOf(doc).innerHTML).not.toContain(url.trim());
      }
      expect(textOf(card)).not.toContain('alert(1)');

      // The card is still a card: rejecting the URL costs the visitor no field
      // (R1.1 displays results AS CARDS, R2.1 fixes what one shows).
      for (const role of FIELDS) expect(slot(card, role)).not.toBeNull();
      expect(textOf(slot(card, 'title'))).toBe('Video 1');
      expect(textOf(slot(card, 'views'))).toBe('1,234 views');
    });
  }

  it('rejects the dangerous URLs without rejecting the safe one', () => {
    // The guard cannot pass by refusing everything: rendered side by side, the
    // hostile URL yields no anchor and the normal watch URL yields a working
    // link, in ONE grid, from ONE call.
    const { doc, ui } = mounted();

    ui.showResults([
      video(1, { url: 'javascript:alert(1)' }),
      video(2, { url: 'https://www.youtube.com/watch?v=vid-2' }),
    ]);

    const [hostile, safe] = cardsIn(doc);
    expect(linkIn(hostile)).toBeNull();
    expect(linkIn(safe).getAttribute('href')).toBe('https://www.youtube.com/watch?v=vid-2');
    expect(resultsOf(doc).querySelectorAll('a')).toHaveLength(1);
  });
});
