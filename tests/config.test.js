// Task T2 (specs/001-youtube-dashboard/tasks.md) — configuration contract.
//
// R4.2: "IF the server starts without the required key configured, THEN it
// SHALL exit with a clear configuration error message."
// T2 owns the *refusal* half of R4.2: server/config.js must refuse to produce a
// configuration when YOUTUBE_API_KEY is not configured, and must say which
// variable is at fault without ever echoing a value (constitution P5). Turning
// that refusal into a non-zero process exit is tasks.md T6a (server/index.js)
// and is deliberately not tested here.
//
// design.md § Module layout: server/config.js "reads YOUTUBE_API_KEY and PORT
// from process.env only" — so every case below drives the module by mutating
// process.env, never by injecting a substitute environment object.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ConfigurationError, loadConfig } from '../server/config.js';

// Clearly synthetic stand-ins, never a credential. Deliberately not shaped like
// a Google API key ("AIza...") so no secret scanner can mistake this file for a
// leak, and distinctive enough that a substring search for them is meaningful.
const FIXTURE_KEY = 'fixture-key-not-a-real-credential';
const DECOY_ENV_VALUE = 'fixture-decoy-value-must-never-be-returned';
const DECOY_ENV_NAME = 'TUBEBOARD_T2_DECOY';

// The variables this module owns. Cleared before every test so a developer (or
// CI runner) whose ambient environment already exports one cannot change the
// outcome, and restored afterwards so nothing leaks into the rest of the suite.
const OWNED = ['YOUTUBE_API_KEY', 'PORT', DECOY_ENV_NAME];

let envBackup;

beforeEach(() => {
  envBackup = { ...process.env };
  for (const name of OWNED) delete process.env[name];
});

afterEach(() => {
  for (const name of Object.keys(process.env)) {
    if (!(name in envBackup)) delete process.env[name];
  }
  for (const [name, value] of Object.entries(envBackup)) process.env[name] = value;
});

/** Sets `name` to `value`, or unsets it when `value` is undefined. */
const setEnv = (name, value) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

/** The error `fn` threw. Fails the test (rather than returning undefined) if it did not. */
const thrownBy = (fn) => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected loadConfig() to throw, but it returned normally');
};

// Every shape of "no key configured". An empty or whitespace-only value is not
// a configured key: it would reach the provider as a blank credential and fail
// at request time instead of at startup, which is exactly what R4.2 forbids.
const BLANK_KEYS = [
  ['unset', undefined],
  ['an empty string', ''],
  ['spaces only', '   '],
  ['tabs and newlines only', '\t\n '],
];

describe('T2 config.js refuses to run without a key (R4.2)', () => {
  it.each(BLANK_KEYS)('throws a ConfigurationError when YOUTUBE_API_KEY is %s', (_label, value) => {
    setEnv('YOUTUBE_API_KEY', value);
    expect(() => loadConfig()).toThrow(ConfigurationError);
  });

  it.each(BLANK_KEYS)('names the missing variable and leaks no value when YOUTUBE_API_KEY is %s', (_label, value) => {
    setEnv('YOUTUBE_API_KEY', value);
    const error = thrownBy(() => loadConfig());

    // A real Error, so T6a can print error.message to stderr and exit.
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ConfigurationError');
    expect(error.variable).toBe('YOUTUBE_API_KEY');

    // "Clear ... message" (R4.2): it must say which variable is missing.
    expect(error.message).toContain('YOUTUBE_API_KEY');
    // ...and only that one — a message that blames every variable at once is
    // not clear, and would make the PORT diagnostics below indistinguishable.
    expect(error.message).not.toContain('PORT');

    // Constitution P5: no raw value is interpolated. A naive
    // `Invalid YOUTUBE_API_KEY: "${raw}"` would smuggle the configured bytes
    // (here: a tab and a newline) into a message T6a prints to stderr.
    expect(error.message.split('\n')).toHaveLength(1);
    expect(error.message).not.toContain('\t');
  });
});

describe('T2 config.js reads the key from process.env (design.md § Module layout)', () => {
  it('returns the configured key', () => {
    process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
    expect(loadConfig().youtubeApiKey).toBe(FIXTURE_KEY);
  });

  it('trims whitespace around the key (an exported variable may carry a stray newline)', () => {
    process.env.YOUTUBE_API_KEY = `  ${FIXTURE_KEY}\n`;
    expect(loadConfig().youtubeApiKey).toBe(FIXTURE_KEY);
  });

  it('re-reads the live environment on every call, never a value frozen at import', () => {
    process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
    expect(loadConfig().youtubeApiKey).toBe(FIXTURE_KEY);

    process.env.YOUTUBE_API_KEY = `${FIXTURE_KEY}-rotated`;
    expect(loadConfig().youtubeApiKey).toBe(`${FIXTURE_KEY}-rotated`);

    delete process.env.YOUTUBE_API_KEY;
    expect(() => loadConfig()).toThrow(ConfigurationError);
  });

  it('exposes configuration only, never the surrounding environment (P5)', () => {
    process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
    process.env[DECOY_ENV_NAME] = DECOY_ENV_VALUE;

    const config = loadConfig();
    expect(config.youtubeApiKey).toBe(FIXTURE_KEY);
    expect(Object.values(config)).not.toContain(DECOY_ENV_VALUE);
    expect(JSON.stringify(config)).not.toContain(DECOY_ENV_VALUE);
  });
});

describe('T2 config.js reads PORT from process.env', () => {
  it.each([
    ['8080', 8080],
    ['3001', 3001],
    ['  8080  ', 8080], // same stray-whitespace tolerance as the key
    ['0', 0], // "any free port" — useful to T6a/T12 when binding in a test
  ])('reads PORT=%j as the number %i', (raw, expected) => {
    process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
    process.env.PORT = raw;
    expect(loadConfig().port).toBe(expected);
  });

  // No requirement pins a default port (design.md § Configuration takes it from
  // the environment), so this asserts only that the fallback is a port a server
  // could actually listen on — never a number this test invented.
  it.each([
    ['unset', undefined],
    ['an empty string', ''],
    ['spaces only', '  '],
  ])('falls back to a usable default port when PORT is %s', (_label, value) => {
    process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
    setEnv('PORT', value);

    const { port } = loadConfig();
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThanOrEqual(65535);
  });

  it.each(['not-a-number', '-1', '70000', '8080.5', '8080abc'])(
    'throws a ConfigurationError naming PORT when PORT=%j cannot be a port',
    (raw) => {
      process.env.YOUTUBE_API_KEY = FIXTURE_KEY;
      process.env.PORT = raw;
      const error = thrownBy(() => loadConfig());

      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error.variable).toBe('PORT');
      expect(error.message).toContain('PORT');
      // The diagnostic must point at PORT, not at the key that is fine.
      expect(error.message).not.toContain('YOUTUBE_API_KEY');
      // P5: a failure raised while a key IS configured must not carry it.
      expect(error.message).not.toContain(FIXTURE_KEY);
    },
  );
});
