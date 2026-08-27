// @vitest-environment jsdom
//
// Task T12 (specs/001-youtube-dashboard/tasks.md) — THE EXECUTABLE GHERKIN
// PASS. specs/001-youtube-dashboard/tests/dashboard.feature is not read here,
// it is RUN: every scenario in that file is parsed, matched to a step
// definition below and executed against the assembled TubeBoard, and every
// visitor-facing string a scenario names is taken FROM THE FEATURE FILE rather
// than transcribed into this suite — so weakening a scenario's copy weakens
// nothing, it simply asserts the new copy against an implementation that still
// says the old one, and reds.
//
// HOW DEEP IT GOES, stated rather than implied. Everything between the submit
// event and the video provider is the SHIPPED artifact: public/index.html (read
// from disk and asserted, below, to be byte-for-byte what this server answers
// for GET /), public/js/main.js (imported so that its own module-scope start
// binds the form — no test calls startApp), public/js/ui.js, public/js/api.js,
// a REAL HTTP request over a real socket, server/index.js's createApp, the real
// server/routes/videos.js chain and the real server/services/youtube.js with
// its two provider calls and its normalization. TWO things are not real, both
// at the outermost boundary, and tests/support/dashboard-stack.js enumerates
// them: the provider fetch, which answers the YouTube Data API out of the same
// recorded fixture T3's normalization suite reads; and the page origin, which
// jsdom does not supply and which api.js needs to resolve a relative URL. The
// harness also uses three production-supported injection points that mask no
// behaviour: a synthetic key via process.env, a recording logger, and a
// pass-through recorder around searchVideos. There is no live network on either
// side of the proxy, and this suite asserts that both seams refuse a foreign
// origin rather than merely assuming it.
//
// THE CARRIED CONSTRAINT FROM T9's REVIEW (finding F7) IS EXERCISED, NOT
// AVOIDED. public/js/main.js self-starts at module scope and delegates the
// retry control's clicks on the LIVE document to the REAL public/js/api.js.
// Every other suite in this repository drives a detached shell for exactly that
// reason. Here the shell IS the live page and the retry control IS clicked —
// which is the only way to find out whether R3.1's control does anything — so
// the hazard is closed at the source: the stack installs the browser seam
// BEFORE main.js is ever imported, so from that module's first instruction the
// only network reachable from the page is this process's own server, and the
// retry step below asserts that the click produced exactly one more request TO
// THAT SERVER and one more call to the stubbed provider. A retry that escaped
// would be a throw from the seam, not silence.
//
// The line-1 docblock selects the jsdom environment (T1 proved the mechanism,
// tests/scaffold.dom.test.js). It is the ONLY occurrence of that literal in
// this file on purpose: Vitest scans the whole source for it, so repeating it
// in a test name or a comment would keep this suite green with the docblock
// gone.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchStep, parseFeature, stepLabel, unusedDefinitions } from './support/gherkin.js';
import { PROVIDER_ORIGIN, expectedCards, startStack } from './support/dashboard-stack.js';
import {
  ROOT, SHELL_HTML, cardsIn, messageOf, resultsOf, retryOf, slot, statusOf, submitOf, textOf,
} from './support/ui-fixtures.js';

/** The spec under execution. Read as text; parsed by the reader in support/. */
const FEATURE_PATH = join(ROOT, 'specs', '001-youtube-dashboard', 'tests', 'dashboard.feature');
const feature = parseFeature(readFileSync(FEATURE_PATH, 'utf8'), 'dashboard.feature');

/**
 * What that file must contain, transcribed from it — name, trailing requirement
 * reference and STEP COUNT of every scenario, in order. A suite that generates
 * its tests from a file is only as honest as its refusal to generate none:
 * deleting a scenario, renaming one, dropping its requirement IDs or quietly
 * removing one of its steps would otherwise shrink this run in silence and
 * still report green.
 */
