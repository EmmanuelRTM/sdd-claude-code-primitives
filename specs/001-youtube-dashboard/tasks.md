# 001 — TubeBoard tasks
Rule: test first, one task per diff, cite requirement IDs. [P] = parallelizable.

- [x] T1  Scaffold: npm init, Vitest+Supertest+jsdom, folder layout from design.md; commit .env.example (satisfies: setup for all)
- [x] T2  Test-first config: test that config.js throws without YOUTUBE_API_KEY → implement config.js (R4.2)
- [ ] T3 [P] Test-first normalization: youtube.js maps raw items to the data model; case with missing statistics → "viewCount: null" (R2.1, R2.3)
- [ ] T3a Test-first provider calls: write tests/youtube.provider.test.js FIRST — with an injected/stubbed fetch (no live network, fake timers) assert (a) searchVideos("term") issues search.list with type=video, part=snippet and maxResults=12, then videos.list with part=statistics for exactly the ids search.list returned, and resolves the T3 normalizer's output; (b) a non-2xx provider response, (c) a rejected fetch (network error) and (d) no response within 5 s (request aborted) each reject with the same internal UpstreamError, whose fixed message carries no provider body, status text, request URL or key; (e) the key never appears in any logger call, in the error message or in its stack. Then implement the search.list + videos.list calls in server/services/youtube.js on top of T3's normalization, reading the key only from config.loadConfig() and never logging or embedding it in the thrown error (satisfies R1.1 — request up to 12 matching public videos; R3.1 — every upstream failure and the 5 s timeout become one detail-free UpstreamError; R4.1 + constitution P5 — key from config.loadConfig() only; depends on T3 for normalization and T2 for config; blocks T5 and T6, which consume this service)
- [ ] T4 [P] Test-first validation: GET /api/videos returns 400 on empty/whitespace q (R1.2)
- [ ] T5  Route happy path: supertest with mocked service returns 12 normalized videos (R1.1)
- [ ] T6  Route failure path: service throws → 502 with fixed generic body, details only in server log (R3.1)
- [ ] T6a Test-first bootstrap: write tests/server.bootstrap.test.js FIRST — it spawns `node server/index.js` as a child process with YOUTUBE_API_KEY absent from the environment and asserts a non-zero exit code plus a stderr message that names the missing variable, contains no key value and no raw stack trace; then implement server/index.js to load config.js, on config error print that message to stderr and exit non-zero, otherwise mount the /api/videos route and listen on PORT (R4.2 — exit behaviour and bootstrap; depends on T2 for config.js and on T5/T6 for the route it mounts; produces the startable app whose run instructions T12 documents)
- [ ] T7 [P] Frontend api.js: fetch wrapper aborts at 5 s; test with fake timers (R3.1)
- [ ] T8  ui.js states: loading (submit disabled), results grid, empty message with term, error with retry (R1.3, R2.1, R3.2)
- [ ] T9  main.js wiring: submit → api → ui; rapid resubmission replaces in-flight request (R1.1, edge case)
- [ ] T10 Card link opens youtube.com/watch?v=<id> in new tab (R2.2)
- [ ] T11 Credential scan test: assert no YOUTUBE_API_KEY value substring in any file under public/ (R4.1)
- [ ] T12 Executable Gherkin pass: tests/dashboard.feature green end-to-end; update README run instructions (R1, R3)
