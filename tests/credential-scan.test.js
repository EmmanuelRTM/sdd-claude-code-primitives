// Task T11 (specs/001-youtube-dashboard/tasks.md) — the credential scan.
//
// R4.1: "The browser-delivered assets SHALL NOT contain the provider API key."
// design.md § Test strategy: "R4.1 → static scan test: no key substring in
// built public assets". design.md § Configuration & secrets: "No key ever
// appears in public/ (verified by test, R4.1)."
//
// WHY THIS FILE IS SHAPED THE WAY IT IS — the vacuity problem, stated plainly.
// The literal reading of R4.1 ("no file under public/ contains the configured
// key") is TRIVIALLY TRUE whenever no key is configured, which is how CI runs.
// A guard that passes because there is nothing to find proves nothing and rots
// into a no-op. So the thing under test here is THE SCANNER, not its verdict:
//   1. filesContainingSecret() is proven against a fixture tree where a known
//      synthetic key IS planted — in html, css, json, a source map, a nested
//      .js and a binary — and against near-misses it must NOT report.
//   2. credentialOffenders(), the very call the R4.1 assertion makes, is proven
//      on a fixture tree carrying two stand-in secrets: it names every file
//      holding one, at any depth, by path and never by value. A scan that
//      always returned [], stopped recursing or stopped at the first secret
//      fails that test — and the scan is separately proven AIMED at the
//      directory the server serves, and to reach the shipped assets in it.
//   3. Only then does the verdict mean something: no configured key value
//      (from the environment, and from a local .env) appears in any byte under
//      public/. That the search really is applied to every configured secret —
//      a developer's real key included — is asserted by index, never by value.
//
// AND THE SUITE ITSELF IS HARMLESS, asserted rather than assumed. It writes
// NOTHING into public/ and nothing anywhere in the repository. Proving teeth by
// planting files in the tree under test would mean deleting files in the tree
// under test, in a hook, before any assertion could report what went missing —
// so teeth are proven on throwaway trees that tests/support/temp-tree.js makes
// under the system temporary directory, fills and removes. That helper is one
// of exactly three files of this suite permitted to name a writer at all;
// tests/credential-scan.blast-radius.test.js holds that line, over CALLEES
// rather than over paths, and pins public/ to what git tracks at run time. No
// configured secret value is ever written to disk either — a test for "no key
// under public/" that can leave a key under public/ is worse than no test.
//
// THE SUITE IS THREE FILES plus its tools, because together they run well past
// constitution P6's 500-line cap (T8 and T9 set the precedent for the split).
// The seam is what each one judges:
//   • this file            the scanner, and the R4.1 verdict it pronounces;
//   • …assets.test.js      the static properties of the shipped assets — that
//                          none can REACH a server-side secret at run time,
//                          and that the key's real home is not among them;
//   • …blast-radius.test.js  what the suite itself can do to the tree it judges.
// Tools live under tests/support/: credential-scan.js (the scanner),
// suite-guard.js (the no-write invariant), temp-tree.js, read-only-git.js and
// fs-writers.js. Each is documented at its point of definition.
//
// NOT owned here: that .env.example carries no credential and that .env is
// git-ignored (T1, tests/scaffold.test.js); that the key never appears in a log
// line, an error or a stack (T3a); that the server refuses to start (T2/T6a).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PUBLIC_DIR } from '../server/index.js';
import {
  MIN_SCANNABLE_SECRET, PUBLIC_DIR, ROOT, configuredSecrets, credentialOffenders,
  dotenvKey, filesContainingSecret, isScannable, stripHtmlComments, stripJsComments,
  walkFiles,
} from './support/credential-scan.js';
import { withTempTree } from './support/temp-tree.js';

// Obviously synthetic, deliberately NOT shaped like a Google API key ("AIza…"),
// so this file can never be mistaken for a leak by a scanner — its own included.
// They stand in for a credential inside throwaway temp trees; a REAL configured
// key is never written anywhere, by this file or by anything it calls.
const PLANTED_KEY = 'SYNTHETIC-PLANTED-KEY-t11-not-a-credential-0123456789';
const STAND_IN_KEY = 'stand-in-key-t11-not-a-credential-0123456789';

// ============================================================================
// 1. The scanner is the thing under test.
// ============================================================================

