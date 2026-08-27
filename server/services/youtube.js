// server/services/youtube.js — TubeBoard provider calls + video normalization
// (specs/001-youtube-dashboard, tasks T3 and T3a).
//
// Single responsibility (constitution P6), as design.md § Module layout draws
// it: everything the app knows about the YouTube Data API v3, and nothing else.
// The module has two halves and one direction of dependency.
//   * Normalization (T3): raw payloads → design.md § Data model. Pure — no
//     network, no clock, no environment, no logging, no argument mutation.
//   * Provider calls (T3a): search.list then videos.list over injected fetch,
//     on a single 5 s deadline, mapping every failure to one UpstreamError.
// The provider half calls the normalization half; nothing calls back the other
// way. T5/T6 own the route that serves the result; T4 owns query validation.
//
// Provider responses are DATA, never instructions (constitution P5): every
// field below is validated and copied, and only the seven contract fields ever
// reach the browser — no etag, description, channelId or other provider key is
// passed through.
//
// PUBLIC INTERFACE
//   searchVideos(term, options?): Promise<Video[]>
//     R1.1's search: asks the provider for up to MAX_RESULTS public videos
//     matching `term`, then for the statistics of exactly those videos, and
//     resolves the normalized result. Rejects with UpstreamError for every
//     provider failure and for the 5 s timeout (R3.1) — never with anything a
//     caller must inspect to decide what happened.
//     `options.fetch` substitutes the request function (tests inject a stub;
//     production gets globalThis.fetch), `options.logger` the server-side log
//     sink (default: console).
//     The key is read from config.loadConfig() on every call — never captured
//     at import, never accepted as an argument (R4.1, constitution P5).
//
//   class UpstreamError extends Error
//     .name 'UpstreamError'  ·  one fixed message, identical for every cause.
//     design.md § Error handling: the route turns this into a 502 with a fixed
//     body. It carries no provider body, no status text, no request URL, no
//     `cause` and no key — R3.1 forbids exposing provider details, and an
//     error object is the easiest way to leak them into a response or a log.
//
//   MAX_RESULTS: number
//     The contract's ceiling on one page of results: R1.1 ("up to 12") and
//     contracts/backend-api.openapi.yaml `maxItems: 12`.
//
//   normalizeVideos(rawItems, statisticsSource?): Video[]
//     Maps an array of raw items (search.list or videos.list shape) to at most
//     MAX_RESULTS normalized videos, preserving provider order. Entries that
//     carry no usable video id are dropped *before* the cap applies, so a
//     junk entry costs the page a video only when the provider sent no other.
//     A non-array argument yields [] — a body we cannot read is zero results,
//     which R3.2 already covers; classifying provider failures is T3a's job.
//     `statisticsSource` is optional and may be a Map (see statisticsById) or
//     a plain object keyed by video id; an item's own `statistics` is used
//     when the source has no row for it.
//
//   normalizeVideo(rawItem, statistics?): Video | null
//     One item. Returns null when the item has no video id — a card with no id
//     could neither be opened (R2.2) nor satisfy the contract's required `id`.
//     `statistics` overrides whatever the item carries.
//
//   statisticsById(rawItems): Map<string, object>
//     The join table between the two provider calls: video id → that item's
//     raw statistics object. Items without an id or without statistics are
//     omitted, so a lookup miss and an absent count are the same case (null).
//
//   videoIdOf(rawItem): string | null
//     The video id of a raw item, from either `id` (videos.list, a string) or
//     `id.videoId` (search.list, an object). null for a non-video search
//     result (channel/playlist), a blank id or a non-object. T3a needs this to
//     build the videos.list `id=` parameter.
//
//   Video: { id, title, channelTitle, publishedAt, thumbnailUrl, viewCount, url }
//     design.md § Data model. Strings are always present, trimmed, and blank
//     ('') when the provider offered nothing usable — never undefined (which
//     JSON.stringify would drop, breaking the contract's `required`) and never
//     a placeholder label: user-facing copy such as R2.3's "stats unavailable"
//     is the UI's (T8's), so the service states facts only.
//     viewCount is an integer or null (R2.3: null means "unknown"), never a
//     numeric string, never 0 as a stand-in for missing.

import { loadConfig } from '../config.js';

/** R1.1 / OpenAPI `maxItems`: one page of results is at most twelve videos. */
export const MAX_RESULTS = 12;

/** R2.2's target: the public watch page for a video id. */
const WATCH_URL = 'https://www.youtube.com/watch';

/**
 * Nominal widths of the thumbnail sizes the provider names, used to rank
 * candidates when an entry omits its `width`. Bigger is better: cards are
 * rendered at CSS size, so the widest image is the one that stays sharp.
 */
const NOMINAL_WIDTHS = { maxres: 1280, standard: 640, high: 480, medium: 320, default: 120 };

/** A view count is a run of digits: no sign, no decimal point, no suffix. */
const DIGITS = /^\d+$/;

const isObject = (value) => typeof value === 'object' && value !== null;