const DECLARED_SCENARIOS = [
  ['Successful search shows cards', 'R1.1, R2.1', 4],
  ['Empty search term is rejected', 'R1.2', 3],
  ['Upstream failure stays friendly', 'R3.1', 4],
  ['No results', 'R3.2', 3],
  [
    'a non-Latin search term survives the round trip',
    'R1.1, R3.2 — edge case "non-Latin scripts"',
    5,
  ],
];

/**
 * The contract's ceiling on `q` (contracts/backend-api.openapi.yaml,
 * `maxLength: 100`), transcribed here rather than imported from the route: an
 * expectation taken from the implementation agrees with it by construction.
 * An OpenAPI maxLength counts CHARACTERS — Unicode code points — which is the
 * whole point of the non-Latin scenario's acceptance step below.
 */
const MAX_TERM_CHARACTERS = 100;

/** UTF-8 bytes, the unit `maxLength` is NOT counted in. */
const byteLength = (term) => new TextEncoder().encode(term).length;

/**
 * The status the PROVIDER fails with in the upstream-failure scenario —
 * deliberately NOT 502. The scenario says "the proxy responds with status 502",
 * and that 502 is asserted on the response the browser actually received, so
 * with the stub answering anything else the number can only have been produced
 * by the real service and the real route (R3.1). Were the stub to answer 502
 * itself, a route that merely forwarded the upstream status would pass.
 */
const UPSTREAM_FAILURE_STATUS = 503;

/** The shell hooks this suite drives; ui-fixtures.js owns the ones it reads. */
const SEARCH_INPUT = '[data-role="search-input"]';
const LOADING = '[data-role="loading"]';

/**
 * R2.1's view count as a card renders it: grouped in threes, then the noun.
 * Transcribed from the rendering requirement rather than imported from
 * public/js/ui.js — an expectation taken from the implementation agrees with it
 * by construction. Only the plural is written: every count in the fixture is
 * far above one, and a singular branch no scenario reaches would be untested.
 */
const viewsLabel = (count) => `${String(count).replace(/\B(?=(\d{3})+$)/g, ',')} views`;

/** The assembled stack, started once: booting it per scenario would rebind main.js. */
let stack;

/**
 * What the CURRENT scenario's Given arranged, and what its When then verifies
 * really happened. Kinds: `videos` (the provider finds `count` for `term`) and
 * `failure` (the provider fails, and the proxy must answer `proxyStatus`).
 * Null until a Given sets it — a When that finds it null fails rather than
 * searching against whatever the previous scenario left behind.
 */
let arrangement = null;

/**
 * The copy the message step last read off the page. The retry step compares the
 * page AFTER a retry to this, so the "still the same failure" assertion is made
 * against what was really rendered rather than against a literal repeated here.
 */
let lastMessage = null;

/** The live page's search field — where a visitor's term is typed. */
const input = () => document.querySelector(SEARCH_INPUT);

/** Two macrotasks: long enough for a request this suite says is never issued. */
const settle = async () => {
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
};

/**
 * A visitor typing `term` and pressing the button — the whole entry point, and
 * the only way any scenario here starts a search: no test calls startApp,
 * fetchVideos or any ui.js state directly.
 */
const typeAndSubmit = (term) => {
  input().value = term;
  submitOf(document).click();
};

/**
 * The search is UNDER WAY: R1.3's loading indicator is on screen and the submit
 * control is disabled. Asserted synchronously, in the submit event's own turn,
 * which is where public/js/main.js renders it — and it is also what makes the
 * wait below meaningful, since a wait for "not disabled" that began before
 * anything disabled it would return at once and assert on an untouched page.
 */
const expectInFlight = () => {
  expect(submitOf(document).disabled, 'the submit control stayed enabled during a search').toBe(true);
  expect(statusOf(document).querySelector(LOADING), 'no loading indicator while in flight').not.toBeNull();
};

