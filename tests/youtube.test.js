// Task T3 (specs/001-youtube-dashboard/tasks.md) — normalization contract.
//
// R2.1: "The system SHALL display, for each result: thumbnail, title, channel
//        name, publish date, and view count."
// R2.3: "IF a result is missing statistics, THEN the card SHALL render with the
//        label 'stats unavailable' in place of the view count."
//
// T3 owns only the *data* half of those requirements: server/services/youtube.js
// turning raw YouTube Data API v3 items (search.list + videos.list) into
// design.md § Data model, and nothing else. The "stats unavailable" LABEL is UI
// copy and belongs to tasks.md T8; this suite asserts the distinction — a
// result with no statistics normalizes to `viewCount: null`, never to 0, never
// to undefined, never to a rendered string.
//
// Deliberately NOT tested here (other tasks own them, and no assertion below
// may red when they land): the provider HTTP calls and UpstreamError (T3a), the
// route and its 400/502 mapping (T4-T6), the bootstrap (T6a), any rendering
// (T7-T10). Nothing in this file touches the network.
//
// Source of truth for the output shape is
// specs/001-youtube-dashboard/contracts/backend-api.openapi.yaml: id, title,
// channelTitle, publishedAt, thumbnailUrl and url are required; viewCount is
// integer-or-null; the array holds at most 12 items (R1.1).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_RESULTS, normalizeVideo, normalizeVideos, statisticsById, videoIdOf,
} from '../server/services/youtube.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));

// Synthetic recordings of the two provider calls design.md § Architecture
// names. See the fixture files: fx-video-05 has statistics without a viewCount,
// fx-video-09 has no statistics object, fx-video-11 is missing from the
// videos.list response entirely, and the response order differs from the search
// order so an index-based join cannot pass.
const SEARCH = fixture('youtube.search.list.json');
const VIDEOS = fixture('youtube.videos.list.json');

/** Every key the contract allows on a normalized video, sorted. */
const MODEL_KEYS = [
  'channelTitle', 'id', 'publishedAt', 'thumbnailUrl', 'title', 'url', 'viewCount',
];

const THUMB_SIZES = { default: 120, medium: 320, high: 480, standard: 640, maxres: 1280 };
const thumb = (id, name) => ({
  url: `https://i.ytimg.com/vi/${id}/${name}.jpg`,
  width: THUMB_SIZES[name],
  height: Math.round((THUMB_SIZES[name] * 9) / 16),
});

/** A minimal well-formed search.list item; `snippet` fields are overridable. */
const searchItem = (snippet = {}, id = 'fx-video-01') => ({
  kind: 'youtube#searchResult',
  etag: `fx-etag-${id}`,
  id: { kind: 'youtube#video', videoId: id },
  snippet: {
    publishedAt: '2024-01-15T09:12:00Z',
    title: 'Inline fixture title',
    channelTitle: 'Inline fixture channel',
    description: 'Inline fixture description.',
    thumbnails: { default: thumb(id, 'default') },
    liveBroadcastContent: 'none',
    ...snippet,
  },
});

/** The single normalized video for one raw item — fails loudly if it was dropped. */
const oneOf = (item, stats) => {
  const [video, ...rest] = normalizeVideos([item], stats);
  expect(rest).toEqual([]);
  expect(video).toBeDefined();
  return video;
};

const idsOf = (videos) => videos.map((video) => video.id);

/** Bulk items with distinct 11-character ids, for the R1.1 cap. */
const bulkItems = (count) =>
  Array.from({ length: count }, (_, i) =>
    searchItem({ title: `Bulk item ${i}` }, `fx-bulk-${String(i).padStart(3, '0')}`),
  );

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
};

