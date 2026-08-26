# 001 — TubeBoard tasks
Rule: test first, one task per diff, cite requirement IDs. [P] = parallelizable.

- [x] T1  Scaffold: npm init, Vitest+Supertest+jsdom, folder layout from design.md; commit .env.example (satisfies: setup for all)
- [x] T2  Test-first config: test that config.js throws without YOUTUBE_API_KEY → implement config.js (R4.2)
- [ ] T3 [P] Test-first normalization: youtube.js maps raw items to the data model; case with missing statistics → "viewCount: null" (R2.1, R2.3)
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
