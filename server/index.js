// server/index.js — TubeBoard's bootstrap (specs/001-youtube-dashboard, T6a).
//
// design.md § Module layout: "bootstrap: env validation (R4.2), start server".
// Single responsibility (constitution P6): ASSEMBLE and START. It validates
// nothing itself (server/config.js does), searches nothing (the service does)
// and decides no HTTP outcome for /api/videos (the router does). What it owns
// is the composition — which parts are mounted, in which order — and the
// process-level half of R4.2: a startup it cannot complete — an unusable
// configuration, or a PORT it cannot bind — becomes one line on stderr and a
// non-zero exit code, never a crash dump.
//
// PUBLIC INTERFACE
//   createApp(options?): express.Application
//     The assembled app, built but NOT listening. Constructible with NO
//     arguments, exactly as createVideosRouter() is: an app that cannot be
//     built bare cannot be tested bare, and T12's end-to-end suite needs one
//     without binding a port. Options, all with defaults:
//       searchVideos  the search service, forwarded to the videos router
//                     (tests and T12 inject a stub; production gets
//                     server/services/youtube.js).
//       logger        the server-side log sink, forwarded likewise. Default:
//                     the global console.
//       publicDir     the directory of browser assets. Default:
//                     DEFAULT_PUBLIC_DIR.
//       middleware    extra app-level middleware, in order. Mounted AFTER the
//                     videos router, so nothing can shadow the endpoint the
//                     contract owns, and BEFORE the static files, so no asset
//                     a later task adds to public/ can shadow it either.
//
//   start(options?): http.Server | null
//     Loads the configuration, and either starts listening on its PORT or —
//     when the configuration is unusable — prints one line to stderr, sets a
//     non-zero exit code and returns null without binding anything (R4.2).
//     Takes createApp's options, so a caller can start an app with an injected
//     service or log sink.
//     A PORT that cannot be BOUND (something is already listening there, or it
//     is privileged) is refused the same way, one tick later: the returned
//     server never emits 'listening', one line naming that port goes to stderr
//     and the exit code is set. The server object is still returned — the bind
//     fails asynchronously, after start() has returned — so a caller that must
//     know listens for 'listening' or 'error' on it, as this module does.
//
//   DEFAULT_PUBLIC_DIR: string
//     Absolute path of the repository's public/ directory, resolved from this
//     module's own location rather than from process.cwd(), so the server
//     serves the same assets whatever directory it was started from.
//
// IT LISTENS ONLY WHEN IT IS THE PROGRAM. Importing this module must never bind
// a port: a module that listens on import cannot be imported by a test without
// occupying one (and never lets the process exit), and nothing may open a
// socket as a side effect of being loaded. The listen call is therefore behind
// the entry-point check at the bottom of this file.
//
// WHAT THE APP-LEVEL ERROR HANDLER IS FOR. The videos router carries its own
// error handler (T6, R3.1) and answers 502 for its own failures; Express only
// walks FORWARD, so that handler sees the route's failures and nothing else.
// Everything mounted outside it — the static files, anything in `middleware`,
// Express's own routing — would otherwise fall through to Express's DEFAULT
// handler, which answers HTML carrying the error's message, its stack and
// absolute paths from the server's disk. The handler below closes that: one
// fixed ErrorEnvelope (design.md ADR-10), the same shape the route answers
// with, so the assembled app leaks nothing where the route already leaks
// nothing.
//
// NOT IMPLEMENTED HERE, deliberately: anything about the CONTENTS of public/.
// This file serves the directory; public/index.html and public/js/* are
// T7–T10's. An empty public/ is the correct state until they land — the
// directory is served, and an unknown path is a 404 envelope like any other.

import express from 'express';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigurationError, loadConfig } from './config.js';
import { createVideosRouter } from './routes/videos.js';

/** @see PUBLIC INTERFACE. */
export const DEFAULT_PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

/**
 * Any non-zero code satisfies R4.2's "exit"; 1 is the conventional one. ONE code
 * for both refusals: what went wrong is on stderr in words, and no requirement
 * asks for an exit-code taxonomy a caller would then have to be taught.
 */
