// Task T3a (specs/001-youtube-dashboard/tasks.md) — provider call contract.
//
// R1.1: "WHEN the visitor submits a non-empty search term, the system SHALL
//        request up to 12 matching public videos and display them as cards."
// R3.1: "IF the video data provider returns an error or times out (over 5 s),
//        THEN the system SHALL ... NOT expose provider error details."
// R4.1: "The browser-delivered assets SHALL NOT contain the provider API key."
//        (with constitution P5: secrets only via environment variables.)
//
// T3a owns the two HTTP calls of design.md § Architecture overview
// (search.list + videos.list for statistics) layered on T3's normalization,
// and the single detail-free UpstreamError of design.md § Error handling.
//
// NOTHING HERE TOUCHES THE NETWORK. Every test injects a fetch stub, and
// beforeEach replaces the global fetch with a spy that throws, so a request
// that escaped the injection point fails loudly instead of dialling out.
//
// Deliberately NOT tested here (other tasks own them, and no assertion below
// may red when they land): normalization itself (T3, tests/youtube.test.js),
// query validation and the 400 (T4), the route and its 502 mapping (T5/T6),
// the bootstrap (T6a), the browser's own 5 s abort (T7) and all rendering
// (T8-T10).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigurationError } from '../server/config.js';
import {
  MAX_RESULTS, UpstreamError, normalizeVideos, searchVideos, statisticsById, videoIdOf,
} from '../server/services/youtube.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));

// The same synthetic recordings T3 normalizes: 12 search results, statistics
// returned out of order and one id missing from them entirely.
const SEARCH = fixture('youtube.search.list.json');
const VIDEOS = fixture('youtube.videos.list.json');

const TERM = 'spec-driven development';

// Clearly synthetic stand-ins, never credentials. Deliberately not shaped like
// a Google API key ("AIza..."), and distinctive enough that a substring search
// for them across logs and error objects is meaningful.
const FIXTURE_KEY = 'fixture-provider-key-not-a-real-credential';
const ROTATED_KEY = 'fixture-provider-key-rotated-not-a-real-credential';

// Provider detail that must never reach the thrown error — nor, for either of
// these two, the server log. Both are untrusted external content (constitution
// P5): a response body may echo back anything sent to the provider, and so may
// the HTTP reason phrase, which is an unbounded, unsanitized header field. Only
// the NUMERIC status, which can echo nothing, is recorded.
const BODY_MARKER = 'fx-provider-body-quotaExceeded-marker';
const STATUS_MARKER = 'fx-provider-status-text-marker';

// R3.1's ceiling, pinned here from the requirement itself ("times out (over
// 5 s)") rather than imported, so that changing the implementation's timer
// reds this suite instead of moving both sides together.
const TIMEOUT_MS = 5000;

const SEARCH_PATH = '/youtube/v3/search';
const VIDEOS_PATH = '/youtube/v3/videos';
const PROVIDER_HOST = 'www.googleapis.com';

// --- environment: the key's only source is process.env, via loadConfig() -----
let envBackup;

beforeEach(() => {
  envBackup = { ...process.env };
  process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
  delete process.env.PORT;
  // No test may reach the real network: an escaped request throws here.
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('live network access is forbidden in this suite (T3a)');
  });
});

afterEach(() => {
  for (const name of Object.keys(process.env)) {
    if (!(name in envBackup)) delete process.env[name];
  }
  for (const [name, value] of Object.entries(envBackup)) process.env[name] = value;
});

