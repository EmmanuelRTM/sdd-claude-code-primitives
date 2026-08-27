# 001 — TubeBoard: public YouTube videos dashboard
Status: R1–R4 APPROVED (example) · R5–R6 PROPOSED AMENDMENT A1 (2026-08-26),
NOT YET HUMAN-APPROVED — do not implement before approval · Owner: you ·
Phase artifacts: requirements → design → tasks

## Introduction
Early developers need a small, real project to practice SDD. TubeBoard is a
single-page dashboard that lets a visitor search public YouTube videos and
browse results as cards with basic statistics. Success criteria: a visitor
can go from search term to browsable results in one step; the deploy
exposes no API credentials; every requirement below has a passing test.

## R1: Search public videos
**User story:** As a visitor, I want to search by keyword, so that I can
find public videos about a topic.
- R1.1 WHEN the visitor submits a non-empty search term, the system SHALL
  request up to 12 matching public videos and display them as cards.
- R1.2 IF the visitor submits an empty or whitespace-only term, THEN the
  system SHALL keep the current view and show the message "Enter a search term".
- R1.3 WHILE a search request is in flight, the UI SHALL display a loading
  indicator and SHALL disable the submit control.

## R2: Video cards
**User story:** As a visitor, I want each result summarized, so that I can
decide what to open.
- R2.1 The system SHALL display, for each result: thumbnail, title, channel
  name, publish date, and view count.
- R2.2 WHEN a card is activated, the system SHALL open the video on
  youtube.com in a new browser tab.
- R2.3 IF a result is missing statistics, THEN the card SHALL render with
  the label "stats unavailable" in place of the view count.

## R3: Failure and empty states
**User story:** As a visitor, I want honest feedback when things go wrong,
so that I am never stuck on a blank screen.
- R3.1 IF the video data provider returns an error or times out (over 5 s),
  THEN the system SHALL show "Couldn't load videos — try again" with a
  retry control, and SHALL NOT expose provider error details.
- R3.2 WHEN a search returns zero results, the system SHALL show
  "No videos found for '<term>'".

## R4: Credential safety
**User story:** As the maintainer, I want provider credentials kept
server-side, so that the key cannot be scraped from the browser.
- R4.1 The browser-delivered assets SHALL NOT contain the provider API key.
- R4.2 IF the server starts without the required key configured, THEN it
  SHALL exit with a clear configuration error message.

## R5: Search term fidelity and limits — AMENDMENT A1 (pending approval)
**User story:** As a visitor, I want the term I type to reach the search
exactly as I typed it and within the length the service accepts, so that my
search is neither mangled nor rejected for its length or its script.
- R5.1 WHEN the visitor submits a search term longer than 100 characters,
  the system SHALL issue the search request carrying only the first 100
  characters of the submitted term.
- R5.2 The system SHALL NOT issue a search request whose term is longer
  than 100 characters.
- R5.3 WHEN the submitted term is 100 characters or fewer, the system SHALL
  issue the request with that term unchanged, even when its UTF-16
  representation is longer than 100 code units.
- R5.4 The system SHALL NOT issue a search request whose term contains an
  unpaired (lone) surrogate.
- R5.5 WHEN the visitor submits a term containing non-Latin characters, the
  term the system uses to perform the search SHALL be, after transport
  decoding, exactly the sequence of characters submitted — none substituted,
  dropped, or encoded twice.
- R5.6 WHEN the visitor submits a term containing non-Latin characters, the
  system SHALL query the video data provider for that same sequence of
  characters.
- R5.7 WHEN the system renders a submitted term back to the visitor (as in
  R3.2's "No videos found for '<term>'"), it SHALL display exactly the
  sequence of characters submitted.
- R5.8 IF a submitted term of 100 characters or fewer contains non-Latin
  characters, THEN the system SHALL NOT reject it as invalid, whatever the
  byte length of its encoding.

Note (what "trim" meant). The pre-amendment prose "over 100 chars → trim"
is resolved as TRUNCATE to 100 characters, not strip surrounding
whitespace: the trigger names a length, R1.2 already owns empty and
whitespace-only input, and the contract makes an over-length `q` a rejected
query (400) rather than a trimmed one — so the only point at which a term
can be shortened is in the browser, before the request is issued. That
placement is an existing constraint of the approved design and contract,
not a new decision.

Note (counting). The contract's `maxLength: 100` on `q` counts characters
(Unicode code points); a JavaScript `String.length` slice counts UTF-16
code units. The two diverge for astral-plane characters — one such
character is 1 character but 2 code units — so a naive slice can both
truncate a legal term (R5.3) and cut a character in half (R5.4). "Character"
in R5.1–R5.8 means Unicode code point, the unit the contract counts in.

## R6: Superseded searches — AMENDMENT A1 (pending approval)
**User story:** As a visitor, I want the results on screen to correspond to
my most recent search, so that a quick second search never leaves me
looking at stale or doubled results.
- R6.1 WHILE a search request is in flight, WHEN the visitor submits
  another search, the system SHALL render the result of the most recent
  submission.
- R6.2 WHILE a search request is in flight, WHEN the visitor submits
  another search, the system SHALL discard the superseded request's
  response without rendering it, in whatever order the two responses arrive.
- R6.3 WHILE a search request is in flight, WHEN the visitor submits
  another search, the results region SHALL afterwards contain exactly one
  card per video of the most recent response and no other card.

## Edge cases
- Very long search terms (over 100 characters) → R5.1–R5.4.
- Non-Latin scripts → R5.5–R5.8.
- Rapid repeated submissions → R6.1–R6.3.
Empty and whitespace-only terms remain R1.2; zero results R3.2; provider
error and timeout R3.1.

## Out of scope
Authentication, playlists, comments, pagination beyond 12 results,
video playback embedded in-page. Amendment A1 adds no scope: it gives IDs
and observable outcomes to edge cases the approved spec already listed as
prose. Not added by A1: any visible notice, counter, or input-field
rewrite on truncation (see open questions); rate limiting or debouncing of
submissions; normalization of the submitted term (case, Unicode NFC/NFD,
whitespace collapsing) — the term is searched as submitted.

## Open questions
R1–R4: none — approved for /plan.
Amendment A1 (R5–R6), pending human decision:
- [NEEDS CLARIFICATION: on truncation under R5.1, is the visitor told? R5.1
  fixes only what the request carries. Should the input field be rewritten
  to the truncated 100-character term, or a notice shown, or is silent
  truncation intended?]
- [NEEDS CLARIFICATION: must the superseded request be aborted in transit,
  or is discarding its response (R6.2) sufficient? R6 states only the
  rendered outcome, so an implementation that lets the first request finish
  and ignores it satisfies R6 as written.]
- [NEEDS CLARIFICATION: R1.3 disables the submit control while a request is
  in flight, so R6's trigger is reachable only by paths that bypass that
  control (e.g. Enter in the input field) or that race the disable. Is that
  intended — i.e. is R6 a guard for those paths — or should R1.3 be read as
  making a second submission impossible? R1.3 is approved and implemented;
  A1 does not change it.]
