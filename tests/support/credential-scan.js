// Shared by the T11 suite (tasks.md T11, R4.1) — the scanner itself, split out
// of tests/credential-scan.test.js so every file stays under constitution P6's
// 500-line cap, the way T8 and T9 split theirs. NOT a test file: it defines the
// tools, tests/credential-scan.test.js proves they work and pronounces the
// verdict. Every export is documented at the point of definition (P6).
//
// R4.1: "The browser-delivered assets SHALL NOT contain the provider API key."
// design.md § Test strategy: "static scan test: no key substring in built
// public assets".
//
// TWO SAFETY RULES BIND EVERYTHING IN THIS FILE, and both are machine-checked
// rather than merely intended:
//   1. Nothing here writes, moves or deletes anything inside the repository.
//      The tree under test is only ever READ. A scan that plants files in
//      public/ to prove it has teeth is a scan that deletes files in public/,
//      and it does that in a hook, before any assertion can report the loss.
//      Teeth are proven on throwaway temp trees instead — made, filled and
//      removed by tests/support/temp-tree.js, the one helper allowed to write.
//      tests/credential-scan.blast-radius.test.js asserts that this file names
//      no writer and imports no way to obtain one, so the rule cannot lapse.
//   2. No configured credential value is ever written to disk. Secrets are
//      compared in memory and reported by PATH only — never by value, not in a
//      probe file, not in an assertion message, not in a failure diff.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root, resolved from this file rather than from cwd. */
export const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * The browser-delivered assets of R4.1. The suite asserts this is the very
 * directory server/index.js serves (DEFAULT_PUBLIC_DIR), so the scan follows
 * the served directory instead of clearing a stale one.
 */
export const PUBLIC_DIR = join(ROOT, 'public');

// --- the scanner ------------------------------------------------------------

/**
 * Every file under `root`, as paths relative to `root` with '/' separators,
 * sorted. Recursive and filters NOTHING: an html, css, json, source map or
 * image can carry a credential exactly as well as a .js file can, and every one
 * of them is served to the browser. Walks the tree the way
 * tests/scaffold.test.js walks the repo (readdirSync withFileTypes + flatMap),
 * minus its skip-list, which has nothing to skip inside public/.
 */
export const walkFiles = (root) => {
  const walk = (dir, prefix) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory() ? walk(join(dir, entry.name), relative) : [relative];
    });
  return walk(root, '').sort();
};

/**
 * A secret shorter than this is not scanned for: a substring that short is
 * matched by ordinary content (scanning for "key" would report every file), and
 * scanning for '' would match everything.
 *
 * The two callers treat a short value DIFFERENTLY, and the asymmetry is
 * deliberate — it is the difference between a caller demanding an answer and a
 * caller offering a candidate:
 *   • filesContainingSecret() THROWS. Someone asked for a verdict that would be
 *     noise; returning [] would look like "clean" and rot into a silent no-op.
 *   • configuredSecrets() DROPS. A placeholder like YOUTUBE_API_KEY=x in a
 *     developer's local .env must not red the suite, and dropping it cannot
 *     hide a real credential: no real provider key is this short.
 * Both halves are pinned in the test "refuses a secret too short to be scanned
 * for, instead of returning nothing", including the value of this constant.
 */
export const MIN_SCANNABLE_SECRET = 8;

/**
 * Relative paths of every file under `root` whose BYTES contain `secret`.
 * EVERY file: no extension filter, so a key inside an image, a font, a minified
 * bundle or a source map is caught as surely as one in source — and comparing
 * bytes means no binary asset has to be decoded into text first. Throws for a
 * secret too short to scan for (see MIN_SCANNABLE_SECRET) rather than returning
 * a meaningless []. Reads only.
 */
export const filesContainingSecret = (root, secret) => {
  if (typeof secret !== 'string' || secret.length < MIN_SCANNABLE_SECRET) {
    throw new Error(
      `refusing to scan for a secret of fewer than ${MIN_SCANNABLE_SECRET} characters: `
      + 'the result would be noise, not a verdict',
    );
  }
  const needle = Buffer.from(secret, 'utf8');
  return walkFiles(root).filter((file) => readFileSync(join(root, file)).includes(needle));
};

/** True when `value` is long enough for filesContainingSecret to accept it. */
export const isScannable = (value) =>
  typeof value === 'string' && value.length >= MIN_SCANNABLE_SECRET;

/**
 * The R4.1 verdict for `root`: one message per file carrying any of `secrets`,
 * naming the FILE and never the value — so a real credential cannot reach a
 * test report, a CI log or a failure diff. Empty means clean.
 *
 * `search` is the scan applied to each secret. It is a parameter for exactly
 * one reason: a test can pass a delegate that RECORDS which secrets the scan
 * was applied to (by index, never by value) and so prove the search really
 * reaches every configured secret, including a developer's real key, without
 * that value ever leaving memory. The default is the real scanner.
 */
export const credentialOffenders = (root, secrets, search = filesContainingSecret) =>
  secrets.flatMap((secret) =>
    search(root, secret).map((file) => `${file} carries a configured credential`));

// --- what counts as a secret on this machine --------------------------------

