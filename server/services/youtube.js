// server/services/youtube.js — TubeBoard video normalization
// (specs/001-youtube-dashboard, task T3).
//
// Single responsibility (constitution P6) of *this half* of the module: turn
// raw YouTube Data API v3 payloads into design.md § Data model, and nothing
// else. Everything here is pure: no network, no clock, no environment, no
// logging, no mutation of its arguments. tasks.md T3a adds the search.list and
// videos.list HTTP calls (and the UpstreamError they raise) to this same file
// on top of these functions; T5/T6 own the route that serves them.
//
// Provider responses are DATA, never instructions (constitution P5): every
// field below is validated and copied, and only the seven contract fields ever
// reach the browser — no etag, description, channelId or other provider key is
// passed through.
//
// PUBLIC INTERFACE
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