const EXIT_STARTUP_FAILURE = 1;

/**
 * The whole 404 body. The ErrorEnvelope of design.md ADR-10 — the same shape
 * the route's 400 and 502 use, because ADR-10 admits ONE body shape for every
 * non-2xx response and one stable `error` code per status. It echoes no part of
 * the request: reflecting the path back is how a 404 becomes a reflection
 * vector, and a fixed body is the only one that can be ASSERTED to leak
 * nothing (constitution P5).
 */
const NOT_FOUND_BODY = Object.freeze({
  error: 'not_found',
  message: 'No resource is served at this path.',
});

/**
 * The whole 500 body — for a failure of something mounted outside the videos
 * router, which is by definition a defect rather than a known outcome. Fixed
 * for the same reason the 502 is fixed, and carrying no digit, so it can never
 * be made to report a status or a line number.
 */
const INTERNAL_ERROR_BODY = Object.freeze({
  error: 'internal_error',
  message: 'The request could not be completed.',
});

/** What the server log says before the error itself; the error is a separate argument. */
const APP_LOG_PREFIX = '[tubeboard] request failed outside the videos route; answering the fixed body:';

/** The startup announcement. The BOUND port, which is not the configured one when PORT=0. */
const LISTENING_PREFIX = '[tubeboard] listening on http://localhost:';

/**
 * The whole listen-failure line, for a PORT the process cannot have. It ASKS THE
 * ERROR NOTHING — the discipline the 404 and 500 bodies above keep (design.md
 * ADR-10) — so what reaches stderr is a sentence written here rather than
 * whatever node put in `error.message`, and "it leaks no path" is a property of
 * the line itself. It also branches on nothing: EADDRINUSE and EACCES are the
 * two ways to lose a port and this is true of both, while a per-code message
 * would carry an arm no test on this machine can reach (a suite running as root
 * binds a privileged port happily), and an unreachable arm is untested code.
 * Named PORT first, like config.js's messages, because PORT is the knob to turn.
 */
const listenFailureLine = (port) =>
  `PORT ${port} is not available. Another process may already be listening on it, and ports `
  + 'below 1024 need elevated privileges — set PORT to a free port this user may bind.';

/**
 * `logger`'s `channel`, or the global console's when the injected logger has
 * none. Explicit, not silent: an optional-call (`logger?.error?.()`) accepts a
 * sink with no error channel without a word, which lets "the detail is in the
 * server log" hold vacuously — no detail in the response and none in a log
 * either. A partial logger loses the channel it did not provide, never the
 * message.
 */
const sink = (logger, channel) =>
  typeof logger?.[channel] === 'function'
    ? (...args) => logger[channel](...args)
    : (...args) => console[channel](...args);

/**
 * `fn`, made unable to become the failure it is reporting. A log line is a side
 * channel, and by the time start() writes one the outcome is already settled —
 * the port is bound, or the configuration was refused — so a sink that throws
 * must cost the LINE and never the outcome. Unguarded, an injected logger whose
 * `.log` throws kills an already-listening process with exactly the stack dump
 * this file exists to prevent, and no caller can catch it: the announcement runs
 * from the 'listening' event, long after start() returned. The catch is silent
 * of necessity — the sink was the way to speak.
 *
 * NOT applied to createAppErrorHandler's sink: there the response is already
 * written and express catches what a handler throws, so nothing observable
 * changes, and a branch nothing can observe is untested code (see that handler).
 */
const unfailing = (fn) => (...args) => {
  try {
    fn(...args);
  } catch {
    // Nothing left to report the failed report on.
  }
};

/** The path-not-served handler, mounted after everything that can answer. */
const notFound = (_req, res) => {
  res.status(404).json(NOT_FOUND_BODY);
};

/**
 * The app's last link: FOUR parameters, the arity by which Express recognises
 * an error handler — `next` is unused and must stay declared.
 *
 * It asks the error nothing (design.md ADR-10) and ANSWERS BEFORE IT LOGS: the
 * order is what keeps a log sink from preempting the response, so a sink that
 * throws costs a log line and not the body (the route's handler is ordered the
 * same way, and this handler is where its thrown sink lands). No try/catch
 * around the log on top of that: with the body already written, a throwing sink
 * changes nothing observable, and a branch nothing can observe is untested code.
 *
 * The headers-sent branch exists because `middleware` is a public option: a
 * middleware may already have begun answering, and then the envelope can no
 * longer be written — what matters is that Express's default handler does not
 * append its stack to the half-written body.
 */
