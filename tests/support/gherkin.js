// tests/support/gherkin.js — a Gherkin reader small enough to trust, so that
// specs/001-youtube-dashboard/tests/dashboard.feature can be EXECUTED rather
// than only read (tasks.md T12; design.md § Test strategy: "Gherkin scenarios
// kept executable").
//
// This module is NOT a suite: vitest.config.js collects `tests/**/*.test.js`,
// which this name does not match, so it contributes no test and no assertion.
// It contains no assertion for that reason.
//
// WHY A READER HERE AND NOT A DEPENDENCY. The feature file uses four keywords,
// no tags, no tables, no Background and no Scenario Outline; a full Cucumber
// stack would add a second runner, a second config file and a second way to
// invoke the suite for a file this size. What it would buy — strictness — is
// bought below instead: ANYTHING THIS READER CANNOT READ IS A THROW, never a
// skip. A spec that silently executes nothing is the exact failure this file
// exists to prevent, so an unknown line, a step outside a scenario, a step with
// no definition, two definitions matching one step and a definition matching no
// step are all errors.
//
// PUBLIC INTERFACE
//   parseFeature(source, label?): { name, scenarios }
//     `source` is the raw .feature text. Each scenario is
//     `{ name, reference, line, steps }`, each step
//     `{ keyword, type, text, line }` — `keyword` as written (And included),
//     `type` resolved to the Given/When/Then it continues, so a definition
//     never has to care which of the two words the author used.
//     `reference` is the trailing `# ...` comment of the Scenario line, which
//     is where this feature file records its requirement IDs (constitution P7).
//     THROWS on any line that is not blank, a comment, a Feature, a Scenario or
//     a step, and on a feature with no name.
//
//   matchStep(definitions, step): { definition, args }
//     `definitions` is an array of `{ text: RegExp, run }`. Returns the ONE
//     definition whose `text` matches `step.text`, with its capture groups as
//     `args`. THROWS when none matches (the scenario says something no one
//     implemented) and when more than one does (the step is ambiguous, and
//     which assertion ran would depend on array order).
//
//   unusedDefinitions(definitions, steps): definition[]
//     The definitions no step matches — dead assertions, which are how an
//     executable spec quietly stops covering the scenario it was written for
//     (a step reworded on one side only).
//
//   stepLabel(step): string
//     `Given the proxy returns 12 videos ... (line 4)`, for failure messages.

/** Step keywords. `And`/`But` continue whatever came before them. */
const STEP_LINE = /^(Given|When|Then|And|But)\s+(\S.*)$/;
const CONTINUATIONS = new Set(['And', 'But']);

/**
 * A line's text and its trailing `# comment`. Applied ONLY to Feature and
 * Scenario lines: a step's text is taken verbatim, because a search term is
 * allowed to contain a '#' and a reader that stripped one would execute a step
 * the file does not contain.
 */
const splitComment = (line) => {
  const at = line.indexOf('#');
  return at === -1
    ? { text: line.trim(), reference: '' }
    : { text: line.slice(0, at).trim(), reference: line.slice(at + 1).trim() };
};

/** @see PUBLIC INTERFACE. */
export const stepLabel = (step) => `${step.keyword} ${step.text} (line ${step.line})`;

/** @see PUBLIC INTERFACE. */
export function parseFeature(source, label = 'feature') {
  const scenarios = [];
  let name = '';
  let current = null;
  let previousType = null;

  source.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    const at = `${label} line ${index + 1}`;
    if (line === '' || line.startsWith('#')) return;

    if (line.startsWith('Feature:')) {
      if (name !== '') throw new Error(`${at}: a second Feature line`);
      name = splitComment(line.slice('Feature:'.length)).text;
      if (name === '') throw new Error(`${at}: the Feature has no name`);
      return;
    }

    if (line.startsWith('Scenario:')) {
      const { text, reference } = splitComment(line.slice('Scenario:'.length));
      if (text === '') throw new Error(`${at}: the Scenario has no name`);
      current = { name: text, reference, line: index + 1, steps: [] };
      previousType = null;
      scenarios.push(current);
      return;
    }

    const parsed = STEP_LINE.exec(line);
    // Not blank, not a comment, not a Feature, not a Scenario, not a step: the
    // reader does not understand this file, so it must not pretend to.
    if (parsed === null) throw new Error(`${at}: not a Feature, a Scenario or a step — "${line}"`);
    const [, keyword, text] = parsed;
    if (current === null) throw new Error(`${at}: "${keyword}" outside any Scenario`);
    const type = CONTINUATIONS.has(keyword) ? previousType : keyword;
    if (type === null) throw new Error(`${at}: "${keyword}" continues a step that never began`);
    previousType = type;
    current.steps.push({ keyword, type, text, line: index + 1 });
  });

  if (name === '') throw new Error(`${label}: no Feature line`);
  return { name, scenarios };
}

/** Every definition whose pattern matches `text`. A `g` flag is refused: it
 * carries lastIndex between calls, so the same pattern would match a step and
 * then miss the identical step in the next scenario. */
const matching = (definitions, text) =>
  definitions.filter(({ text: pattern }) => {
    if (pattern.global) throw new Error(`step pattern ${pattern} must not be global`);
    return pattern.test(text);
  });

/** @see PUBLIC INTERFACE. */
export function matchStep(definitions, step) {
  const found = matching(definitions, step.text);
  if (found.length === 0) throw new Error(`no step definition matches: ${stepLabel(step)}`);
  if (found.length > 1) {
    throw new Error(
      `${found.length} step definitions match: ${stepLabel(step)} — ${found.map((d) => d.text).join(', ')}`,
    );
  }
  const [definition] = found;
  return { definition, args: definition.text.exec(step.text).slice(1) };
}

/** @see PUBLIC INTERFACE. */
export const unusedDefinitions = (definitions, steps) =>
  definitions.filter((definition) => !steps.some((step) => definition.text.test(step.text)));
