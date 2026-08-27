# 001 — TubeBoard design
Status: APPROVED (example) · Satisfies: requirements.md R1–R4

## Architecture overview
Static frontend + minimal backend proxy. The proxy exists solely for R4:
the YouTube Data API v3 key stays server-side.

Browser (static SPA) → GET /api/videos?q=term → Node/Express proxy
→ YouTube Data API v3 (search.list + videos.list for statistics) → JSON back.

## Module layout (single responsibility, every file < 500 lines)
- server/index.js          — bootstrap: env validation (R4.2), start server
- server/routes/videos.js  — GET /api/videos: validate q, call service, map errors (R1.1, R3.1)
- server/services/youtube.js — provider calls + response normalization (R1.1, R2.1, R2.3, R3.1, R4.1)
- server/config.js         — reads YOUTUBE_API_KEY and PORT from process.env only (R4.1)
- public/index.html        — layout shell
- public/js/api.js         — fetch wrapper with 5 s timeout (R3.1)
- public/js/ui.js          — render cards, loading, empty and error states (R1.3, R2.x, R3.2)
- public/js/main.js        — wire form events to api + ui (R1.1, R1.2)

## Data model (normalized video)
{ id, title, channelTitle, publishedAt, thumbnailUrl, viewCount|null, url }
String fields are always present: '' is the "provider offered nothing usable"
value for publishedAt and thumbnailUrl (ADR-5, ADR-6). viewCount is an exact
non-negative integer, or null for unknown (ADR-7). User-facing wording for
unknowns (R2.3's "stats unavailable") belongs to ui.js, not to the service.

## API contract
See contracts/backend-api.openapi.yaml (source of truth for the proxy).
Errors: 400 invalid query · 502 upstream failure (generic message only).
Both carry the same fixed ErrorEnvelope body — `{ error, message }`, two
strings, nothing else (ADR-10).
Two further responses belong to the assembled APP, not to /api/videos, and are
therefore declared under components/responses rather than on that operation
(which never answers either): 404 `not_found` for any unmatched path —
including POST, PUT or DELETE on /api/videos — and 500 `internal_error` for an
unexpected failure outside the videos router (T6a). Same envelope, same
fixed-body rule. OPTIONS /api/videos answers 200 with an `Allow` header and the
body `GET, HEAD`: that is Express's automatic OPTIONS response, not written by
this implementation and not a declared operation — noted in the contract's
path-item description so a reader is not surprised by it.

## Configuration & secrets
YOUTUBE_API_KEY and PORT via environment variables (.env.example committed,
.env git-ignored). No key ever appears in public/ (verified by test, R4.1).

## Error handling
Service maps every upstream failure to one internal UpstreamError; the
route returns 502 with a fixed body — provider details are logged
server-side only (R3.1). The 5 s timeout is one budget for the whole
search (ADR-8) and a failing videos.list fails that search (ADR-9).
The bootstrap closes the two exits the route cannot see, since Express walks
only forward and the router's handler catches only the route's own failures
(T6a): an unmatched path is the fixed 404 `not_found`, and any unexpected
failure of what is mounted around the router — static files, injected
middleware, Express's own routing — is the fixed 500 `internal_error`, answered
before it is logged and with the error itself handed whole to the log only.
Without that handler such a failure reached Express's default handler, which
answers HTML carrying the error message, its stack and absolute repository
paths.

### Client-side failure contract (public/js/api.js, T7 — what T8 builds on)
`fetchVideos(term)` has exactly two outcomes: it RESOLVES the proxy's videos
array (empty is a resolution — R3.2 is a successful search that matched
nothing, not a failure), or it REJECTS with a SearchError and nothing else.
That error carries three things and no fourth: `name` 'SearchError'; ONE fixed
`message` that varies with nothing and contains no digit; and `code` from a
frozen vocabulary of `timeout` | `network` | `response`. No cause, no status,
no wrapped original error, no fragment of any response — a non-2xx is refused
on the status alone and its body is never read (ADR-11).
Two consequences T8 must respect:
- `code` is a DIAGNOSTIC for a developer at a console, never a switch for
  visitor-facing copy. All three codes render R3.1's single message and its
  retry control; branching the copy on `code` would tell a visitor which
  failure occurred, which is the detail the fixed envelope and the fixed
  message both exist to withhold.
- `error.stack` exists (SearchError extends Error) and carries absolute
  repository paths and line numbers. It is never rendered and never inserted
  into the DOM, for the same reason T6a keeps a stack out of the 500 body.

## Test strategy (requirement → test)
- R1.1, R1.2 → unit: query validation; e2e: tests/dashboard.feature
- R1.3, R3.2 → DOM tests on ui.js states
- R2.1 → unit: youtube.js normalization with and without statistics; DOM test
  on ui.js that a card renders thumbnail, title, channel, publish date and
  view count (T8)
- R2.2 → DOM test on ui.js: card link targets youtube.com/watch?v=<id> and
  opens in a new tab (T10)
- R2.3 → unit: youtube.js normalization yields viewCount null when statistics
  are absent or unusable; AND DOM test on ui.js that a video with
  viewCount: null renders the label "stats unavailable" in place of the view
  count (T8). Both halves are required — the data half alone does not verify
  the rendered label.
- R3.1 → unit on the youtube.js service with a stubbed fetch (T3a): a non-2xx
  provider response, a rejected fetch and no response within 5 s each reject
  with an UpstreamError whose message is identical and detail-free, and the
  5 s is one budget spent across both provider calls rather than one timer per
  call (ADR-8); AND supertest: route returns 502 + generic body when the
  service throws; AND unit tests on api.js (T7): the 5 s ceiling, and a
  non-2xx refused on its status alone across the range — with a recording
  Proxy over the Response asserting that no body accessor is ever touched,
  even when the rejected body carries a valid envelope (ADR-11)
- R4.1 → static scan test: no key substring in built public assets
- R4.2 → unit: config.js throws on missing YOUTUBE_API_KEY
- Contract-only rules (`maxLength: 100` and `type: string` on `q`) → tested in
  T4, but their provenance chain starts at the contract, not at an EARS
  requirement: see ADR-10's known traceability limitation (P7).
- App-level 404 `not_found` and 500 `internal_error` (contract
  components/responses) → supertest in T6a's tests/server.app.test.js: an unknown path,
  and middleware that throws or calls next(error), each answer the envelope
  with that code and no stack, absolute path or error message — while the
  route's own 200, 400 and 502 keep standing. Same provenance limitation as the
  line above: contract/design → test → code, with no EARS requirement behind
  them.
Tooling: Vitest + Supertest + jsdom; Gherkin scenarios kept executable.

## ADRs
- ADR-1 Proxy over browser-direct calls — tradeoff: one extra hop; gain: R4 satisfiable at all.
- ADR-2 Vanilla JS over a framework — audience is beginners; fewer moving parts. Revisit if UI grows.
- ADR-3 Alternative considered: keyless channel RSS feeds — rejected: no keyword search (breaks R1).
- ADR-4 Contract stays on OpenAPI 3.0.3; nullability is `nullable: true`, not
  the JSON-Schema `type: [integer, "null"]` form (3.1 only, which made the
  document invalid under its own declared version). Tradeoff: 3.0.x nullability
  is clumsier than 3.1's; gain: a one-line fix with no toolchain change and no
  shift in `format`/validation semantics for the rest of the file.
- ADR-5 A missing publishedAt or thumbnailUrl normalizes to '' — tradeoff:
  consumers must test for '' and `format` is unasserted for that value; gain:
  the field stays present and a string, so the contract's `required` and `type`
  both still hold. Rejected: undefined (JSON.stringify drops it, breaking
  `required`), null (breaks `type: string`), deriving a CDN thumbnail URL
  (would assert a URL the provider never returned), dropping the video
  (contradicts R1.1's "display them as cards").
- ADR-6 Thumbnail selection is widest-by-declared-width, falling back to
  nominal width (maxres > standard > high > medium > default) when an entry
  omits one, and entries with no usable url are skipped. Rejected "always
  medium": some provider items offer only the default size.
- ADR-7 viewCount is strict — a value that cannot be represented as an exact
  non-negative JS integer normalizes to null (unknown, R2.3) rather than a
  silently wrong number. Tradeoff: a rare unrepresentable count shows as
  "stats unavailable"; gain: the dashboard never states a number the provider
  did not send.
- ADR-8 The 5 s timeout is ONE budget for the whole search — search.list and
  videos.list share a single AbortController — not a timer per call. Context:
  R3.1 triggers on the search timing out (over 5 s), so per-call timers would
  let one visitor-facing search burn ~10 s without ever qualifying as a
  timeout; one budget also agrees with api.js's browser-side 5 s abort, so the
  proxy never holds a request the browser has already abandoned. Accepted
  consequence, stated plainly: if search.list takes 4.9 s, videos.list gets
  0.1 s and the search fails.
- ADR-9 A failing videos.list fails the whole search; it does not degrade to
  viewCount: null. Context: R3.1's trigger is "the provider returns an error",
  which a 500 from videos.list is; R2.3's trigger is "a result is missing
  statistics", a property of a result the provider did return. Tradeoff: a
  search whose titles were already in hand returns an error instead of partial
  cards; gain: the dashboard never renders twelve cards each claiming "stats
  unavailable" — something the provider never said.
- ADR-10 ONE error envelope for every non-2xx response: `{ error, message }`,
  both strings, both required, no other property
  (contracts/backend-api.openapi.yaml → components/schemas/ErrorEnvelope).
  `error` is a stable machine-readable code fixed per status — `invalid_query`
  for 400 (as implemented in T4), `upstream_error` for 502 (T6), and, for the
  two responses the bootstrap adds AROUND the route, `not_found` for 404 (any
  unmatched path) and `internal_error` for 500 (an unexpected failure outside
  the videos router), both T6a — and `message` is a fixed developer-facing
  diagnostic, never the visitor-facing copy of R1.2 or R3.1, which stays in
  ui.js. Two rules make the envelope worth writing down: the body is
  byte-identical for every rejection of the same class, and it echoes no part
  of the request. Context: echoing input back is exactly how a validation error
  becomes a reflection vector (P5 treats the query as untrusted data), and a
  body that varies with the request cannot be asserted to be free of leaks,
  whereas a fixed one can — T4's tests already pin that all fourteen rejected
  queries receive one identical body with no stack, no file path, no provider
  name and no key, and the 404 likewise echoes not even the path that missed.
  One shape across all four statuses rather than one per status gives T6's 502
  its shape before it is written, and keeps `error` a stable handle for server
  logs, contract tests and any future non-browser consumer. It does NOT mean
  the browser client branches on `error`: it never reads it — see ADR-11, which
  supersedes this ADR's earlier claim that T7–T9 branch on `error` alone.
  Tradeoff, stated not hidden: the client cannot learn from the
  response which rule it broke (the code is per status, not per case) and a 502
  says nothing about the upstream cause; both details live in the server log
  only. Rejected: per-case codes or a field list (hands a prober the shape of
  the validation), and prose-only bodies (nothing stable to branch on). The 404
  and 500 are declared under components/responses, NOT on the /api/videos
  operation: they are the assembled app's, that operation answers neither, and
  listing them there would state something untrue about it.
  Known traceability limitation (P7): the contract's three rules on `q` do not
  all trace back to an EARS requirement. Empty and whitespace-only rejection is
  R1.2; the `maxLength: 100` rejection and the non-string (repeated `?q=`)
  rejection trace to the contract alone — requirements.md has no approved
  requirement for either (R5 is pending Amendment A1 and, being about the
  browser truncating before it sends, would not cover the server's refusal
  anyway). Both rules are implemented and tested in T4, so the chain is
  contract → test → code rather than requirement → test → code. The app-level
  404 and 500 share that limitation, with the chain contract/design → test →
  code. Recorded here rather than fixed: requirements.md carries a pending
  amendment and is the spec-writer's artifact, not the architect's, to change.
- ADR-11 The browser client refuses a non-2xx on the HTTP STATUS ALONE and
  never reads a rejected response's body — not `error`, not `message`, not one
  byte (public/js/api.js, T7). The refusal is by RANGE — anything outside
  200–299 — not by the four codes ADR-10 declares. Verified, not merely
  intended: a recording Proxy over the Response across 400, 404, 500, 502, 304,
  301, 418 and 599 shows `status` as the only property ever read, with json,
  text, body, arrayBuffer, blob, formData, clone and headers.get untouched even
  when the body carries a valid envelope. Context: an unread body cannot be
  echoed, and the rejection the browser sees need not be ours — a captive
  portal or an interposed proxy can answer JSON carrying any attacker-chosen
  `error` string, so a client that read a rejected body could put
  attacker-chosen text onto an object a later layer might render (P5 treats
  anything off the wire as untrusted data). Refusing by range rather than by
  list closes the same door from the other side: an interposed cache, proxy or
  portal response outside the declared four cannot be mistaken for a success,
  including a 304 whose body is a valid envelope. Tradeoff, stated not hidden:
  the client cannot tell the proxy's 400 from its 502 (both surface as
  `code: 'response'`), and a genuine 304 is a failure rather than a cache hit —
  the endpoint is not declared to answer one, and the visitor's remedy is
  R3.1's retry either way. ADR-10's `error` codes are unaffected by this: they
  remain the contract's, and stay meaningful for logs, tooling and contract
  tests. What changes is only the claim about how the browser consumes them.
