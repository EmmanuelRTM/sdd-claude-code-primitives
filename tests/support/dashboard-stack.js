// tests/support/dashboard-stack.js — THE ASSEMBLED TUBEBOARD, in one process,
// for the executable Gherkin pass (tasks.md T12,
// specs/001-youtube-dashboard/tests/dashboard.feature).
//
// This module is NOT a suite: vitest.config.js collects `tests/**/*.test.js`,
// which this name does not match, so it contributes no test and no assertion.
// It contains no assertion for that reason — the scenarios do the asserting.
//
// HOW DEEP THE SCENARIOS GO, stated rather than implied. Everything between the
// visitor's submit event and the video provider is REAL and is the shipped
// artifact:
//   public/index.html   the served shell, read from disk (tests/support/
//                       ui-fixtures.js) and asserted byte-for-byte against what
//                       this server answers for GET / (the suite does that).
//   public/js/main.js   imported as a module with the shell already in the
//                       page, so its own module-scope start binds it — no test
//                       calls startApp.
//   public/js/ui.js     the real renderer; every string a scenario reads is the
//                       one a visitor would read.
//   public/js/api.js    the real client: it builds the query, refuses a non-2xx
//                       on status alone and parses the body (ADR-11).
//   HTTP                a real socket. server/index.js's createApp() listens on
//                       an ephemeral port and the browser seam below talks to it
//                       with node's fetch, so the request is serialized,
//                       transported and parsed rather than passed by reference.
//   server/routes/videos.js   the real validator, handler and 502 mapping.
//   server/services/youtube.js the real search: search.list, then videos.list
//                       for exactly those ids, then normalization (T3/T3a).
//
// EXACTLY TWO THINGS ARE NOT REAL, both at the OUTERMOST boundary:
//   1. THE PROVIDER FETCH. `createProvider()` answers the YouTube Data API's
//      two endpoints out of recorded fixtures. It is injected through the
//      documented `options.fetch` seam of searchVideos, so no global is
//      overwritten for the server half and the service's own code path is
//      untouched. It cannot reach the network: it never calls anything, and it
//      throws on a host that is not the provider's.
//   2. THE PAGE ORIGIN. jsdom has none and node's fetch will not resolve a
//      relative URL, so the browser seam does the one thing a browser does for
//      api.js here — resolve `/api/videos?q=…` against the page's origin — and
//      REFUSES any absolute URL pointing elsewhere. That refusal is the
//      no-live-network guarantee for the browser half.
//
// THE KEY IS SYNTHETIC AND COMES FROM THE ENVIRONMENT (constitution P5).
// server/config.js reads process.env on every call, so the value below is
// stubbed into the environment for the run and never written to a file.
//
// CARRIED CONSTRAINT FROM T9's REVIEW (finding F7). public/js/main.js starts
// itself at module scope and binds a document-level retry listener to the REAL
// public/js/api.js on the live page. This suite is the first one that renders a
// retry control into that live page and clicks it, so the hazard is handled
// head-on rather than avoided: the browser seam is installed BEFORE the module
// is ever imported, so from its first instruction the module's only reachable
// network is this process's own server; the module is imported EXACTLY ONCE per
// worker, so exactly one wiring is bound and a click cannot fan out into stale
// listeners; and every request that leaves the seam is recorded, so a retry
// that escaped to somewhere else would show up as a recorded request to a
// foreign origin — which the seam refuses — instead of as silence.
//
// PUBLIC INTERFACE
//   startStack(): Promise<Stack>   the whole thing, started. Call once, in a
//     beforeAll; `stop()` it in an afterAll.
//   Stack.origin        the served origin, e.g. http://127.0.0.1:41234
//   Stack.provider      see createProvider — what a scenario arranges
//   Stack.proxyRequests every request the browser sent to the proxy, in order,
//                       as { url, q, status } (status filled on the response)
//   Stack.routeTerms    every term the ROUTE handed the search service, in
//                       order — that argument IS `req.query.q` as Express
//                       decoded it out of the query string and as
//                       validateSearchQuery passed it on, so it is the one hop
//                       neither the browser seam (which sees what was SENT) nor
//                       the provider stub (which sees what the SERVICE sent)
//                       can observe. A term that was mangled or re-encoded
//                       between the wire and the search shows up here and
//                       nowhere else.
//   Stack.serverLog     what the server logged, as { errors, logs } arrays: a
//                       failure scenario must leave the detail here and not in
//                       the browser (design.md § Error handling)
//   Stack.reset()       between scenarios: empty page regions, cleared
//                       recordings, no arranged provider plan
//   Stack.stop()        close the socket and undo the stubs
//
//   PROVIDER_ORIGIN     the origin the provider stub serves, and the only one
//                       it will answer for — a scenario uses it to show that
//                       the stub refuses everything else
//   expectedCards(n)    what the first n cards must show, read off the same
//                       fixture the stub answers with
//
// Nothing else is exported. The key, the fixture, the count derivation and the
// provider factory are reachable through the Stack and are deliberately not a
// second, unused way in: an export no suite consumes is surface that cannot be
// wrong, and therefore cannot be right either.
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import { ROOT, installShell } from './ui-fixtures.js';