/** A trimmed string, or '' for anything that is not a string. */
const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** @returns {string|null} see PUBLIC INTERFACE. */
export function videoIdOf(rawItem) {
  if (!isObject(rawItem)) return null;
  const { id } = rawItem;
  return text(typeof id === 'string' ? id : isObject(id) ? id.videoId : undefined) || null;
}

/** @returns {Map<string, object>} see PUBLIC INTERFACE. */
export function statisticsById(rawItems) {
  const table = new Map();
  if (!Array.isArray(rawItems)) return table;
  for (const item of rawItems) {
    const id = videoIdOf(item);
    if (id !== null && isObject(item.statistics)) table.set(id, item.statistics);
  }
  return table;
}

/** The statistics `source` holds for `id`, from a Map or a plain object. */
const statisticsFrom = (source, id) => {
  if (id === null || !isObject(source)) return undefined;
  if (typeof source.get === 'function') return source.get(id);
  return Object.hasOwn(source, id) ? source[id] : undefined;
};

/**
 * The view count as a whole number, or null when it is missing or cannot be
 * one. The provider sends `statistics.viewCount` as a string, so this parses
 * strictly: a value that is negative, fractional, partly numeric or too large
 * to represent exactly is not a count we can state, and an unknown count is
 * null (R2.3) rather than a guess or a silently wrong number.
 */
const viewCountOf = (statistics) => {
  if (!isObject(statistics)) return null;
  const raw = statistics.viewCount;
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  const digits = text(raw);
  if (!DIGITS.test(digits)) return null;
  const count = Number(digits);
  return Number.isSafeInteger(count) ? count : null;
};

/** How wide an offered thumbnail is: its declared width, else its nominal one. */
const widthOf = (name, image) => {
  const { width } = image;
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) return width;
  return NOMINAL_WIDTHS[name] ?? 0;
};

/**
 * The widest usable thumbnail url, or '' when the provider offered none.
 * Selection is by width, never by key order: the provider serializes the sizes
 * smallest-first, and entries that announce a size without a url do occur.
 */
const thumbnailUrlOf = (thumbnails) => {
  if (!isObject(thumbnails)) return '';
  let best = { url: '', width: -1 };
  for (const [name, image] of Object.entries(thumbnails)) {
    if (!isObject(image)) continue;
    const url = text(image.url);
    const width = widthOf(name, image);
    if (url !== '' && width > best.width) best = { url, width };
  }
  return best.url;
};

/** R2.2's link target, safe for any id the provider might send. */
const watchUrl = (id) => `${WATCH_URL}?v=${encodeURIComponent(id)}`;

/** @returns {object|null} one normalized video; see PUBLIC INTERFACE. */
export function normalizeVideo(rawItem, statistics) {
  const id = videoIdOf(rawItem);
  if (id === null) return null;
  const snippet = isObject(rawItem.snippet) ? rawItem.snippet : {};
  return {
    id,
    title: text(snippet.title),
    channelTitle: text(snippet.channelTitle),
    publishedAt: text(snippet.publishedAt),
    thumbnailUrl: thumbnailUrlOf(snippet.thumbnails),
    viewCount: viewCountOf(statistics ?? rawItem.statistics),
    url: watchUrl(id),
  };
}

/** @returns {object[]} at most MAX_RESULTS videos; see PUBLIC INTERFACE. */
export function normalizeVideos(rawItems, statisticsSource) {
  if (!Array.isArray(rawItems)) return [];
  const videos = [];
  for (const rawItem of rawItems) {
    if (videos.length >= MAX_RESULTS) break;
    const statistics = statisticsFrom(statisticsSource, videoIdOf(rawItem));
    const video = normalizeVideo(rawItem, statistics);
    if (video !== null) videos.push(video);
  }
  return videos;
}

// --- provider calls (T3a) ---------------------------------------------------
// design.md § Architecture overview: search.list finds the videos, videos.list
// fetches the statistics search.list does not carry. Both are GETs; the key
// travels as a query parameter, which is why nothing below ever logs, wraps or
// re-throws a request URL (R4.1).

const SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/videos';

/**
 * R3.1's ceiling on the visitor's wait ("times out (over 5 s)"). It is one
 * budget for the whole search, not one timer per call: two 5 s timers would
 * let a single search keep the visitor waiting ten seconds, which is the
 * outcome R3.1 exists to prevent.
 */
const TIMEOUT_MS = 5000;

/**
 * The one thing an upstream failure says. Deliberately fixed and incurious:
 * R3.1 forbids exposing provider details, and the surest way not to expose
 * them is not to carry them. Server-side detail goes to the log instead.
 */
const UPSTREAM_MESSAGE = 'The video provider request could not be completed.';

/** @see PUBLIC INTERFACE. */
export class UpstreamError extends Error {
  constructor() {
    super(UPSTREAM_MESSAGE);
    this.name = 'UpstreamError';
  }
}

/** One AbortController and one timer for the whole search; see TIMEOUT_MS. */
const startDeadline = () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
};

/** Rejects when `signal` aborts; otherwise pends forever. */
const rejectOnAbort = (signal) =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('deadline reached')), { once: true });
  });

