// Task T5 (specs/001-youtube-dashboard/tasks.md) — the search handler, appended
// to the SAME GET /api/videos chain, after T4's validator.
//
// R1.1: "WHEN the visitor submits a non-empty search term, the system SHALL
//        request up to 12 matching public videos and display them as cards."
//
// WHAT THE SERVER OWNS OF R1.1: the middle clause only — request up to 12
// videos and hand them to the browser in the shape
// contracts/backend-api.openapi.yaml declares for "200". Displaying them as
// cards is public/js/ui.js's (T8), exactly as R1.2's "Enter a search term" copy
// is (see tests/videos.route.test.js's header). So this suite asserts the
// envelope, the twelve entries and their fields — and no wording at all.
//
// WHY THE SERVICE IS A MOCK. T3a already proved what searchVideos does with the
// provider (two calls, one 5 s budget, one detail-free failure); driving the
// real service through the route would re-test the service and, worse, reach
// the network. Nothing here opens a socket.
//
// WHY THIS IS A SEPARATE FILE. It is T5's second half; the first half — the
// whitespace-padded over-length refusal — sits with T4's refusals in
// tests/videos.route.test.js. Together they came to 502 lines in one file and
// constitution P6 caps a file at 500, so the split follows the natural seam:
// what the route refuses, and what it answers.
//
// DELIBERATELY NOT TESTED HERE: what happens when the search REJECTS.
// design.md § Error handling gives that a fixed 502 body and tasks.md T6 owns
// it; asserting today's Express-default behaviour would red the moment T6
// lands, which is the one thing a test must never do. Nor is the provider, the
// bootstrap (T6a) or any user-facing copy asserted.
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createVideosRouter } from '../server/routes/videos.js';

const PATH = '/api/videos';

/**
 * contracts/backend-api.openapi.yaml, the "200" schema: `maxItems: 12`, and
 * R1.1's "up to 12". Pinned from the contract rather than imported from the
 * service's MAX_RESULTS, so that test and code cannot drift together (T4 pins
 * `maxLength` the same way).
 */
const MAX_RESPONSE_VIDEOS = 12;

/**
 * The contract's `maxLength: 100` on `q`, counted the way the contract counts
 * it — in Unicode code points. Pinned from the contract for the same reason as
 * above; tests/videos.route.test.js pins it identically.
 */
const MAX_TERM_CHARACTERS = 100;

/**
 * design.md § Data model, and the seven properties the contract's item schema
 * declares. Sorted, because key ORDER is not part of the contract but the key
 * SET is: an eighth field would hand the browser something the provider sent
 * that nobody vetted (constitution P5 — provider responses are data).
 */
const CONTRACT_VIDEO_KEYS = [
  'channelTitle',
  'id',
  'publishedAt',
  'thumbnailUrl',
  'title',
  'url',
  'viewCount',
];

/** `?q=<term>`, percent-encoded as UTF-8 exactly as a browser would encode it. */
const withTerm = (term) => `?q=${encodeURIComponent(term)}`;

/** One normalized video, in the shape server/services/youtube.js resolves (T3). */
const normalizedVideo = (n) => ({
  id: `video-id-${n}`,
  title: `Result ${n}`,
  channelTitle: `Channel ${n}`,
  publishedAt: '2026-08-26T09:00:00Z',
  thumbnailUrl: `https://i.ytimg.test/vi/video-id-${n}/hqdefault.jpg`,
  viewCount: n * 1000,
  url: `https://www.youtube.com/watch?v=video-id-${n}`,
});

const UNKNOWN_STATS_ID = `video-id-${MAX_RESPONSE_VIDEOS - 1}`;
const DEGENERATE_STRINGS_ID = `video-id-${MAX_RESPONSE_VIDEOS}`;

/**
 * A full page as the service resolves it: MAX_RESPONSE_VIDEOS videos, the last
 * two carrying the data model's degenerate values — ADR-7's `viewCount: null`
 * (unknown, R2.3) and ADR-5's '' for a publish date and a thumbnail the
 * provider never offered. Frozen, so a route that sorted or truncated the array
 * in place would throw rather than quietly pass.
 */
const A_FULL_PAGE = Object.freeze(
  [
    ...Array.from({ length: MAX_RESPONSE_VIDEOS - 2 }, (_, index) => normalizedVideo(index + 1)),
    { ...normalizedVideo(MAX_RESPONSE_VIDEOS - 1), viewCount: null },
    { ...normalizedVideo(MAX_RESPONSE_VIDEOS), publishedAt: '', thumbnailUrl: '' },
  ].map(Object.freeze),
);

/**
 * A legal term (T4 accepts it) whose surrounding whitespace makes it revealing:
 * a route that "tidies" the term before searching changes this value, and
 * requirements.md § Out of scope forbids exactly that — "the term is searched
 * as submitted".
 */
const PADDED_TERM = '   spec-driven development   ';

/** A stubbed T3a searchVideos: records its calls, resolves `videos`. */
const searchResolving = (videos) => vi.fn().mockResolvedValue(videos);

/** The router mounted the way T6a will mount it, with `search` injected. */
const buildSearchApp = (search) => {
  const app = express();
  app.use(createVideosRouter({ searchVideos: search }));
  return app;
};

/** GET /api/videos?q=<term> against a router wired to `search`. */
const getTerm = (search, term) => request(buildSearchApp(search)).get(`${PATH}${withTerm(term)}`);

