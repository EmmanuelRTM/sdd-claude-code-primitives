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
- server/services/youtube.js — provider calls + response normalization (R2.1, R2.3)
- server/config.js         — reads YOUTUBE_API_KEY and PORT from process.env only (R4.1)
- public/index.html        — layout shell
- public/js/api.js         — fetch wrapper with 5 s timeout (R3.1)
- public/js/ui.js          — render cards, loading, empty and error states (R1.3, R2.x, R3.2)
- public/js/main.js        — wire form events to api + ui (R1.1, R1.2)

## Data model (normalized video)
{ id, title, channelTitle, publishedAt, thumbnailUrl, viewCount|null, url }

## API contract
See contracts/backend-api.openapi.yaml (source of truth for the proxy).
Errors: 400 invalid query · 502 upstream failure (generic message only).

## Configuration & secrets
YOUTUBE_API_KEY and PORT via environment variables (.env.example committed,
.env git-ignored). No key ever appears in public/ (verified by test, R4.1).

## Error handling
Service maps every upstream failure to one internal UpstreamError; the
route returns 502 with a fixed body — provider details are logged
server-side only (R3.1).

## Test strategy (requirement → test)
- R1.1, R1.2 → unit: query validation; e2e: tests/dashboard.feature
- R1.3, R3.2 → DOM tests on ui.js states
- R2.1, R2.3 → unit: youtube.js normalization with and without statistics
- R3.1 → supertest: route returns 502 + generic body when service throws; timeout test on api.js
- R4.1 → static scan test: no key substring in built public assets
- R4.2 → unit: config.js throws on missing YOUTUBE_API_KEY
Tooling: Vitest + Supertest + jsdom; Gherkin scenarios kept executable.

## ADRs
- ADR-1 Proxy over browser-direct calls — tradeoff: one extra hop; gain: R4 satisfiable at all.
- ADR-2 Vanilla JS over a framework — audience is beginners; fewer moving parts. Revisit if UI grows.
- ADR-3 Alternative considered: keyless channel RSS feeds — rejected: no keyword search (breaks R1).