describe('T11 the credential scanner itself (anti-vacuity)', () => {
  /** A throwaway tree with the key planted in every kind of asset, and decoys. */
  const FIXTURE_TREE = {
    'index.html': `<script>const k="${PLANTED_KEY}";</script>`,
    'app.css': `/* ${PLANTED_KEY} */ body{color:red}`,
    'config.json': JSON.stringify({ apiKey: PLANTED_KEY }),
    'bundle.js.map': `{"sourcesContent":["${PLANTED_KEY}"]}`,
    'js/deep/nested.js': `export const K = '${PLANTED_KEY}';`,
    // A binary asset: the key's bytes are not valid UTF-8 text around here.
    'logo.png': Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]), Buffer.from(PLANTED_KEY),
    ]),
    // Decoys that must NOT be reported: a prefix of the key, and clean content.
    'near-miss.js': `const almost = '${PLANTED_KEY.slice(0, -4)}';`,
    'js/clean.js': 'export const clean = true;',
    // Sorts BEFORE everything under js/ ('-' < '/') while a depth-first walk
    // would emit it after: the one entry that tells a sorted result from an
    // accidental one, and every assertion here compares ordered arrays.
    'js-extra.txt': 'no key here',
  };

  it('reports exactly the files that contain the key, at any depth and any type', () => {
    withTempTree(FIXTURE_TREE, (root) => {
      expect(filesContainingSecret(root, PLANTED_KEY)).toEqual([
        'app.css',
        'bundle.js.map',
        'config.json',
        'index.html',
        'js/deep/nested.js',
        'logo.png',
      ]);
      // ...and the tree really did hold more files than that, so "exactly"
      // bites — listed in full, and in the sorted order the scanner promises.
      expect(walkFiles(root)).toEqual([
        'app.css',
        'bundle.js.map',
        'config.json',
        'index.html',
        'js-extra.txt',
        'js/clean.js',
        'js/deep/nested.js',
        'logo.png',
        'near-miss.js',
      ]);
      expect(filesContainingSecret(root, 'a-key-that-was-never-planted-anywhere')).toEqual([]);
    });
  });

  it('refuses a secret too short to be scanned for, instead of returning nothing', () => {
    withTempTree({ '.env': 'YOUTUBE_API_KEY=short\n' }, (root) => {
      // The boundary is PINNED at 8 and checked from both sides by literal
      // length, so lowering the constant reds here instead of quietly sliding.
      expect(MIN_SCANNABLE_SECRET).toBe(8);
      expect(() => filesContainingSecret(root, '')).toThrow(/refusing to scan/);
      expect(() => filesContainingSecret(root, 'key')).toThrow(/refusing to scan/);
      expect(() => filesContainingSecret(root, '1234567')).toThrow(/refusing to scan/);
      expect(() => filesContainingSecret(root, '12345678')).not.toThrow();
      expect(isScannable('1234567')).toBe(false);
      expect(isScannable('12345678')).toBe(true);
      expect(isScannable('')).toBe(false);
      expect(isScannable(null)).toBe(false);
      expect(isScannable(STAND_IN_KEY)).toBe(true);

      // The asymmetry with configuredSecrets() is deliberate, and both halves
      // are asserted side by side here: ASKING to scan for something too short
      // throws (the answer would be noise), while a too-short CANDIDATE
      // collected from a .env is dropped — a placeholder must not red the
      // suite, and dropping it cannot hide a real key, which is longer.
      expect(() => configuredSecrets(join(root, '.env'))).not.toThrow();
      // Asserted as a BOOLEAN, never as the collected list: this machine's real
      // YOUTUBE_API_KEY may be in that list, and a failure diff must not print it.
      expect(configuredSecrets(join(root, '.env')).includes('short')).toBe(false);
    });
  });

  it('is aimed at the directory the server actually serves to browsers', () => {
    // If server/index.js ever serves a different directory, R4.1's scan must
    // follow it rather than keep judging the old one.
    expect(PUBLIC_DIR).toBe(DEFAULT_PUBLIC_DIR);
  });

  it('reaches the shipped assets when it walks public/', () => {
    const files = walkFiles(PUBLIC_DIR);
    expect(files).toEqual(
      expect.arrayContaining(['index.html', 'js/api.js', 'js/main.js', 'js/ui.js']),
    );
  });

  it('strips comments so prose about server/ can neither mask nor red a scan', () => {
    expect(stripJsComments("/* server/config.js */ const a = 1;")).toBe(' const a = 1;');
    expect(stripJsComments('  // process.env is server-side\nconst b = 2;')).toBe('\nconst b = 2;');
    // Mid-line: never stripped, so a URL in a string survives intact.
    expect(stripJsComments("const u = 'https://youtube.com/watch';"))
      .toBe("const u = 'https://youtube.com/watch';");
    expect(stripHtmlComments('<!-- T11 scans for server/config.js --><p>x</p>')).toBe('<p>x</p>');
    expect(stripHtmlComments('<p>kept</p>')).toBe('<p>kept</p>');
  });
});

// ============================================================================
// 2. R4.1 itself — the verdict, and the call that pronounces it.
// ============================================================================

