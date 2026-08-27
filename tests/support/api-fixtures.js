// Shared fixtures for T7's two suites — tests/api.test.js (the request and the
// answers) and tests/api.timeout.test.js (the 5 s ceiling and the failure
// shape). Split out under constitution P6 rather than duplicated: one file per
// responsibility, all of them under 500 lines, and one definition of what the
// proxy really answers so the two suites cannot drift apart.
//
// This module is NOT a suite: vitest.config.js collects `tests/**/*.test.js`,
// which this name does not match, so it contributes no test and no assertion.
// It contains no assertion for that reason.
import { vi } from 'vitest';

/**
 * R3.1's ceiling ("times out (over 5 s)"), pinned from the REQUIREMENT rather
 * than imported from the module under test, so that moving the
 * implementation's timer reds the suites instead of moving both sides
 * together. T3a pins the server's budget the same way; design.md ADR-8 is why
 * the two numbers are equal.
 */
export const TIMEOUT_MS = 5000;

/** The one endpoint the browser calls (contracts/backend-api.openapi.yaml). */
export const ENDPOINT_PATH = '/api/videos';

export const TERM = 'spec-driven development';

// Clearly synthetic stand-ins, never credentials, in the style T3a and T6a
// use: distinctive enough that a substring search for them means something,
// shaped unlike any real key, and free of digits so a "leaks no number" check
// stays about numbers.
export const DETAIL_MARKER = 'fx-api-upstream-detail-marker';
export const KEY_MARKER = 'fixture-api-key-not-a-real-credential';

/** design.md § Data model — what the proxy's 200 carries, already normalized. */
const video = (n) => ({
  id: `vid-${n}`,
  title: `Video ${n}`,
  channelTitle: `Channel ${n}`,
  publishedAt: `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`,
  thumbnailUrl: `https://i.example.test/${n}.jpg`,
  viewCount: n * 10,
  url: `https://www.youtube.com/watch?v=vid-${n}`,
});

/** R1.1's ceiling of twelve, with one item carrying the data model's unknowns. */
export const TWELVE = [...Array(12)].map((_, index) => video(index + 1));
TWELVE[3] = { ...TWELVE[3], viewCount: null, publishedAt: '', thumbnailUrl: '' };

/**
 * Every non-2xx the ASSEMBLED app can answer with (design.md ADR-10, and
 * tests/server.app.test.js, which pins that these are what it really sends).
 * The messages are the proxy's developer-facing diagnostics; api.js must never
 * read one, so nothing asserts their content — they are here to be ignored,
 * visibly.
 */
export const ENVELOPES = {
  '400 invalid_query': [400, { error: 'invalid_query', message: 'Query parameter "q" is invalid.' }],
  '502 upstream_error': [502, { error: 'upstream_error', message: 'The upstream video request could not be completed.' }],
  '404 not_found': [404, { error: 'not_found', message: 'No resource is served at this path.' }],
  '500 internal_error': [500, { error: 'internal_error', message: 'The request could not be completed.' }],
};

/** A minimal Response, the shape the browser's fetch resolves with. */
export const response = (body, { status = 200, statusText = 'OK', json } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText,
  json: json ?? vi.fn(async () => body),
});

/** Installs `impl` as the global fetch for one test and returns the spy. */
export const useFetch = (impl) => {
  const spy = vi.fn(impl);
  vi.stubGlobal('fetch', spy);
  return spy;
};

/** A fetch that answers every request with one response. */
export const answering = (body, init) => useFetch(async () => response(body, init));

/** A fetch that never answers — the case the deadline exists for. */
export const silent = () => useFetch(() => new Promise(() => {}));

/**
 * Installs a global fetch that throws, so a request escaping a test's own stub
 * fails loudly instead of dialling out. NOTHING IN T7 TOUCHES THE NETWORK.
 */
export const forbidNetwork = () => {
  vi.stubGlobal('fetch', vi.fn(() => {
    throw new Error('live network access is forbidden in this suite (T7)');
  }));
};

/** The (url, init) pairs a fetch stub was called with, urls parsed. */
export const requests = (fetchImpl) =>
  fetchImpl.mock.calls.map(([input, init]) => ({
    url: new URL(String(input), 'https://app.test'),
    init,
  }));

export const asText = (value) => {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name} ${value.message} ${value.stack ?? ''}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/**
 * Everything an error could hand a caller — message, code, stack and every own
 * property — as one searchable string. For "carries no detail" checks.
 */
export const errorSurface = (error) => [
  asText(error),
  String(error),
  error?.code ?? '',
  JSON.stringify(error, Object.getOwnPropertyNames(error ?? {})),
].join('\n');

/**
 * What an error SAYS: its name, its message and its code. Separate from
 * errorSurface because a JavaScript stack always carries line and column
 * numbers, so "says no number" is a claim about the wording — exactly as T6a
 * makes that claim about a response body and not about the logged Error.
 */
export const spoken = (error) => `${error?.name} ${error?.message} ${error?.code}`;

/** Returns `promise`'s rejection, failing loudly if it resolves instead. */
export const caught = async (promise) =>
  promise.then(
    (value) => {
      throw new Error(`expected a rejection, got ${asText(value)}`);
    },
    (error) => error,
  );