/** The search has ENDED: every terminal state of ui.js re-enables the control. */
const waitForSettled = () => vi.waitFor(
  () => { expect(submitOf(document).disabled).toBe(false); },
  { timeout: 4000, interval: 5 },
);

/**
 * Everything the arrangement said would happen, checked on the wire rather than
 * on the screen: the browser issued exactly one request, it carried the term the
 * visitor typed, and the proxy answered what the scenario said it would. This is
 * where a scenario stops being a screenshot — the copy assertions that follow
 * would pass just as well against a page that never called anything.
 */
const expectArrangementHeld = (term) => {
  const [request, ...extraRequests] = stack.proxyRequests;
  expect(request, 'the browser issued no request at all').toBeDefined();
  expect(extraRequests, 'one submission issued more than one request').toEqual([]);
  expect(new URL(request.url).pathname).toBe('/api/videos');
  // Decoded by URLSearchParams: what the proxy received, not what was typed.
  expect(request.q, 'the term did not survive the trip to the proxy').toBe(term);

  if (arrangement.kind === 'failure') {
    expect(request.status, 'the proxy did not answer the arranged status').toBe(arrangement.proxyStatus);
    expect(stack.provider.searchCalls(), 'the 502 was decided before the provider was asked')
      .toHaveLength(1);
    // design.md § Error handling: the detail is server-side ONLY. Both halves
    // are asserted, because either alone is satisfiable by a system that logs
    // nothing at all or by one that shows the visitor everything.
    const logged = stack.serverLog.errors.map((entry) => entry.map(String).join(' ')).join('\n');
    expect(logged, 'the upstream status was not recorded server-side')
      .toContain(String(UPSTREAM_FAILURE_STATUS));
    expect(document.body.textContent, 'an upstream detail reached the visitor')
      .not.toContain(String(UPSTREAM_FAILURE_STATUS));
    expect(document.body.textContent, 'the proxy status reached the visitor')
      .not.toContain(String(arrangement.proxyStatus));
    return;
  }

  expect(term, "the scenario searched for a term its Given did not arrange").toBe(arrangement.term);
  expect(request.status).toBe(200);
  const [searchCall, ...extraSearches] = stack.provider.searchCalls();
  expect(searchCall, 'the request never reached the provider').toBeDefined();
  expect(extraSearches, 'one submission searched the provider more than once').toEqual([]);
  // R1.1 as the provider sees it: this term, up to twelve public videos.
  expect(searchCall.params.q, 'the term did not survive the trip to the provider').toBe(term);
  expect(searchCall.params.type).toBe('video');
  expect(searchCall.params.maxResults).toBe('12');
  expect(stack.serverLog.errors, 'a successful search logged an error').toEqual([]);

  // The second provider call — the statistics join — happens for exactly the
  // videos the first one found, and does not happen at all when it found none
  // (a videos.list with a blank id list is a request the provider refuses, and
  // R3.2's empty page is not a failure).
  const statistics = stack.provider.statisticsCalls();
  const wantedIds = expectedCards(arrangement.count).map((video) => video.id);
  if (arrangement.count === 0) {
    expect(statistics, 'statistics were fetched for a search that found nothing').toEqual([]);
  } else {
    expect(statistics).toHaveLength(1);
    expect(statistics[0].params.id.split(',')).toEqual(wantedIds);
  }
  // R1.1's outcome and R3.2's, in one line: one card per video the provider
  // returned, and none when it returned none.
  expect(cardsIn(document)).toHaveLength(arrangement.count);
};

/**
 * The step definitions: one per line of prose the feature file uses. Patterns
 * are anchored and capture the numbers and quoted strings the scenarios name,
 * so the FILE supplies the term, the count, the status and every message —
 * nothing a scenario says is duplicated here as a literal.
 */