describe('T3 normalized videos conform to the OpenAPI contract (R2.1)', () => {
  const videos = normalizeVideos(SEARCH.items, statisticsById(VIDEOS.items));

  it('returns one video per search result, in provider order', () => {
    expect(idsOf(videos)).toEqual(SEARCH.items.map((item) => item.id.videoId));
  });

  it('exposes exactly the data model keys on every video — no more, no fewer', () => {
    expect(videos.length).toBeGreaterThan(0);
    for (const video of videos) expect(Object.keys(video).sort()).toEqual(MODEL_KEYS);
  });

  it('types every required field as the contract declares it', () => {
    for (const video of videos) {
      expect(typeof video.id).toBe('string');
      expect(video.id.length).toBeGreaterThan(0);
      expect(typeof video.title).toBe('string');
      expect(typeof video.channelTitle).toBe('string');
      expect(typeof video.publishedAt).toBe('string');
      expect(Number.isFinite(Date.parse(video.publishedAt))).toBe(true);
      expect(video.thumbnailUrl).toMatch(/^https:\/\//);
      expect(video.url).toMatch(/^https:\/\//);
    }
  });

  it('types viewCount as an integer or null — never a numeric string (R2.3)', () => {
    for (const video of videos) {
      if (video.viewCount === null) continue;
      expect(typeof video.viewCount).toBe('number');
      expect(Number.isInteger(video.viewCount)).toBe(true);
    }
    // The fixture really does exercise both branches, so neither is vacuous.
    expect(videos.filter((v) => v.viewCount === null).length).toBeGreaterThan(0);
    expect(videos.filter((v) => typeof v.viewCount === 'number').length).toBeGreaterThan(0);
  });

  it('maps a well-formed item to exactly the expected values', () => {
    expect(videos[0]).toEqual({
      id: 'fx-video-01',
      title: 'Spec-driven development in 10 minutes',
      channelTitle: 'Fixture Channel One',
      publishedAt: '2024-01-15T09:12:00Z',
      thumbnailUrl: 'https://i.ytimg.com/vi/fx-video-01/high.jpg',
      viewCount: 1443160,
      url: 'https://www.youtube.com/watch?v=fx-video-01',
    });
  });

  it('preserves a non-Latin title and channel verbatim (edge case: non-Latin scripts)', () => {
    const video = videos.find((v) => v.id === 'fx-video-03');
    expect(video.title).toBe('スペック駆動開発 入門');
    expect(video.channelTitle).toBe('フィクスチャ チャンネル');
  });

  it('joins statistics by id, not by position in the videos.list response', () => {
    // The fixture returns statistics in a shuffled order; an index-based join
    // would hand fx-video-01 the counts of fx-video-03 and vice versa.
    const byId = Object.fromEntries(videos.map((v) => [v.id, v.viewCount]));
    expect(byId['fx-video-01']).toBe(1443160);
    expect(byId['fx-video-03']).toBe(87421);
    expect(byId['fx-video-12']).toBe(12);
  });

  it('leaks no raw provider field into the browser-bound payload (P5: response is data)', () => {
    const serialized = JSON.stringify(videos);
    for (const leak of [
      'etag', 'kind', 'description', 'channelId', 'likeCount', 'favoriteCount',
      'commentCount', 'liveBroadcastContent', 'publishTime', 'categoryId',
      'nextPageToken', 'Synthetic fixture description',
    ]) {
      expect(serialized).not.toContain(leak);
    }
  });

  it('does not mutate the raw provider payload', () => {
    const before = JSON.stringify(SEARCH) + JSON.stringify(VIDEOS);
    const frozen = deepFreeze(JSON.parse(JSON.stringify(SEARCH)));
    expect(() => normalizeVideos(frozen.items, statisticsById(VIDEOS.items))).not.toThrow();
    expect(JSON.stringify(SEARCH) + JSON.stringify(VIDEOS)).toBe(before);
  });
});

describe('T3 missing statistics normalize to null, not to a label (R2.3)', () => {
  const videos = normalizeVideos(SEARCH.items, statisticsById(VIDEOS.items));
  const withoutStats = () => videos.find((v) => v.id === 'fx-video-09');

  it('yields null when the item has no statistics object at all', () => {
    expect(withoutStats().viewCount).toBeNull();
  });

  it('yields null when statistics exist but carry no viewCount', () => {
    expect(videos.find((v) => v.id === 'fx-video-05').viewCount).toBeNull();
  });

  it('yields null when the statistics call returned no row for the id', () => {
    expect(videos.find((v) => v.id === 'fx-video-11').viewCount).toBeNull();
  });

  it('is null and not 0 — a zero-view video is a different fact', () => {
    expect(withoutStats().viewCount).not.toBe(0);
    // ...and a real "0" count must survive as 0 rather than collapse to null,
    // which is what a truthiness check (`Number(x) || null`) would do.
    expect(videos.find((v) => v.id === 'fx-video-02').viewCount).toBe(0);
  });

  it('is null and not undefined — the key must survive JSON serialization', () => {
    const video = withoutStats();
    expect('viewCount' in video).toBe(true);
    expect(video.viewCount).not.toBeUndefined();
    expect(JSON.parse(JSON.stringify(video))).toHaveProperty('viewCount', null);
    expect(Object.keys(JSON.parse(JSON.stringify(video))).sort()).toEqual(MODEL_KEYS);
  });

  it('is null and not the UI label — copy is T8’s job, not the service’s', () => {
    expect(withoutStats().viewCount).not.toBe('stats unavailable');
    expect(JSON.stringify(videos).toLowerCase()).not.toContain('unavailable');
  });

  it('leaves every other field of a statistics-less result fully populated (R2.1)', () => {
    const video = withoutStats();
    expect(video.title).toBe('A short clip with statistics hidden');
    expect(video.channelTitle).toBe('Fixture Channel Four');
    expect(video.publishedAt).toBe('2024-07-07T19:40:27Z');
    expect(video.thumbnailUrl).toBe('https://i.ytimg.com/vi/fx-video-09/medium.jpg');
    expect(video.url).toBe('https://www.youtube.com/watch?v=fx-video-09');
  });
});

describe('T3 viewCount parsing (contract: integer or null)', () => {
  // The provider sends statistics.viewCount as a *string*. Anything that is not
  // a whole, non-negative, exactly representable count is unknown, i.e. null.
  it.each([
    ['a digit string', { viewCount: '1443160' }, 1443160],
    ['the string "0"', { viewCount: '0' }, 0],
    ['a string with stray whitespace', { viewCount: ' 42 ' }, 42],
    ['a JSON number', { viewCount: 1443160 }, 1443160],
    ['a large but exact count', { viewCount: '9007199254' }, 9007199254],
    ['no viewCount key', { likeCount: '410' }, null],
    ['an empty statistics object', {}, null],
    ['an empty string', { viewCount: '' }, null],
    ['whitespace only', { viewCount: '   ' }, null],
    ['non-numeric text', { viewCount: 'many' }, null],
    ['a partly numeric string', { viewCount: '12abc' }, null],
    ['a negative count', { viewCount: '-5' }, null],
    ['a fractional count', { viewCount: '1.5' }, null],
    ['null', { viewCount: null }, null],
    ['a count past Number.MAX_SAFE_INTEGER', { viewCount: '9007199254740993' }, null],
  ])('reads %s as %j', (_label, statistics, expected) => {
    const video = oneOf({ ...searchItem(), statistics });
    expect(video.viewCount).toBe(expected);
    if (expected !== null) expect(Number.isInteger(video.viewCount)).toBe(true);
  });

  it('takes statistics carried on the item itself (videos.list shape)', () => {
    const video = oneOf({ ...searchItem(), statistics: { viewCount: '77' } });
    expect(video.viewCount).toBe(77);
  });

  it('takes statistics from a Map keyed by video id', () => {
    const stats = new Map([['fx-video-01', { viewCount: '88' }]]);
    expect(oneOf(searchItem(), stats).viewCount).toBe(88);
    expect(oneOf(searchItem({}, 'fx-video-99'), stats).viewCount).toBeNull();
  });

  it('takes statistics from a plain object keyed by video id', () => {
    const video = oneOf(searchItem(), { 'fx-video-01': { viewCount: '99' } });
    expect(video.viewCount).toBe(99);
  });

  it('accepts a per-item statistics override on normalizeVideo', () => {
    expect(normalizeVideo(searchItem(), { viewCount: '5' }).viewCount).toBe(5);
  });
});

describe('T3 statisticsById() builds the join table T3a will feed it', () => {
  const table = statisticsById(VIDEOS.items);

  it('keys the raw statistics object by video id', () => {
    const raw = VIDEOS.items.find((i) => i.id === 'fx-video-01').statistics;
    expect(table.get('fx-video-01')).toEqual(raw);
    expect(table.get('fx-video-01').viewCount).toBe('1443160');
  });

  it('omits items the provider returned without statistics', () => {
    expect(table.has('fx-video-09')).toBe(false);
    expect(table.has('fx-video-11')).toBe(false); // never returned at all
    expect(table.size).toBe(VIDEOS.items.length - 1);
  });

  it('returns an empty table for a missing or empty item list', () => {
    expect(statisticsById([]).size).toBe(0);
    expect(statisticsById(undefined).size).toBe(0);
  });
});

describe('T3 thumbnail selection (R2.1: each card shows a thumbnail)', () => {
  const thumbnailsOf = (names, id = 'fx-video-01') =>
    Object.fromEntries(names.map((name) => [name, thumb(id, name)]));

  it.each([
    ['several sizes are offered', ['default', 'medium', 'high'], 'high'],
    ['every size is offered', ['default', 'medium', 'high', 'standard', 'maxres'], 'maxres'],
    ['the largest is listed first', ['maxres', 'high', 'default'], 'maxres'],
    ['the largest is listed last', ['default', 'maxres'], 'maxres'],
    ['only one size is offered', ['default'], 'default'],
    ['only a mid size is offered', ['medium'], 'medium'],
  ])('picks the widest image when %s', (_label, names, expected) => {
    const video = oneOf(searchItem({ thumbnails: thumbnailsOf(names) }));
    expect(video.thumbnailUrl).toBe(`https://i.ytimg.com/vi/fx-video-01/${expected}.jpg`);
  });

  it('falls back to the documented size order when widths are absent', () => {
    const thumbnails = {
      default: { url: 'https://i.ytimg.com/vi/fx-video-01/default.jpg' },
      high: { url: 'https://i.ytimg.com/vi/fx-video-01/high.jpg' },
    };
    expect(oneOf(searchItem({ thumbnails })).thumbnailUrl).toBe(
      'https://i.ytimg.com/vi/fx-video-01/high.jpg',
    );
  });

  it('ignores an entry whose url is missing or unusable', () => {
    const thumbnails = {
      default: thumb('fx-video-01', 'default'),
      maxres: { width: 1280, height: 720 }, // announced, no url
      standard: { url: '   ', width: 640 },
    };
    expect(oneOf(searchItem({ thumbnails })).thumbnailUrl).toBe(
      'https://i.ytimg.com/vi/fx-video-01/default.jpg',
    );
  });

  it.each([
    ['thumbnails are absent', undefined],
    ['thumbnails is an empty object', {}],
    ['thumbnails is not an object', 'https://i.ytimg.com/vi/fx-video-01/high.jpg'],
  ])('yields an empty string, without crashing, when %s', (_label, thumbnails) => {
    const video = oneOf(searchItem({ thumbnails }));
    expect(video.thumbnailUrl).toBe('');
    expect(Object.keys(video).sort()).toEqual(MODEL_KEYS);
  });
});

describe('T3 text fields survive missing or blank provider data (R2.1)', () => {
  it.each([
    ['title', 'title'],
    ['channel name', 'channelTitle'],
  ])('normalizes a %s the provider left unusable to an empty string', (_label, field) => {
    for (const raw of [undefined, null, '', '   ', '\n\t', 42, { text: 'x' }]) {
      const video = oneOf(searchItem({ [field]: raw }));
      expect(video[field]).toBe('');
      expect(Object.keys(video).sort()).toEqual(MODEL_KEYS);
    }
  });

  it.each([
    ['title', 'title'],
    ['channel name', 'channelTitle'],
  ])('trims surrounding whitespace but keeps the %s text itself', (_label, field) => {
    expect(oneOf(searchItem({ [field]: '  Padded value  ' }))[field]).toBe('Padded value');
  });

  it('invents no placeholder copy for a blank title (labels belong to T8)', () => {
    const video = oneOf(searchItem({ title: '', channelTitle: '' }));
    expect(video.title).toBe('');
    expect(video.channelTitle).toBe('');
    expect(JSON.stringify(video)).not.toMatch(/untitled|unknown|unavailable/i);
  });

  it('normalizes a snippet that is missing entirely without crashing', () => {
    const video = oneOf({ id: { kind: 'youtube#video', videoId: 'fx-video-01' } });
    expect(Object.keys(video).sort()).toEqual(MODEL_KEYS);
    expect(video.title).toBe('');
    expect(video.channelTitle).toBe('');
    expect(video.publishedAt).toBe('');
    expect(video.thumbnailUrl).toBe('');
    expect(video.viewCount).toBeNull();
    expect(video.url).toBe('https://www.youtube.com/watch?v=fx-video-01');
  });

  it('passes the publish date through verbatim, and blanks an unusable one', () => {
    expect(oneOf(searchItem({ publishedAt: '2024-02-03T17:45:31Z' })).publishedAt)
      .toBe('2024-02-03T17:45:31Z');
    expect(oneOf(searchItem({ publishedAt: undefined })).publishedAt).toBe('');
    expect(oneOf(searchItem({ publishedAt: 1707000000000 })).publishedAt).toBe('');
  });
});

describe('T3 watch url (the link target R2.2/T10 will open)', () => {
  it.each([
    ['a plain video id', 'fx-video-01'],
    ['an id with query metacharacters', 'a b&c=d?e'],
    ['an id with a hash', 'abc#fragment'],
    ['an id with a slash', 'a/b/c'],
    ['a non-Latin id', 'ビデオ-01'],
    ['an id with a plus and percent', 'a+b%20c'],
  ])('builds a watch url that round-trips %s', (_label, id) => {
    const url = new URL(oneOf(searchItem({}, id)).url);
    expect(url.protocol).toBe('https:');
    expect(url.host).toBe('www.youtube.com');
    expect(url.pathname).toBe('/watch');
    // Exactly one parameter: naive concatenation of an id containing "&" or "?"
    // would smuggle extra parameters (or a fragment) into the link.
    expect([...url.searchParams.keys()]).toEqual(['v']);
    expect(url.searchParams.get('v')).toBe(id);
    expect(url.hash).toBe('');
  });
});

describe('T3 result list shape (R1.1: up to 12 results)', () => {
  it('caps the list at the contract maximum of 12', () => {
    expect(MAX_RESULTS).toBe(12);
    const videos = normalizeVideos(bulkItems(MAX_RESULTS + 3));
    expect(videos).toHaveLength(MAX_RESULTS);
    expect(idsOf(videos)).toEqual(idsOf(normalizeVideos(bulkItems(MAX_RESULTS))));
  });

  it('returns fewer than the cap when the provider returns fewer', () => {
    expect(normalizeVideos(bulkItems(3))).toHaveLength(3);
    expect(normalizeVideos(bulkItems(1))).toHaveLength(1);
    expect(normalizeVideos(bulkItems(MAX_RESULTS))).toHaveLength(MAX_RESULTS);
  });

  it('returns an empty array for an empty or unusable item list (R3.2 is the UI’s job)', () => {
    for (const raw of [[], undefined, null, 'items', 42, { items: bulkItems(3) }]) {
      expect(normalizeVideos(raw)).toEqual([]);
    }
  });

  it('drops unusable entries before applying the cap, never instead of an item', () => {
    // 2 junk entries in front of a full page: capping first would keep only 10
    // real videos and silently shrink the page below the provider's answer.
    const items = [null, { kind: 'youtube#searchResult' }, ...bulkItems(MAX_RESULTS)];
    const videos = normalizeVideos(items);
    expect(videos).toHaveLength(MAX_RESULTS);
    expect(idsOf(videos)).toEqual(idsOf(normalizeVideos(bulkItems(MAX_RESULTS))));
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'fx-video-01'],
    ['a number', 42],
    ['an item with no id', { snippet: { title: 'No id' } }],
    ['an item with a blank id', { id: { videoId: '  ' }, snippet: {} }],
    ['a channel search result', { id: { kind: 'youtube#channel', channelId: 'UCfx01' } }],
  ])('drops %s rather than emitting a video that cannot be opened', (_label, entry) => {
    expect(normalizeVideos([entry])).toEqual([]);
    expect(normalizeVideo(entry)).toBeNull();
  });
});

describe('T3 videoIdOf() (the join key T3a needs for videos.list)', () => {
  it.each([
    ['a search.list item', { id: { kind: 'youtube#video', videoId: 'fx-video-07' } }, 'fx-video-07'],
    ['a videos.list item', { id: 'fx-video-08' }, 'fx-video-08'],
    ['a padded id', { id: '  fx-video-09  ' }, 'fx-video-09'],
  ])('reads the video id from %s', (_label, item, expected) => {
    expect(videoIdOf(item)).toBe(expected);
  });

  it.each([
    ['a channel result', { id: { kind: 'youtube#channel', channelId: 'UCfx01' } }],
    ['a playlist result', { id: { kind: 'youtube#playlist', playlistId: 'PLfx01' } }],
    ['an item with no id', { snippet: {} }],
    ['a blank id', { id: '   ' }],
    ['a non-object', 'fx-video-01'],
    ['null', null],
  ])('returns null for %s', (_label, item) => {
    expect(videoIdOf(item)).toBeNull();
  });

  it('lists exactly the ids of the recorded search response, in order', () => {
    expect(SEARCH.items.map(videoIdOf)).toEqual([
      'fx-video-01', 'fx-video-02', 'fx-video-03', 'fx-video-04',
      'fx-video-05', 'fx-video-06', 'fx-video-07', 'fx-video-08',
      'fx-video-09', 'fx-video-10', 'fx-video-11', 'fx-video-12',
    ]);
  });
});