/**
 * Obviously not a credential: shaped unlike a Google API key (which starts
 * `AIza`), and saying in its own text what it is. Passed through the
 * environment, exactly as a real one would be (constitution P5, R4.1).
 */
const SYNTHETIC_KEY = 'e2e-t12-fixture-key-not-a-real-credential';

/** The provider the service calls (server/services/youtube.js). */
export const PROVIDER_ORIGIN = 'https://www.googleapis.com';
const SEARCH_PATH = '/youtube/v3/search';
const VIDEOS_PATH = '/youtube/v3/videos';

/**
 * A recorded search.list payload — the same twelve synthetic items T3's
 * normalization suite reads, so the scenarios run against a body shaped like
 * the provider's rather than one written to be easy to render.
 */
const SEARCH_FIXTURE = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'youtube.search.list.json'), 'utf8'),
);

/**
 * The view count this stub reports for a video id — DERIVED from the id, so
 * every one of the twelve differs and a card showing its neighbour's count
 * cannot pass. The provider sends counts as strings; so does this.
 */
const expectedViewCount = (id) => Number(id.replace(/\D/g, '')) * 100003 + 17;

/**
 * What the first `count` cards must show, read off the same fixture the stub
 * answers with: one source for what the provider said and for what the scenario
 * expects it to have said. `viewCount` is a number here and a string on the
 * wire, which is the conversion R2.1's card depends on (T3's normalizer).
 */
export const expectedCards = (count) =>
  SEARCH_FIXTURE.items.slice(0, count).map((item) => ({
    id: item.id.videoId,
    title: item.snippet.title,
    channelTitle: item.snippet.channelTitle,
    viewCount: expectedViewCount(item.id.videoId),
  }));

/** A real Response, so the service's own `.status` read and `.json()` parse run. */
const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The video provider, faked at the last boundary before the network. A scenario
 * ARRANGES it (`returnVideos`, `failWith`) and then reads back
 * what it was ASKED (`calls`): the term the service forwarded, the ids it asked
 * statistics for, and how many times it called at all.
 *
 * It answers only the two endpoints server/services/youtube.js calls, and only
 * on the provider's own origin; anything else throws, so a request that wandered
 * fails the scenario instead of quietly resolving.
 */
const createProvider = () => {
  const calls = [];
  let plan = null;

  const searchBody = (count) => ({ ...SEARCH_FIXTURE, items: SEARCH_FIXTURE.items.slice(0, count) });

  /** Statistics for EXACTLY the ids asked for — the join the second call exists for. */
  const statisticsBody = (idParameter) => ({
    kind: 'youtube#videoListResponse',
    items: String(idParameter ?? '')
      .split(',')
      .filter(Boolean)
      .map((id) => ({
        kind: 'youtube#video',
        id,
        statistics: { viewCount: String(expectedViewCount(id)) },
      })),
  });

  return {
    calls,

    /** Every search.list call, in order — one per search that reached the provider. */
    searchCalls: () => calls.filter((call) => call.path === SEARCH_PATH),

    /**
     * Every videos.list call, in order — the SECOND provider call, the one that
     * fetches the statistics search.list does not carry. A scenario reads it to
     * see which ids were joined, and to see that a search which found nothing
     * made no such call at all.
     */
    statisticsCalls: () => calls.filter((call) => call.path === VIDEOS_PATH),

    /** Forget both the plan and the recording. A scenario must arrange its own. */
    reset() {
      calls.length = 0;
      plan = null;
    },

    /**
     * The provider finds `count` videos, with statistics for every one of them.
     * `returnVideos(0)` is R3.2's case — a SUCCESSFUL search that matched none,
     * which is a 200 with an empty list and not a failure.
     */
    returnVideos(count) {
      plan = { kind: 'videos', count };
    },

    /**
     * The provider fails with `status`. The proxy's own 502 is then PRODUCED by
     * the real service and the real route (R3.1), never stubbed — which is what
     * makes the scenario's "the proxy responds with status 502" an assertion
     * about this application rather than about a test double.
     */
    failWith(status) {
      plan = { kind: 'failure', status };
    },

    /** The injected `options.fetch` of searchVideos. Pure: it reaches nothing. */
    async fetch(url) {
      const parsed = new URL(String(url));
      if (parsed.origin !== PROVIDER_ORIGIN) {
        throw new Error(`the provider stub was asked for ${parsed.origin}, which it does not serve`);
      }
      calls.push({
        path: parsed.pathname,
        params: Object.fromEntries(parsed.searchParams),
      });
      if (plan === null) throw new Error('the provider was called before a scenario arranged it');
      if (plan.kind === 'failure') return jsonResponse(plan.status, { error: { code: plan.status } });
      if (parsed.pathname === SEARCH_PATH) return jsonResponse(200, searchBody(plan.count));
      if (parsed.pathname === VIDEOS_PATH) {
        return jsonResponse(200, statisticsBody(parsed.searchParams.get('id')));
      }
      throw new Error(`the provider stub does not serve ${parsed.pathname}`);
    },
  };
};