const definitions = [
  {
    // Given the proxy returns 12 videos for "lo-fi beats" / 0 videos for "zzzzqqqq"
    text: /^the proxy returns (\d+) videos for "([^"]*)"$/,
    run([count, term]) {
      stack.provider.returnVideos(Number(count));
      arrangement = { kind: 'videos', count: Number(count), term };
    },
  },
  {
    // Given the proxy responds with status 502
    text: /^the proxy responds with status (\d+)$/,
    run([status]) {
      // The PROVIDER is what fails; the status named is what the proxy must
      // then answer, and is verified on the response the browser received.
      stack.provider.failWith(UPSTREAM_FAILURE_STATUS);
      arrangement = { kind: 'failure', proxyStatus: Number(status) };
    },
  },
  {
    // When the visitor searches for "lo-fi beats"
    text: /^the visitor searches for "([^"]*)"$/,
    async run([term]) {
      expect(arrangement, 'the scenario searched before arranging the proxy').not.toBeNull();
      typeAndSubmit(term);
      expectInFlight();
      await waitForSettled();
      expectArrangementHeld(term);
    },
  },
  {
    // When the visitor submits "   " — a submission that must not become a search.
    text: /^the visitor submits "([^"]*)"$/,
    async run([term]) {
      typeAndSubmit(term);
      // R1.2 keeps the current view: nothing is in flight, so R1.3's disable
      // never fires and no loading indicator is rendered.
      expect(submitOf(document).disabled, 'a refused submission disabled the control').toBe(false);
      expect(statusOf(document).querySelector(LOADING)).toBeNull();
      await settle();
    },
  },
  {
    // Then 12 video cards are displayed
    text: /^(\d+) video cards are displayed$/,
    run([count]) {
      expect(cardsIn(document)).toHaveLength(Number(count));
      // Children, not just cards: a stray node in the results region is
      // something a visitor sees and no requirement asked for.
      expect(resultsOf(document).children).toHaveLength(Number(count));
      expect(textOf(statusOf(document)), 'a message was shown beside the results').toBe('');
    },
  },
  {
    // Then each card shows a title, channel name and view count
    text: /^each card shows a title, channel name and view count$/,
    run() {
      const cards = cardsIn(document);
      const expected = expectedCards(arrangement.count);
      expect(cards).toHaveLength(expected.length);
      cards.forEach((card, index) => {
        const { title, channelTitle, viewCount } = expected[index];
        // Exact strings, in the provider's order: a card showing its
        // neighbour's title, its channel or its count fails here, and so does a
        // count that arrived as text and was never joined to its video (every
        // fixture count differs, and the second provider call is the join).
        expect(textOf(slot(card, 'title')), `card ${index} title`).toBe(title);
        expect(textOf(slot(card, 'channel')), `card ${index} channel`).toBe(channelTitle);
        expect(textOf(slot(card, 'views')), `card ${index} views`).toBe(viewsLabel(viewCount));
      });
    },
  },
  {
    // Then the message "..." is shown — the copy comes from the feature file.
    text: /^the message "(.+)" is shown$/,
    run([message]) {
      const slotNode = messageOf(document);
      expect(slotNode, 'no message was rendered in the status region').not.toBeNull();
      expect(textOf(slotNode)).toBe(message);
      lastMessage = message;
    },
  },
  {
    // Then no request is sent to the proxy
    text: /^no request is sent to the proxy$/,
    run() {
      expect(stack.proxyRequests, 'a refused submission still called the proxy').toEqual([]);
      expect(stack.provider.calls, 'a refused submission still reached the provider').toEqual([]);
    },
  },
  {
    // Then a retry control is available
    text: /^a retry control is available$/,
    async run() {
      const control = retryOf(document);
      expect(control, 'R3.1 rendered no retry control').not.toBeNull();
      expect(control.disabled).toBe(false);
      expect(textOf(control).trim(), 'the retry control has no label to click').not.toBe('');

      // AVAILABLE MEANS USABLE, so it is used. This is the F7 click: a real
      // click, on the live document, reaching public/js/main.js's delegated
      // listener and the REAL public/js/api.js.
      const requestsBefore = stack.proxyRequests.length;
      const searchesBefore = stack.provider.searchCalls().length;
      control.click();
      expectInFlight();
      await waitForSettled();
      // It went to THIS server and to the stubbed provider — exactly once more
      // each. Anywhere else is a throw from the browser seam, never silence.
      expect(stack.proxyRequests, 'the retry issued no request').toHaveLength(requestsBefore + 1);
      expect(stack.provider.searchCalls()).toHaveLength(searchesBefore + 1);
      const retried = stack.proxyRequests.at(-1);
      expect(retried.q, 'the retry searched for something else').toBe(stack.proxyRequests[0].q);
      expect(retried.status).toBe(arrangement.proxyStatus);
      // The failure state survives a failed retry: same copy, control still there.
      expect(lastMessage, 'no message step ran before the retry step').not.toBeNull();
      expect(textOf(messageOf(document))).toBe(lastMessage);
      expect(retryOf(document)).not.toBeNull();
    },
  },
  {
    // Then the proxy and the provider both received "日本語 …" unchanged
    //
    // THE TERM AT EVERY HOP IT COULD BE MANGLED. The When step above already
    // checked the two ends — what the browser SENT (the seam decodes `q` with
    // URLSearchParams) and what the SERVICE sent the provider. This step adds
    // the hop between them, which neither of those can see: the value Express
    // decoded out of the query string and validateSearchQuery handed on
    // (stack.routeTerms), i.e. the route's own `req.query.q`. A term that
    // survives the wire and is then re-encoded, normalized or read raw
    // server-side shows up HERE and nowhere else.
    text: /^the proxy and the provider both received "([^"]*)" unchanged$/,
    run([term]) {
      const [request] = stack.proxyRequests;
      // Double-encoding leaves one unmistakable fingerprint on the wire: the
      // '%' of the first pass, percent-encoded again by the second. Asserted on
      // the RAW query string, because everything downstream decodes once and
      // would report `%E6%97%A5…` as an ordinary, if peculiar, search term.
      expect(new URL(request.url).search, 'the term was percent-encoded twice')
        .not.toContain('%25');

      const [routeTerm, ...extraTerms] = stack.routeTerms;
      expect(routeTerm, 'the route never handed a term to the search').toBeDefined();
      expect(extraTerms, 'one submission reached the route more than once').toEqual([]);
      // Compared as CODE POINTS, not as strings: an assertion that fails names
      // the character that changed instead of printing two lookalike blobs.
      expect([...routeTerm], 'the term the route received differs from the term submitted')
        .toEqual([...term]);
      expect([...stack.provider.searchCalls()[0].params.q], 'the term the provider was asked for differs')
        .toEqual([...term]);
      // U+FFFD is what a wrong decoding leaves behind, and it is a legal
      // character in a string comparison — so mojibake is called by name.
      expect(routeTerm, 'the term arrived as replacement characters').not.toContain('�');
    },
  },
  {
    // And "日本語 …" was accepted, never rejected for the length of its encoding
    //
    // T4 OWNS THE 400 AND IT MUST NOT FIRE HERE. The contract's `maxLength: 100`
    // counts characters; this term is far inside that limit and far outside it
    // in UTF-8 bytes, which is the confusion the assertion exists to catch — a
    // validator counting bytes answers 400 to a term the visitor is entitled to
    // search for, and the visitor then reads R3.1's failure copy instead of
    // their results.
    text: /^"([^"]*)" was accepted, never rejected for the length of its encoding$/,
    run([term]) {
      // The term is only worth running this scenario with while all three hold,
      // so they are asserted rather than trusted: a later edit that Latinizes
      // or shortens it would otherwise leave five green steps proving nothing.
      expect([...term].length, 'the scenario term is over the contract limit')
        .toBeLessThanOrEqual(MAX_TERM_CHARACTERS);
      expect(byteLength(term), 'the term is short enough in bytes that a byte counter would accept it too')
        .toBeGreaterThan(MAX_TERM_CHARACTERS);
      expect(term, 'the scenario term is not in a non-Latin script').not.toMatch(/[A-Za-z]/);

      const [request] = stack.proxyRequests;
      expect(request.status, 'the proxy rejected a term within the contract limit').toBe(200);
      expect(stack.routeTerms, 'validation stopped the term before the search reached it')
        .toHaveLength(1);
    },
  },
];

