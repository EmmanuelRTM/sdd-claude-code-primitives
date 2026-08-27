// server/config.js — TubeBoard configuration (specs/001-youtube-dashboard).
//
// Single responsibility (constitution P6): read and validate configuration from
// the process environment. This module starts nothing, listens on nothing and
// calls no provider. server/index.js (tasks.md T6a) decides what to do when it
// throws — R4.2's non-zero exit lives there — and server/services/youtube.js
// (T3) decides what to do with the key.
//
// PUBLIC INTERFACE
//   loadConfig(): { youtubeApiKey: string, port: number }
//     Reads YOUTUBE_API_KEY and PORT from process.env, the only source of
//     configuration (design.md § Module layout; R4.1 keeps the key server-side
//     and out of any browser-delivered asset). Reads on every call, so callers
//     always see the live environment rather than a snapshot taken at import.
//     Returns only these two values — never a copy of the environment.
//     Throws ConfigurationError; returns normally otherwise.
//
//   class ConfigurationError extends Error
//     .name     'ConfigurationError'
//     .variable the offending environment variable's name
//     .message  a single line naming that variable. Never contains a
//               configured value (constitution P5): T6a prints it to stderr,
//               where a credential must never appear.
//
// Rules applied:
//   YOUTUBE_API_KEY  required. Surrounding whitespace is trimmed; a value that
//                    is empty or whitespace-only is not a configured key (it
//                    would reach the provider as a blank credential and fail
//                    per request instead of at startup — exactly what R4.2
//                    exists to prevent), so it is rejected like an absent one.
//   PORT             optional. Unset or blank falls back to DEFAULT_PORT. A
//                    value that cannot be a TCP port is rejected rather than
//                    silently replaced by the default, so an operator never
//                    reaches a server listening somewhere they did not ask for.

/** Fallback listening port. No requirement pins a number; matches .env.example. */
const DEFAULT_PORT = 3000;
const MAX_PORT = 65535;
const PORT_DIGITS = /^\d+$/;

export class ConfigurationError extends Error {
  /**
   * @param {string} variable environment variable at fault.
   * @param {string} problem  one-line explanation. MUST NOT embed any
   *                          configured value (constitution P5).
   */
  constructor(variable, problem) {
    super(`${variable} ${problem}`);
    this.name = 'ConfigurationError';
    this.variable = variable;
  }
}

/** Trimmed value of `name`, or '' when it is unset, empty or whitespace-only. */
const readTrimmed = (name) => (process.env[name] ?? '').trim();

const readApiKey = () => {
  const key = readTrimmed('YOUTUBE_API_KEY');
  if (key === '') {
    throw new ConfigurationError(
      'YOUTUBE_API_KEY',
      'is not configured. Set it in the environment before starting the server (see .env.example).',
    );
  }
  return key;
};

const readPort = () => {
  const raw = readTrimmed('PORT');
  if (raw === '') return DEFAULT_PORT;
  if (!PORT_DIGITS.test(raw) || Number(raw) > MAX_PORT) {
    throw new ConfigurationError(
      'PORT',
      `is not a valid port. Expected a whole number from 0 to ${MAX_PORT}, or leave it unset (see .env.example).`,
    );
  }
  return Number(raw);
};

/** @returns {{ youtubeApiKey: string, port: number }} */
export function loadConfig() {
  return { youtubeApiKey: readApiKey(), port: readPort() };
}