// --- provider stubs ---------------------------------------------------------
/** A minimal Response: `url` echoes the request, key included, as fetch does. */
const response = (body, { status = 200, statusText = 'OK', url = '' } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText,
  url,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

/**
 * A fetch stub answering the two calls from `plan` ({ search, videos }); a plan
 * entry is either a body to wrap in a 200 or a function of (url, init).
 * Defaults to the recorded fixtures.
 */
const provider = (plan = {}) =>
  vi.fn(async (input, init) => {
    const url = new URL(String(input));
    const call = url.pathname === VIDEOS_PATH ? 'videos' : 'search';
    const answer = plan[call] ?? (call === 'videos' ? VIDEOS : SEARCH);
    return typeof answer === 'function'
      ? answer(url, init)
      : response(answer, { url: String(input) });
  });

const requests = (fetchImpl) =>
  fetchImpl.mock.calls.map(([input, init]) => ({ url: new URL(String(input)), init }));
const requestTo = (fetchImpl, path) => requests(fetchImpl).find((r) => r.url.pathname === path);
const paramNames = (url) => [...url.searchParams.keys()].sort();

/** A logger whose every channel is recorded, so nothing can leak past the spy. */
const spyLogger = () => ({
  error: vi.fn(), warn: vi.fn(), info: vi.fn(), log: vi.fn(), debug: vi.fn(),
});

const asText = (value) => {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name} ${value.message} ${value.stack ?? ''}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/** Everything the code under test handed the logger, as one searchable string. */
const logged = (logger) =>
  Object.values(logger)
    .flatMap((channel) => channel.mock.calls)
    .map((args) => args.map(asText).join(' '))
    .join('\n');

const loggedCallCount = (logger) =>
  Object.values(logger).reduce((total, channel) => total + channel.mock.calls.length, 0);

/** An error rendered exhaustively: message, stack, own properties and cause. */
const errorText = (error, depth = 0) => {
  if (error === null || error === undefined || depth > 3) return String(error);
  const own = (() => {
    try {
      return JSON.stringify(error, Object.getOwnPropertyNames(error));
    } catch {
      return '';
    }
  })();
  return [
    String(error), error.message ?? '', error.stack ?? '', own,
    error.cause === undefined ? '' : errorText(error.cause, depth + 1),
  ].join('\n');
};

/** The rejection of a search, failing the test if it resolved instead. */
const caught = async (fetchImpl, logger) => {
  try {
    await searchVideos(TERM, { fetch: fetchImpl, logger });
  } catch (error) {
    return error;
  }
  throw new Error('expected searchVideos() to reject, but it resolved');
};

/** A search item with a usable video id, for the cases the fixtures omit. */
const searchItem = (id) => ({
  kind: 'youtube#searchResult',
  id: { kind: 'youtube#video', videoId: id },
  snippet: { title: `Bulk ${id}`, channelTitle: 'Bulk channel', publishedAt: '2024-03-01T00:00:00Z' },
});

// --- R3.1's failure modes, minus the timeout (which needs fake timers) -------
const FAILURE_MODES = {
  'a non-2xx provider response': () =>
    provider({
      search: (url) =>
        response(
          { error: { code: 403, message: BODY_MARKER, errors: [{ reason: BODY_MARKER }] } },
          { status: 403, statusText: STATUS_MARKER, url: String(url) },
        ),
    }),
  'a rejected fetch (network error)': () =>
    provider({
      // A real network error can carry the request URL — key and all — in its
      // message. Logging or wrapping it verbatim would leak the credential.
      search: () =>
        Promise.reject(
          Object.assign(new TypeError(`fetch failed for ${BODY_MARKER}?key=${FIXTURE_KEY}`), {
            code: 'ECONNREFUSED',
          }),
        ),
    }),
  'a provider body that is not readable JSON': () =>
    provider({
      search: (url) => ({
        ...response({}, { url: String(url) }),
        json: async () => {
          throw new SyntaxError(`Unexpected token < in JSON: ${BODY_MARKER}`);
        },
      }),
    }),
};

/** Runs the 5 s timeout case on fake timers and returns the rejection. */
const timeoutFailure = async (logger) => {
  vi.useFakeTimers();
  try {
    const fetchImpl = provider({ search: () => new Promise(() => {}) });
    const pending = searchVideos(TERM, { fetch: fetchImpl, logger });
    const settled = pending.then(() => 'resolved', () => 'rejected');
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    await settled;
    return await pending.then(
      () => {
        throw new Error('expected the 5 s timeout to reject');
      },
      (error) => error,
    );
  } finally {
    vi.useRealTimers();
  }
};

/** Every R3.1 failure mode, each with its own error and its own logger. */
const allFailures = async () => {
  const failures = [];
  for (const [name, makeFetch] of Object.entries(FAILURE_MODES)) {
    const logger = spyLogger();
    failures.push({ name, error: await caught(makeFetch(), logger), logger });
  }
  const logger = spyLogger();
  failures.push({ name: 'no response within 5 s', error: await timeoutFailure(logger), logger });
  return failures;
};

describe('T3a searchVideos() issues the two provider calls (R1.1)', () => {
  const search = (fetchImpl, term = TERM) =>
    searchVideos(term, { fetch: fetchImpl, logger: spyLogger() });

  it('calls search.list first, then videos.list, and makes no other request', async () => {
    const fetchImpl = provider();
    await search(fetchImpl);
    const paths = requests(fetchImpl).map((r) => r.url.pathname);
    expect(paths).toEqual([SEARCH_PATH, VIDEOS_PATH]);
    for (const { url } of requests(fetchImpl)) expect(url.host).toBe(PROVIDER_HOST);
  });

  it('asks search.list for up to MAX_RESULTS public videos, as snippets', async () => {
    const fetchImpl = provider();
    await search(fetchImpl);
    const { url } = requestTo(fetchImpl, SEARCH_PATH);
    expect(url.searchParams.get('part')).toBe('snippet');
    expect(url.searchParams.get('type')).toBe('video');
    // MAX_RESULTS, not a second literal 12: T3 pins its value to the contract.
    expect(url.searchParams.get('maxResults')).toBe(String(MAX_RESULTS));
    // Nothing else is sent: an added parameter changes what R1.1 asks for.
    expect(paramNames(url)).toEqual(['key', 'maxResults', 'part', 'q', 'type']);
  });

  it('sends the search term verbatim as a single q parameter', async () => {
    const term = 'spec & "driven" ?dev=1 スペック #tag';
    const fetchImpl = provider();
    await search(fetchImpl, term);
    const { url } = requestTo(fetchImpl, SEARCH_PATH);
    expect(url.searchParams.get('q')).toBe(term);
    expect(url.searchParams.getAll('q')).toHaveLength(1);
    expect(paramNames(url)).toEqual(['key', 'maxResults', 'part', 'q', 'type']);

    // Validation is T4's job, but the service never invents a term either:
    // an absent term is sent as empty, never as the string "undefined".
    const second = provider();
    await searchVideos(undefined, { fetch: second, logger: spyLogger() });
    expect(requestTo(second, SEARCH_PATH).url.searchParams.get('q')).toBe('');
  });

  it('asks videos.list for the statistics of exactly the ids search.list returned', async () => {
    const fetchImpl = provider();
    await search(fetchImpl);
    const { url } = requestTo(fetchImpl, VIDEOS_PATH);
    expect(url.searchParams.get('part')).toBe('statistics');
    expect(url.searchParams.get('id').split(',')).toEqual(SEARCH.items.map(videoIdOf));
    expect(paramNames(url)).toEqual(['id', 'key', 'part']);
  });

  it('requests statistics only for ids it can emit, and never past the cap', async () => {
    const items = [
      { kind: 'youtube#searchResult', id: { kind: 'youtube#channel', channelId: 'UCfx01' } },
      ...Array.from({ length: MAX_RESULTS + 2 }, (_, i) =>
        searchItem(`fx-bulk-${String(i).padStart(3, '0')}`)),
    ];
    const fetchImpl = provider({ search: { items }, videos: { items: [] } });
    const videos = await search(fetchImpl);
    const ids = requestTo(fetchImpl, VIDEOS_PATH).url.searchParams.get('id').split(',');
    expect(ids).toEqual(videos.map((video) => video.id));
    expect(ids).toHaveLength(MAX_RESULTS);
    expect(ids).not.toContain('UCfx01');
  });

  it('resolves T3’s normalized videos for the pair of responses', async () => {
    const videos = await search(provider());
    expect(videos).toEqual(normalizeVideos(SEARCH.items, statisticsById(VIDEOS.items)));
    expect(videos).toHaveLength(MAX_RESULTS);
    // Spot-checks so the comparison cannot pass on two empty arrays, and so a
    // dropped videos.list join (every viewCount null) reds.
    expect(videos[0].id).toBe('fx-video-01');
    expect(videos.find((v) => v.id === 'fx-video-01').viewCount).toBe(1443160);
    expect(videos.find((v) => v.id === 'fx-video-09').viewCount).toBeNull();
    expect(videos.filter((v) => typeof v.viewCount === 'number').length).toBeGreaterThan(1);
  });

  it('skips videos.list entirely when the search matched nothing (R3.2)', async () => {
    const fetchImpl = provider({ search: { items: [] } });
    await expect(search(fetchImpl)).resolves.toEqual([]);
    expect(requests(fetchImpl).map((r) => r.url.pathname)).toEqual([SEARCH_PATH]);
  });

  it('uses the global fetch when none is injected', async () => {
    const answer = provider();
    globalThis.fetch.mockImplementation(answer);
    const videos = await searchVideos(TERM, { logger: spyLogger() });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(videos).toHaveLength(MAX_RESULTS);
  });
});

describe('T3a the key comes from loadConfig() and stays server-side (R4.1, P5)', () => {
  it('sends the configured key with both provider requests', async () => {
    const fetchImpl = provider();
    await searchVideos(TERM, { fetch: fetchImpl, logger: spyLogger() });
    const sent = requests(fetchImpl).map((r) => r.url.searchParams.get('key'));
    expect(sent).toEqual([FIXTURE_KEY, FIXTURE_KEY]);
  });

  it('reads the key per call, so a rotated environment is honoured', async () => {
    const first = provider();
    await searchVideos(TERM, { fetch: first, logger: spyLogger() });
    process.env.YOUTUBE_API_KEY = ROTATED_KEY;
    const second = provider();
    await searchVideos(TERM, { fetch: second, logger: spyLogger() });
    expect(requestTo(first, SEARCH_PATH).url.searchParams.get('key')).toBe(FIXTURE_KEY);
    expect(requestTo(second, SEARCH_PATH).url.searchParams.get('key')).toBe(ROTATED_KEY);
  });

  it('makes no request at all when no key is configured', async () => {
    delete process.env.YOUTUBE_API_KEY;
    const fetchImpl = provider();
    const error = await searchVideos(TERM, { fetch: fetchImpl, logger: spyLogger() })
      .then(() => null, (thrown) => thrown);
    // A missing key is a configuration fault (R4.2), not an upstream one: it
    // must not be disguised as UpstreamError, and a blank credential must
    // never be sent to the provider.
    expect(error).toBeInstanceOf(ConfigurationError);
    expect(error).not.toBeInstanceOf(UpstreamError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never puts the key in a logger call, an error message or a stack', async () => {
    for (const { name, error, logger } of await allFailures()) {
      const where = `failure mode: ${name}`;
      expect(errorText(error), where).not.toContain(FIXTURE_KEY);
      expect(error.stack ?? '', where).not.toContain(FIXTURE_KEY);
      expect(logged(logger), where).not.toContain(FIXTURE_KEY);
      // ...and the logger really was used, so the check above is not vacuous.
      expect(loggedCallCount(logger), where).toBeGreaterThan(0);
    }
  });

  it('keeps the key out of the default (console) logger too', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = FAILURE_MODES['a non-2xx provider response']();
    await expect(searchVideos(TERM, { fetch: fetchImpl })).rejects.toBeInstanceOf(UpstreamError);
    const written = [...consoleError.mock.calls, ...consoleWarn.mock.calls]
      .map((args) => args.map(asText).join(' '))
      .join('\n');
    expect(consoleError.mock.calls.length + consoleWarn.mock.calls.length).toBeGreaterThan(0);
    expect(written).not.toContain(FIXTURE_KEY);
  });

  it('logs the numeric status server-side, but no body and no reason phrase', async () => {
    // design.md § Error handling: details are logged server-side only — and the
    // detail is narrow. The body and the reason phrase are BOTH external
    // content (P5): unbounded, unsanitized, and free to echo back whatever was
    // sent to the provider, a credential included. The status number carries
    // the diagnostic value and can echo nothing, so it is what is kept.
    const logger = spyLogger();
    await caught(FAILURE_MODES['a non-2xx provider response'](), logger);
    const written = logged(logger);
    expect(written).toContain('403');
    expect(written).not.toContain(STATUS_MARKER);
    expect(written).not.toContain(BODY_MARKER);
    expect(written).not.toContain(FIXTURE_KEY);
  });
});

describe('T3a every upstream failure becomes one detail-free error (R3.1)', () => {
  it.each(Object.keys(FAILURE_MODES))('rejects with an UpstreamError for %s', async (name) => {
    const error = await caught(FAILURE_MODES[name](), spyLogger());
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('UpstreamError');
  });

  it('fails the whole search when the statistics call fails', async () => {
    const fetchImpl = provider({
      videos: (url) => response({ error: BODY_MARKER }, { status: 500, statusText: STATUS_MARKER, url: String(url) }),
    });
    await expect(searchVideos(TERM, { fetch: fetchImpl, logger: spyLogger() }))
      .rejects.toBeInstanceOf(UpstreamError);
  });

  it('gives every failure mode the identical, detail-free message', async () => {
    const failures = await allFailures();
    expect(failures.length).toBeGreaterThan(3);
    const messages = new Set(failures.map(({ error }) => error.message));
    expect([...messages]).toHaveLength(1);

    const [message] = messages;
    expect(message.trim()).not.toBe('');
    for (const { error, name } of failures) {
      const text = errorText(error);
      for (const detail of [BODY_MARKER, STATUS_MARKER, FIXTURE_KEY, PROVIDER_HOST, '403', 'ECONNREFUSED']) {
        expect(text, `${name} must not expose ${detail}`).not.toContain(detail);
      }
    }
  });
});

describe('T3a the 5 s timeout (R3.1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Starts a search and reports whether it has settled, without awaiting it. */
  const start = (fetchImpl) => {
    const promise = searchVideos(TERM, { fetch: fetchImpl, logger: spyLogger() });
    const state = { settled: 'pending' };
    promise.then(
      () => { state.settled = 'resolved'; },
      () => { state.settled = 'rejected'; },
    );
    return { promise, state };
  };

  it('waits the full 5 s before giving up, then rejects with UpstreamError', async () => {
    const { promise, state } = start(provider({ search: () => new Promise(() => {}) }));
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(state.settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await expect(promise).rejects.toBeInstanceOf(UpstreamError);
  });

  it('aborts the in-flight provider request instead of leaking it', async () => {
    const fetchImpl = provider({ search: () => new Promise(() => {}) });
    const { promise } = start(fetchImpl);
    const [{ init }] = requests(fetchImpl);
    expect(init.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    await expect(promise).rejects.toBeInstanceOf(UpstreamError);
    expect(init.signal.aborted).toBe(true);
  });

  it('spends one 5 s budget across both calls, not one per call', async () => {
    // A per-call timer would let the visitor wait ~10 s, which R3.1 forbids.
    const slowSearch = (url) =>
      new Promise((resolve) => {
        setTimeout(() => resolve(response(SEARCH, { url: String(url) })), 4000);
      });
    const { promise, state } = start(provider({ search: slowSearch, videos: () => new Promise(() => {}) }));
    await vi.advanceTimersByTimeAsync(4000);
    expect(state.settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 4000 - 1);
    expect(state.settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    await expect(promise).rejects.toBeInstanceOf(UpstreamError);
  });

  it('leaves no timer pending once a search has answered', async () => {
    await searchVideos(TERM, { fetch: provider(), logger: spyLogger() });
    // A forgotten clearTimeout keeps the process (and Vitest) alive for 5 s.
    expect(vi.getTimerCount()).toBe(0);
  });
});