/** Runs one parsed scenario, naming the step in any failure it produces. */
const runScenario = async (scenario) => {
  for (const step of scenario.steps) {
    const { definition, args } = matchStep(definitions, step);
    try {
      await definition.run(args);
    } catch (error) {
      if (error instanceof Error) error.message = `${stepLabel(step)}\n${error.message}`;
      throw error;
    }
  }
};

beforeAll(async () => { stack = await startStack(); });
afterAll(async () => { await stack.stop(); });
beforeEach(() => {
  stack.reset();
  arrangement = null;
  lastMessage = null;
});

describe(`T12 executable spec: ${feature.name}`, () => {
  it('runs exactly the scenarios the feature file declares, with their requirement IDs', () => {
    expect(feature.scenarios.map((s) => [s.name, s.reference, s.steps.length]))
      .toEqual(DECLARED_SCENARIOS);
  });

  it('has one definition per step, and no definition without a step', () => {
    const steps = feature.scenarios.flatMap((scenario) => scenario.steps);
    expect(steps).toHaveLength(DECLARED_SCENARIOS.reduce((total, [, , count]) => total + count, 0));
    // matchStep throws on an unmatched or an ambiguous step; this is where that
    // throw becomes a readable failure instead of a mid-scenario surprise.
    for (const step of steps) expect(() => matchStep(definitions, step)).not.toThrow();
    // The other direction: a definition no step uses is an assertion that
    // stopped running when its step was reworded on one side only.
    expect(unusedDefinitions(definitions, steps).map((d) => String(d.text))).toEqual([]);
  });

  it('refuses what it cannot read, instead of skipping it', () => {
    // The reader's whole justification (tests/support/gherkin.js): a spec that
    // silently executes nothing is the failure an executable spec exists to
    // prevent. These are the three ways this suite could quietly stop covering
    // the file, and all three are throws.
    expect(() => parseFeature('Feature: f\n  Scenario: s\n    Sometime it works\n'))
      .toThrow(/not a Feature, a Scenario or a step/);
    const [step] = feature.scenarios[0].steps;
    expect(() => matchStep([], step)).toThrow(/no step definition matches/);
    expect(() => matchStep([{ text: /.*/, run() {} }, { text: /^the proxy/, run() {} }], step))
      .toThrow(/2 step definitions match/);
  });

  it('drives the page this server actually serves', async () => {
    const served = await fetch(`${stack.origin}/`);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe(SHELL_HTML);
    // And that page is the one in front of the scenarios: same regions, empty.
    expect(document.querySelector(SEARCH_INPUT)).not.toBeNull();
    expect(cardsIn(document)).toEqual([]);
  });

  it('cannot reach the network from either side of the proxy', async () => {
    // The browser seam: api.js's relative path resolves here and nowhere else.
    await expect(fetch('https://www.googleapis.com/youtube/v3/search')).rejects.toThrow(/refuses/);
    // The provider stub serves the provider's origin and nothing else —
    // including this proxy's own.
    await expect(stack.provider.fetch(`${stack.origin}/api/videos?q=x`)).rejects.toThrow(/does not serve/);
    // ...and on that origin it answers only what a scenario ARRANGED, so no
    // scenario can pass on a plan another one left behind.
    await expect(stack.provider.fetch(`${PROVIDER_ORIGIN}/youtube/v3/search?q=x`))
      .rejects.toThrow(/before a scenario arranged it/);
  });

  for (const scenario of feature.scenarios) {
    it(`${scenario.name} (${scenario.reference})`, async () => {
      await runScenario(scenario);
    });
  }
});