/**
 * The browser's network, and the ONLY way out of the page. It resolves api.js's
 * relative path against the page origin — the one thing a browser does for it
 * that jsdom does not — and refuses every other origin, so no scenario can reach
 * the internet however the module under test builds its URL. `init` is forwarded
 * whole, so api.js's own AbortSignal really governs the request.
 */
const createBrowserFetch = (origin, requests, transport) => async (input, init) => {
  const url = new URL(String(input), origin);
  if (url.origin !== origin) {
    throw new Error(`the browser seam refuses ${url.origin}: this suite reaches nothing but ${origin}`);
  }
  const record = { url: url.href, q: url.searchParams.get('q'), status: null };
  requests.push(record);
  const response = await transport(url, init);
  record.status = response.status;
  return response;
};

/** A log sink that records instead of printing: a failure scenario reads it. */
const createServerLog = () => {
  const errors = [];
  const logs = [];
  return {
    errors,
    logs,
    error: (...args) => errors.push(args),
    log: (...args) => logs.push(args),
    reset() {
      errors.length = 0;
      logs.length = 0;
    },
  };
};

/** The live page's hooks, reset between scenarios. */
const region = (role) => document.querySelector(`[data-role="${role}"]`);

/** @see PUBLIC INTERFACE. */
export async function startStack() {
  // Node's own fetch, taken BEFORE the global is stubbed: the seam below is the
  // transport, and it must not end up calling itself.
  const transport = globalThis.fetch;
  if (typeof transport !== 'function') throw new Error('no fetch to build the browser seam on');

  vi.stubEnv('YOUTUBE_API_KEY', SYNTHETIC_KEY);
  // Imported here, not at module scope: server/index.js is the program as well
  // as a module, and a hook keeps any failure of it attributable to this suite.
  const { createApp } = await import('../../server/index.js');
  const { searchVideos } = await import('../../server/services/youtube.js');

  const provider = createProvider();
  const serverLog = createServerLog();
  /** @see PUBLIC INTERFACE — Stack.routeTerms. */
  const routeTerms = [];
  const app = createApp({
    // The REAL service, with only its provider call replaced. The recording is
    // a pass-through and changes nothing: the term is pushed and then handed on
    // by reference, so what the search receives is what the route passed.
    searchVideos: (term) => {
      routeTerms.push(term);
      return searchVideos(term, { fetch: provider.fetch, logger: serverLog });
    },
    logger: serverLog,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  const proxyRequests = [];
  // BEFORE the page and before the module: see the F7 note at the top.
  vi.stubGlobal('fetch', createBrowserFetch(origin, proxyRequests, transport));
  installShell(document);
  // The shipped start. public/index.html loads this module by src and carries no
  // inline script, so importing it with the shell already parsed is what a
  // browser does — and it is the only thing that binds the form.
  await import('../../public/js/main.js');

  return {
    origin,
    provider,
    proxyRequests,
    routeTerms,
    serverLog,

    reset() {
      provider.reset();
      serverLog.reset();
      proxyRequests.length = 0;
      routeTerms.length = 0;
      region('search-input').value = '';
      region('status').replaceChildren();
      region('results').replaceChildren();
      region('search-submit').disabled = false;
    },

    async stop() {
      server.close();
      await once(server, 'close');
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      document.body.replaceChildren();
    },
  };
}
