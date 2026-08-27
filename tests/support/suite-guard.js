// The T11 suite's no-write invariant, machine-checked (tasks.md T11, R4.1).
// Used by tests/credential-scan.blast-radius.test.js, which pronounces the
// verdict; the tools live here so both files stay under constitution P6's
// 500-line cap. Every export is documented at its point of definition.
//
// THE INVARIANT, IN ONE SENTENCE: the files this suite is made of cannot write
// to the repository, because they never name a writer and never import one.
//
// It is stated over CALLEES, not over paths, and that is the whole point. A
// rule about what a call RECEIVES ("nothing may hand PUBLIC_DIR to a writer")
// is defeated by one line — `const d = PUBLIC_DIR` — and equally by a template
// literal, an object property, an array element, a default parameter, a helper
// that returns the path, or a child process already cwd'd to the repository
// root. A rule about what a call IS cannot be dodged that way: to write, a file
// must name its writer. The one remaining escape, taking a writer off a module
// object without ever spelling it, needs that module object first — so the
// import side of this file closes it, and the two halves together mean no
// writing capability is reachable at all, whatever the path expression says.
//
// The file list is DERIVED, never written down: the entry points are LISTED out
// of tests/, and everything they import, directly or transitively, is pulled in
// with them. A guard that iterates a hand-maintained list can be disabled by
// emptying the list, and a third file added beside it escapes the scan entirely.
// Both holes close here — and the derived list is asserted against the files it
// must contain, so a derivation that returned nothing reds instead of passing.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { ROOT, stripJsComments } from './credential-scan.js';
import {
  CAPABILITY_ESCAPES, FS_WRITER_NAMES, IMPORTABLE_BUILTINS, IMPORTABLE_PACKAGES,
  READ_ONLY_FS_BINDINGS,
} from './fs-writers.js';

/** The directory the suite's own files live in. */
export const TESTS_DIR = join(ROOT, 'tests');

/** Names an entry point of this suite: credential-scan.test.js and its splits. */
const T11_ENTRY = /^credential-scan[\w.-]*\.test\.js$/;

/**
 * The suite's entry points, LISTED from `dir` instead of written down, so a new
 * credential-scan*.test.js is scanned the moment it exists rather than when
 * someone remembers to add it.
 */
export const entryFiles = (dir = TESTS_DIR) =>
  readdirSync(dir).filter((name) => T11_ENTRY.test(name)).sort();

/** True when `code` mentions `identifier` as a whole word, member access included. */
const names = (code, identifier) =>
  new RegExp(String.raw`(?<![\w$])${identifier}(?![\w$])`).test(code);

/**
 * Every writer identifier `source` mentions, comments stripped first so prose
 * about a writer (this paragraph included) is not mistaken for one. Member
 * access is NOT excused: `fs.rmSync` names its writer as plainly as `rmSync`.
 */
export const fsWriterMentions = (source) => {
  const code = stripJsComments(source);
  return FS_WRITER_NAMES.filter((name) => names(code, name));
};

