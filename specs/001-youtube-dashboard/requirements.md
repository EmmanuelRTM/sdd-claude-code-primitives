# 001 — TubeBoard: public YouTube videos dashboard
Status: APPROVED (example) · Owner: you · Phase artifacts: requirements → design → tasks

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

## Edge cases
Very long search terms (over 100 chars → trim), non-Latin scripts, rapid
repeated submissions (in-flight request replaced, no duplicate renders).

## Out of scope
Authentication, playlists, comments, pagination beyond 12 results,
video playback embedded in-page.

## Open questions
None — approved for /plan.