describe('T11 R4.1: no provider key in any browser-delivered asset', () => {
  it('names every file carrying any of the secrets it is given, and only by path', () => {
    // THE red-then-green of this task: the exact call the verdict below makes,
    // shown FINDING secrets before it is trusted to report none — on a
    // throwaway tree, with stand-ins, never in public/ and never a real key.
    withTempTree({
      'index.html': `<b>${STAND_IN_KEY}</b>`,
      'js/app.js': `const k = '${PLANTED_KEY}';`,
      'js/clean.js': 'export const clean = true;',
    }, (root) => {
      // Both secrets are searched for, at the root and nested: a scan that
      // stopped at the first would report only one of these two files.
      expect(credentialOffenders(root, [STAND_IN_KEY, PLANTED_KEY])).toEqual([
        'index.html carries a configured credential',
        'js/app.js carries a configured credential',
      ]);
      // Reversing the secrets reverses the report, which is what tells "each
      // secret was scanned for" apart from "the tree was listed once".
      expect(credentialOffenders(root, [PLANTED_KEY, STAND_IN_KEY])).toEqual([
        'js/app.js carries a configured credential',
        'index.html carries a configured credential',
      ]);
      // A message never carries the value it found — not into a CI log, not
      // into a failure diff. That is what makes scanning for a real key safe.
      for (const message of credentialOffenders(root, [STAND_IN_KEY, PLANTED_KEY])) {
        expect(message).not.toContain(STAND_IN_KEY);
        expect(message).not.toContain(PLANTED_KEY);
      }
      // ...and a secret that is not there is not reported.
      expect(credentialOffenders(root, ['a-key-that-was-never-planted-anywhere'])).toEqual([]);
    });
  });

  it('finds no configured key value in any byte under public/', () => {
    // THE R4.1 verdict. configuredSecrets() is empty on CI, where nothing is
    // configured; the two synthetic stand-ins keep the scan executing there,
    // and being TWO they also prove the search really iterates rather than
    // stopping at the first. A real environment or .env value is scanned for as
    // well — held in memory, written nowhere, reported only by PATH.
    const secrets = [...new Set([STAND_IN_KEY, PLANTED_KEY, ...configuredSecrets()])];
    expect(secrets.length).toBeGreaterThanOrEqual(2);
    expect(secrets.every(isScannable)).toBe(true);
    // The tree it judges is not empty, so an empty report is a real answer.
    expect(walkFiles(PUBLIC_DIR).length).toBeGreaterThan(0);

    // The scan really is applied to EVERY configured secret, a developer's own
    // key included. The delegate records the INDEX of each secret it is handed
    // — never the value — so a search that stopped at the first, repeated one,
    // or altered what it was given reds without printing a credential.
    const applied = [];
    const recording = (root, secret) => {
      applied.push(secrets.indexOf(secret));
      return filesContainingSecret(root, secret);
    };
    expect(credentialOffenders(PUBLIC_DIR, secrets, recording)).toEqual([]);
    expect(applied).toEqual(secrets.map((_, index) => index));

    // ...and the verdict itself, pronounced by the default scanner.
    expect(credentialOffenders(PUBLIC_DIR, secrets)).toEqual([]);
  });

  it('collects the key from the environment and from a local .env, when set', () => {
    // Kills the silent "there is nothing to scan for" mutant: on CI both
    // sources are empty, so without this the plumbing from environment and
    // .env into the scan above could be severed and nothing would notice.
    withTempTree({ '.env': `YOUTUBE_API_KEY=${STAND_IN_KEY}\nPORT=3000\n` }, (dir) => {
      const envFile = join(dir, '.env'); // never the repository's own .env
      const before = process.env.YOUTUBE_API_KEY;
      try {
        process.env.YOUTUBE_API_KEY = `  ${PLANTED_KEY}  `; // trimmed, per config.js
        expect(configuredSecrets(envFile)).toEqual([PLANTED_KEY, STAND_IN_KEY]);

        delete process.env.YOUTUBE_API_KEY;
        expect(configuredSecrets(envFile)).toEqual([STAND_IN_KEY]);
        expect(configuredSecrets(join(dir, 'absent'))).toEqual([]);

        // A placeholder nobody could call a credential is dropped, not scanned
        // for: a 1-character substring would report the whole tree.
        process.env.YOUTUBE_API_KEY = 'x';
        expect(configuredSecrets(join(dir, 'absent'))).toEqual([]);
      } finally {
        if (before === undefined) delete process.env.YOUTUBE_API_KEY;
        else process.env.YOUTUBE_API_KEY = before;
      }
    });
  });

  it('reads a key out of a dotenv file the way a developer writes one', () => {
    // Proven both ways, because on CI there is no .env to read and an unproven
    // parser would silently return null for every shape a developer uses.
    expect(dotenvKey('PORT=3000\nYOUTUBE_API_KEY=plain-value-123\n')).toBe('plain-value-123');
    expect(dotenvKey('export YOUTUBE_API_KEY="quoted-value-123"')).toBe('quoted-value-123');
    expect(dotenvKey("YOUTUBE_API_KEY='single-quoted-123'  ")).toBe('single-quoted-123');
    expect(dotenvKey('# YOUTUBE_API_KEY=commented-out\nPORT=3000')).toBe(null);
    expect(dotenvKey(readFileSync(join(ROOT, '.env.example'), 'utf8'))).toBe(null);
  });
});