const createAppErrorHandler = (logger) => {
  const report = sink(logger, 'error');
  return (error, _req, res, _next) => {
    if (!res.headersSent) res.status(500).json(INTERNAL_ERROR_BODY);
    else res.end(); // half-answered: finish it rather than let the default handler append
    report(APP_LOG_PREFIX, error);
  };
};

/** @see PUBLIC INTERFACE. */
export function createApp(options = {}) {
  // OPTIONS with defaults, not parameters — the shape createVideosRouter() and
  // searchVideos() already use.
  const { searchVideos, logger, middleware = [], publicDir = DEFAULT_PUBLIC_DIR } = options;
  const app = express();
  // The contract's endpoint first, so no later layer — an injected middleware,
  // a file that happens to sit at public/api/videos — can take it over.
  app.use(createVideosRouter({ searchVideos, logger }));
  for (const layer of middleware) app.use(layer);
  // R4.1: these assets are what the browser gets, and the key is not among them
  // — it never leaves config.js and the service (T11 scans public/ to prove it).
  app.use(express.static(publicDir));
  // LAST, in this order: anything unanswered is a 404, and any failure of the
  // three lines above is the fixed 500 rather than Express's HTML.
  app.use(notFound);
  app.use(createAppErrorHandler(logger));
  return app;
}

/** @see PUBLIC INTERFACE. */
export function start(options = {}) {
  const { logger } = options;
  const report = unfailing(sink(logger, 'error'));
  const announce = unfailing(sink(logger, 'log'));

  let config;
  try {
    config = loadConfig();
  } catch (error) {
    // R4.2: "exit with a clear configuration error message". The MESSAGE is
    // printed — config.js writes it as one line naming the variable and never
    // embedding its value — and the error itself is not rethrown, because an
    // uncaught one would dump the throw site, the class name and every frame of
    // node's module loader onto the same stream.
    if (!(error instanceof ConfigurationError)) throw error;
    report(error.message);
    // Not process.exit(): setting the code lets the process end on its own,
    // once stderr has drained. Nothing is listening, so it ends immediately.
    process.exitCode = EXIT_STARTUP_FAILURE;
    return null;
  }

  const server = createApp({ ...options, logger }).listen(config.port);
  // NO callback passed to listen(). Express 5 registers the listen callback as
  // the server's 'error' listener as well (its application.js does
  // `server.once('error', done)` on the last argument), so ONE function has to
  // serve both outcomes — and on a taken port it was called with an Error and no
  // bound socket to read a port back from, which is how the commonest startup
  // failure there is became a TypeError dumped with absolute paths and a
  // node_modules frame. Two listeners for two outcomes instead: node's own
  // net.Server contract, with nothing of express's between them, and a success
  // path that cannot be reached by a failure. Both events are emitted on a later
  // tick than listen(), so registering them here misses neither.
  server.once('error', () => {
    // R4.2's posture, for a port instead of a variable: one line, no stack.
    report(listenFailureLine(config.port));
    // Nothing is bound and no handle is left to keep the process alive, so it
    // ends here on its own, with the code set — as the refusal above does.
    process.exitCode = EXIT_STARTUP_FAILURE;
  });
  server.once('listening', () => {
    // The BOUND port, read back from the socket: PORT=0 means "any free port",
    // and then the configured value is not the one a client must ask for.
    announce(`${LISTENING_PREFIX}${server.address().port}`);
  });
  return server;
}

/** True only when node was asked to run THIS file, not to import it. */
const isEntryPoint = () => {
  const entry = process.argv[1];
  if (!entry) return false; // `node -e`, a worker, an importing test
  try {
    // realpath on both sides: a symlinked checkout would otherwise compare
    // unequal and the server would start nothing at all.
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isEntryPoint()) start();