/**
 * YOUTUBE_API_KEY as configured in the environment, trimmed; null when unset.
 * Internal: configuredSecrets() is the only caller, and the only thing worth
 * exporting, because a bare exported getter for a credential invites use.
 */
const environmentKey = () => {
  const value = (process.env.YOUTUBE_API_KEY ?? '').trim();
  return value === '' ? null : value;
};

/**
 * The YOUTUBE_API_KEY value assigned in a dotenv-style file's text, or null.
 * Accepts `export ` and surrounding quotes; ignores commented-out lines. Used
 * to scan for a developer's REAL local key (.env is git-ignored, so on CI there
 * is nothing to read). The value is never printed: only offending file PATHS
 * ever reach an assertion message.
 */
export const dotenvKey = (text) => {
  const line = text.match(/^[ \t]*(?:export[ \t]+)?YOUTUBE_API_KEY[ \t]*=[ \t]*(.*)$/m);
  if (!line) return null;
  const value = line[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  return value === '' ? null : value;
};

/**
 * Every credential value worth scanning public/ for on THIS machine: the
 * environment's, and the one in `envFile` when that file exists (a developer's
 * local .env — git-ignored, so there is none on CI). Values too short to scan
 * for are DROPPED here rather than thrown on; see MIN_SCANNABLE_SECRET for why
 * that differs from filesContainingSecret. The values are returned for an
 * in-memory comparison and are never written anywhere.
 * `envFile` is a parameter so this can be exercised without reading, or going
 * anywhere near, a real .env.
 */
export const configuredSecrets = (envFile = join(ROOT, '.env')) => {
  const candidates = [
    environmentKey(),
    existsSync(envFile) ? dotenvKey(readFileSync(envFile, 'utf8')) : null,
  ];
  return candidates.filter(isScannable);
};

// --- source-level checks: nothing under public/ reaches a server secret ------

/** JS with its comments removed, so prose about server/ can neither mask nor red a scan. */
export const stripJsComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

/** HTML with its comments removed, for the same reason. */
export const stripHtmlComments = (source) => source.replace(/<!--[\s\S]*?-->/g, '');

/**
 * References only a server can resolve, by name. Every one of them is a way a
 * browser-delivered file could try to obtain the key at run time, and none of
 * them belongs in public/ — the key reaches nothing past server/config.js and
 * the service that calls the provider. Internal: serverOnlyReferences() is the
 * interface, and the suite proves each pattern bites through it.
 */
const SERVER_ONLY_PATTERNS = [
  ['a node: builtin import', /['"]node:/],
  ['a CommonJS require()', /\brequire\s*\(/],
  ['a server/ module path', /\bserver\//],
  ['process.env', /process\.env/],
  ['a provider SDK (googleapis)', /googleapis/],
];

/** The labels of every SERVER_ONLY_PATTERN `code` matches. */
export const serverOnlyReferences = (code) =>
  SERVER_ONLY_PATTERNS.filter(([, pattern]) => pattern.test(code)).map(([label]) => label);

/** Every module specifier `code` imports from, static or dynamic. */
export const importSpecifiers = (code) =>
  [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*[(\s]\s*['"]([^'"]+)['"]/g)]
    .map((match) => match[1] ?? match[2]);

/**
 * True when a browser loading a file from public/ could resolve `specifier`:
 * relative, root-absolute, a URL or a data: URL. A BARE specifier ('express',
 * '@scope/pkg') and a 'node:' builtin resolve only server-side, and a file that
 * asks for either is not a browser-delivered asset at all.
 */
export const isBrowserResolvable = (specifier) =>
  /^(?:\.{1,2}\/|\/|https?:\/\/|data:)/.test(specifier);

/** The body of every inline <script> — a script with content instead of a src. */
export const inlineScriptBodies = (html) =>
  [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1])
    .filter((body) => body.trim() !== '');

/** Every <script src="…"> value. */
export const scriptSources = (html) =>
  [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]);

/**
 * True when the file at `path` is text: no NUL byte, and bytes that survive a
 * UTF-8 round trip. Only the SOURCE-level checks need this — a font or an image
 * has no imports to judge — while the byte-level secret scan reads every file
 * regardless, binary included.
 */
export const isTextFile = (path) => {
  const bytes = readFileSync(path);
  if (bytes.includes(0)) return false;
  return Buffer.compare(Buffer.from(bytes.toString('utf8'), 'utf8'), bytes) === 0;
};

/** True for a dotenv file of any flavour: .env, .env.local, .env.example. */
export const isEnvFileName = (name) => /^\.env(\.|$)/.test(name);

/** The last segment of a '/'-separated relative path. */
export const baseName = (file) => file.split('/').pop();

/**
 * Every dotenv file under `root`, at any depth. The key's real home must not be
 * among the browser-delivered assets; this is the call that says whether it is.
 */
export const envFilesUnder = (root) =>
  walkFiles(root).filter((file) => isEnvFileName(baseName(file)));

// The suite's own blast radius is not judged here: it is stated over CALLEES
// in tests/support/suite-guard.js, because a rule about the PATH a call
// receives is defeated by a single alias. See that file for the argument, and
// tests/credential-scan.blast-radius.test.js for the verdict.