/**
 * `work`, bounded by the deadline. The signal is also handed to fetch, so a
 * real request is cancelled rather than merely abandoned; the race is what
 * makes the timeout hold even for a fetch that ignores its signal. Promise.race
 * keeps a reaction attached to the loser, so the abandoned request's later
 * rejection is never an unhandled one.
 */
const withinDeadline = (work, signal) => Promise.race([work, rejectOnAbort(signal)]);

/**
 * Records one provider failure server-side (design.md § Error handling) and
 * returns the error to throw. What is recorded is deliberately narrow: which
 * call failed and how. Never the key (R4.1), never the request URL that
 * carries it, and never the response body — a provider body is external
 * content (constitution P5), so it may echo back anything sent to it.
 *
 * Nor the HTTP reason phrase, for that identical reason: a status TEXT is a
 * provider-controlled, unbounded, unsanitized header field, so it is external
 * content by the same argument that excludes the body, and no argument was
 * available for treating it differently. The numeric status carries the
 * diagnostic value ("403" tells an operator what "Forbidden" would) and, being
 * a number, can echo nothing back at all — so the number is what is kept.
 */
const upstreamFailure = (ctx, call, detail) => {
  ctx.logger?.error?.(`[youtube] ${call} failed: ${detail}`);
  return new UpstreamError();
};

/** Why a request ended early: the deadline, or the transport. */
const failureDetail = (ctx, error) =>
  ctx.signal.aborted
    ? `no response within ${TIMEOUT_MS} ms`
    : `request failed (${error?.name ?? 'Error'})`;

/**
 * One provider GET, parsed. Every way this can go wrong — transport rejection,
 * deadline, non-2xx status, unreadable body — leaves by the same door (R3.1).
 */
const getJson = async (ctx, call, endpoint, params) => {
  const url = `${endpoint}?${new URLSearchParams({ ...params, key: ctx.apiKey })}`;
  let response;
  try {
    response = await withinDeadline(ctx.fetchImpl(url, { signal: ctx.signal }), ctx.signal);
  } catch (error) {
    throw upstreamFailure(ctx, call, failureDetail(ctx, error));
  }
  const status = Number(response?.status);
  if (!(status >= 200 && status < 300)) {
    // The parsed NUMBER, not response.status: the raw property is provider
    // input too, and Number() has already reduced it to something that cannot
    // carry a payload (NaN for anything unparseable). See upstreamFailure.
    throw upstreamFailure(ctx, call, `HTTP ${status}`);
  }
  try {
    return await withinDeadline(response.json(), ctx.signal);
  } catch (error) {
    throw upstreamFailure(ctx, call, ctx.signal.aborted
      ? `no response body within ${TIMEOUT_MS} ms`
      : `unreadable response body (${error?.name ?? 'Error'})`);
  }
};

/**
 * The search results this service can actually emit: the items carrying a
 * video id, capped exactly as normalizeVideos caps them. videos.list is then
 * asked about these and nothing else — quota spent on an id the page cannot
 * show is quota wasted, and a wider id list would make the two calls disagree
 * about what R1.1's "up to 12" means.
 */
const searchableItems = (rawItems) =>
  (Array.isArray(rawItems) ? rawItems : [])
    .filter((rawItem) => videoIdOf(rawItem) !== null)
    .slice(0, MAX_RESULTS);

/**
 * @param {string} term the visitor's search term, sent as given. Validating it
 *   (R1.2) belongs to the route (T4); the service neither rejects nor invents
 *   a term, and URLSearchParams encodes whatever arrives.
 * @param {{fetch?: Function, logger?: object}} [options] see PUBLIC INTERFACE.
 * @returns {Promise<object[]>} at most MAX_RESULTS normalized videos (R1.1).
 * @throws {UpstreamError} for every provider failure and the 5 s timeout (R3.1).
 * @throws {ConfigurationError} when no key is configured — a configuration
 *   fault (R4.2), not an upstream one, so it is not disguised as one; no
 *   request is attempted, because a blank credential is not one.
 */
export async function searchVideos(term, options = {}) {
  const { youtubeApiKey } = loadConfig();
  const deadline = startDeadline();
  const ctx = {
    apiKey: youtubeApiKey,
    fetchImpl: options.fetch ?? globalThis.fetch,
    logger: options.logger ?? console,
    signal: deadline.signal,
  };
  try {
    const found = await getJson(ctx, 'search.list', SEARCH_ENDPOINT, {
      part: 'snippet',
      type: 'video',
      maxResults: String(MAX_RESULTS),
      q: String(term ?? ''),
    });
    const items = searchableItems(found?.items);
    // No videos means no statistics to ask for: videos.list with a blank id is
    // a request the provider would reject, and R3.2's empty state is not a
    // failure. One call, one empty page.
    if (items.length === 0) return [];
    const stats = await getJson(ctx, 'videos.list', VIDEOS_ENDPOINT, {
      part: 'statistics',
      id: items.map(videoIdOf).join(','),
    });
    return normalizeVideos(items, statisticsById(stats?.items));
  } finally {
    deadline.cancel();
  }
}