describe('T5 GET /api/videos answers a valid search with what it found (R1.1)', () => {
  it('answers 200 with a JSON body', async () => {
    const response = await getTerm(searchResolving(A_FULL_PAGE), PADDED_TERM);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
  });

  it('answers the contract envelope { videos } and no other field', async () => {
    const response = await getTerm(searchResolving(A_FULL_PAGE), PADDED_TERM);

    expect(Object.keys(response.body)).toEqual(['videos']);
    expect(Array.isArray(response.body.videos)).toBe(true);
  });

  it(`carries ${MAX_RESPONSE_VIDEOS} videos — the contract's maxItems, R1.1's "up to 12"`, async () => {
    const response = await getTerm(searchResolving(A_FULL_PAGE), PADDED_TERM);

    expect(A_FULL_PAGE).toHaveLength(MAX_RESPONSE_VIDEOS); // the fixture is a full page
    expect(response.body.videos).toHaveLength(MAX_RESPONSE_VIDEOS);
  });

  it('carries exactly the videos the search resolved, in the order it resolved them', async () => {
    const response = await getTerm(searchResolving(A_FULL_PAGE), PADDED_TERM);

    // The route neither re-shapes nor re-orders nor re-counts the page:
    // normalization and the twelve-item cap are the service's single
    // responsibility (design.md § Module layout, tasks.md T3/T3a).
    expect(response.body.videos).toEqual([...A_FULL_PAGE]);
  });

  it('gives every entry exactly the seven fields of the data model, and no eighth', async () => {
    const response = await getTerm(searchResolving(A_FULL_PAGE), PADDED_TERM);
    const { videos } = response.body;

    expect(videos).toHaveLength(MAX_RESPONSE_VIDEOS); // so the loop below cannot be vacuous
    for (const video of videos) expect(Object.keys(video).sort()).toEqual(CONTRACT_VIDEO_KEYS);
  });

  it('passes an unknown view count and an unoffered date/thumbnail through untouched', async () => {
    const response = await getTerm(searchResolving(A_FULL_PAGE), PADDED_TERM);
    const unknown = response.body.videos.find((video) => video.id === UNKNOWN_STATS_ID);
    const degenerate = response.body.videos.find((video) => video.id === DEGENERATE_STRINGS_ID);

    expect(unknown).toBeDefined();
    expect(degenerate).toBeDefined();
    expect(unknown.viewCount).toBeNull(); // ADR-7: null is never replaced by 0
    expect(degenerate.publishedAt).toBe(''); // ADR-5: '' is present, not dropped
    expect(degenerate.thumbnailUrl).toBe('');
    // R2.3's label is the UI's word for null, never the route's (design.md
    // § Data model), just as R1.2's copy is absent from T4's 400.
    expect(response.text).not.toContain('stats unavailable');
  });

  it('calls the search exactly once, with the term exactly as submitted', async () => {
    const search = searchResolving(A_FULL_PAGE);

    await getTerm(search, PADDED_TERM);

    expect(search).toHaveBeenCalledTimes(1);
    // The FIRST argument only: searchVideos(term, options = {}) takes options,
    // and T6 may well pass it a logger. What is pinned is the term — untrimmed,
    // uncollapsed, unlowercased, not truncated (requirements.md § Out of scope).
    expect(search.mock.calls[0][0]).toBe(PADDED_TERM);
  });

  it('hands a full-length astral term to the search whole, not halved by a code-unit cut', async () => {
    // T4 accepts this term: it is MAX_TERM_CHARACTERS characters, the contract's
    // maxLength exactly — but 2 * MAX_TERM_CHARACTERS UTF-16 code units, because
    // each character is astral (requirements.md § Note (counting)). So a route
    // that "defensively" capped the term with a String.length operation —
    // `req.query.q.slice(0, 100)` is the natural way to write it — would search
    // for HALF this term, and would do it silently: every other case in this
    // suite uses an ASCII term, where code points and code units coincide.
    const term = '\u{1F3B5}'.repeat(MAX_TERM_CHARACTERS);
    const search = searchResolving([]);

    await getTerm(search, term);

    expect(search).toHaveBeenCalledTimes(1);
    const searched = search.mock.calls[0][0];
    expect(searched).toBe(term); // character for character, as submitted
    expect([...searched]).toHaveLength(MAX_TERM_CHARACTERS);
    expect(searched.length).toBe(MAX_TERM_CHARACTERS * 2); // the fixture really is astral
  });

  it('answers 200 and an empty list when the search found nothing', async () => {
    const response = await getTerm(searchResolving([]), PADDED_TERM);

    // Zero results is a successful search, not a failure: R3.2's "No videos
    // found for '<term>'" is the browser's message about this very 200 (T8).
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ videos: [] });
  });

  it('is constructible with NO arguments, and then searches through the real service', async () => {
    // Two things at once, and both matter. T4's 67 validation cases build the
    // router bare and T6a will mount it bare, so a REQUIRED service parameter
    // is a breaking change (server/routes/videos.js PUBLIC INTERFACE). And the
    // default must be T3a's provider client: a default of, say, an empty page
    // would leave every test above green and production returning nothing.
    const searchVideos = vi.fn().mockResolvedValue([]);
    const actual = await vi.importActual('../server/services/youtube.js');
    vi.resetModules();
    // Spread the real module so a later import of it here (T6 will want
    // UpstreamError) still resolves through this mock.
    vi.doMock('../server/services/youtube.js', () => ({ ...actual, searchVideos }));

    try {
      const fresh = await import('../server/routes/videos.js');
      const app = express();
      app.use(fresh.createVideosRouter()); // no arguments at all

      const response = await request(app).get(`${PATH}${withTerm(PADDED_TERM)}`);

      expect(response.status).toBe(200);
      expect(searchVideos).toHaveBeenCalledTimes(1);
      expect(searchVideos.mock.calls[0][0]).toBe(PADDED_TERM);
    } finally {
      vi.doUnmock('../server/services/youtube.js');
      vi.resetModules();
    }
  });
});