// Anchored at the START OF A STATEMENT — beginning of a line, or after a ';'
// or '}' — because that is the only place ESM allows an import declaration, and
// because this suite quotes import statements as SAMPLE TEXT when it proves the
// public/ scanner bites. A sample sits inside a string, never at a statement
// start, so it is read as the prose it is. A real declaration smuggled onto the
// tail of another statement is still caught: the ';' before it is an anchor.
const STATIC_IMPORT = /(?:^|[;}])\s*(?:import|export)\b([^;]*?)\bfrom\s*['"]([^'"]+)['"]/gm;
const SIDE_EFFECT_IMPORT = /(?:^|[;}])\s*import\s*['"]([^'"]+)['"]/gm;
// A dynamic import is an EXPRESSION and can hide anywhere, so it is matched
// anywhere — which is why the one sample of one in this suite is assembled at
// run time rather than spelled out.
const DYNAMIC_IMPORT = /\bimport\s*\(/;

/** Every module `source` imports, as { clause, specifier }; comments stripped. */
export const moduleImports = (source) => {
  const code = stripJsComments(source);
  return [
    ...[...code.matchAll(STATIC_IMPORT)].map((m) => ({ clause: m[1].trim(), specifier: m[2] })),
    ...[...code.matchAll(SIDE_EFFECT_IMPORT)].map((m) => ({ clause: '', specifier: m[1] })),
  ];
};

/** The bindings an import clause introduces, split by kind. */
export const importClause = (clause) => {
  const block = clause.match(/\{([\s\S]*?)\}/);
  const named = block
    ? block[1].split(',').map((part) => part.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean)
    : [];
  const rest = clause.replace(/\{[\s\S]*?\}/g, '');
  return {
    named,
    namespace: /\*\s*as\s+[\w$]+/.test(rest),
    defaults: rest.replace(/\*\s*as\s+[\w$]+/, '').split(',')
      .map((part) => part.trim()).filter(Boolean),
  };
};

/**
 * Every way `source` could OBTAIN a writer without naming one: a module fetched
 * at run time, a namespace or default import that carries a whole module, a
 * module that has no business here at all, or a node:fs binding that is not on
 * the read-only list. Relative specifiers are skipped — they are the suite's own
 * files, and the closure below scans each of them the same way.
 */
export const importOffenders = (source) => {
  const code = stripJsComments(source);
  const offenders = [];
  if (DYNAMIC_IMPORT.test(code)) offenders.push('fetches a module at run time');
  for (const escape of CAPABILITY_ESCAPES) {
    if (names(code, escape)) offenders.push(`names ${escape}`);
  }
  for (const { clause, specifier } of moduleImports(source)) {
    if (specifier.startsWith('.')) continue;
    if (IMPORTABLE_PACKAGES.includes(specifier)) continue;
    if (!IMPORTABLE_BUILTINS.includes(specifier)) {
      offenders.push(`imports ${specifier}`);
      continue;
    }
    const { named, namespace, defaults } = importClause(clause);
    if (namespace || defaults.length > 0) offenders.push(`imports the whole of ${specifier}`);
    if (specifier === 'node:fs') {
      for (const binding of named) {
        if (!READ_ONLY_FS_BINDINGS.includes(binding)) {
          offenders.push(`imports ${binding} from ${specifier}`);
        }
      }
    }
  }
  return offenders;
};

/**
 * THE CHECK. Every way `source` could write to the repository: a writer it
 * names, and a writer it could reach without naming. Empty means the file is
 * incapable of changing the tree the scan judges.
 */
export const writeCapabilities = (source) => [
  ...fsWriterMentions(source).map((name) => `names ${name}`),
  ...importOffenders(source),
];

/** The relative module specifiers `source` imports. */
export const relativeImports = (source) =>
  moduleImports(source).map(({ specifier }) => specifier).filter((s) => s.startsWith('.'));

/**
 * Every file reachable from `entries` by relative import, inside `dir`:
 * `files` are paths relative to `dir` with '/' separators, sorted; `outside`
 * lists the imports that leave `dir` (they are not followed — another task's
 * module is not this suite's blast radius, and the caller pins them by name).
 */
export const importClosure = (dir, entries) => {
  const files = new Set();
  const outside = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.shift();
    if (files.has(file)) continue;
    files.add(file);
    const full = join(dir, file);
    for (const specifier of relativeImports(readFileSync(full, 'utf8'))) {
      const target = relative(dir, resolve(dirname(full), specifier)).split(sep).join('/');
      if (target.startsWith('..')) outside.add(`${file} imports ${specifier}`);
      else queue.push(target);
    }
  }
  return { files: [...files].sort(), outside: [...outside].sort() };
};

/** The T11 suite's own files and its imports out of tests/, paths relative to ROOT. */
export const suiteClosure = () => {
  const { files, outside } = importClosure(TESTS_DIR, entryFiles());
  return {
    files: files.map((file) => `tests/${file}`),
    outside: outside.map((entry) => `tests/${entry}`),
  };
};

/**
 * The only files of this suite allowed to name a writer, because they ARE the
 * capability: each is small, does one thing, and confines itself at run time —
 * temp-tree.js to a throwaway directory it made under os.tmpdir(),
 * read-only-git.js to git subcommands that cannot change a file, fs-writers.js
 * to data with no imports and no calls. Pinned by name in the suite, exactly as
 * this list is: nothing joins it without an argument made there.
 */
export const GUARDED_HELPERS = [
  'tests/support/fs-writers.js',
  'tests/support/read-only-git.js',
  'tests/support/temp-tree.js',
];

/** The suite's files that must be incapable of writing — every file but the helpers. */
export const scannedFiles = () =>
  suiteClosure().files.filter((file) => !GUARDED_HELPERS.includes(file));

/**
 * Every name `source` exports by declaring it. Used to PIN the surface of the
 * three helpers that may write: their contents are constrained, so their
 * exports must be too, or a fourth export would hand a writer out to the files
 * that are forbidden to name one.
 */
export const exportedNames = (source) =>
  [...stripJsComments(source).matchAll(/^export\s+(?:const|let|function|class)\s+([\w$]+)/gm)]
    .map((match) => match[1]).sort();

/**
 * Every `export { … }` / `export *` in `source` — the forms that pass a binding
 * through without declaring it. A helper that re-exported one of its writers,
 * under any alias, would still name it only where it is allowed to; the suite
 * forbids the form outright instead.
 */
export const indirectExports = (source) =>
  [...stripJsComments(source).matchAll(/^export\s*(?:\{[^}]*\}|\*)[^;]*/gm)]
    .map((match) => match[0].trim().replace(/\s+/g, ' '));

/** The text of a repository file, by path relative to ROOT. Reads only. */
export const sourceOf = (file) => readFileSync(join(ROOT, file), 'utf8');

/**
 * Why `source` is not data: anything it could call, import or construct. Used
 * on fs-writers.js, the module that spells every writer's name — harmlessly,
 * because a module that imports nothing and calls nothing reaches nothing.
 */
export const dataModuleOffences = (source) => {
  const code = stripJsComments(source);
  return [
    ['a call', code.includes('(')],
    ['a template literal', code.includes('`')],
    ['a constructor', /\bnew\b/.test(code)],
    ['an import', /\bimport\b/.test(code)],
  ].filter(([, found]) => found).map(([label]) => label);
};
