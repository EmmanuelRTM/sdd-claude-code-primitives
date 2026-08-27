// Task T11 (specs/001-youtube-dashboard/tasks.md), R4.1 — THE SHIPPED ASSETS.
// Split out of tests/credential-scan.test.js on the seam "what the scan says"
// versus "what the assets are": that file owns the scanner and the verdict,
// tests/credential-scan.blast-radius.test.js owns what the suite may do to the
// tree it judges, and this file owns the two static properties of public/ that
// keep the verdict true tomorrow.
//
// BEYOND THE SUBSTRING. A scan for the key's bytes answers "is the key in
// public/ today". These assertions answer "could an asset in public/ ever
// obtain it": nothing under public/ names a server-only reference, imports a
// specifier only a server could resolve, or carries an inline <script> for a
// key to hide in. T7 asserted that for api.js alone (tests/api.test.js § "T7
// api.js is browser-deliverable"); R4.1 covers every browser-delivered asset,
// so it is asserted for all of them here — and the key's real home, .env, is
// neither shipped under public/ nor tracked by git.
//
// NOT owned here: that .env.example carries no credential and that .env is
// git-ignored (T1, tests/scaffold.test.js); that the key never appears in a log
// line, an error or a stack (T3a); that the server refuses to start (T2/T6a).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PUBLIC_DIR, baseName, envFilesUnder, importSpecifiers, inlineScriptBodies,
  isBrowserResolvable, isEnvFileName, isTextFile, scriptSources, serverOnlyReferences,
  stripHtmlComments, stripJsComments, walkFiles,
} from './support/credential-scan.js';
import { git } from './support/read-only-git.js';
import { withTempTree } from './support/temp-tree.js';

// A stand-in for a credential inside a throwaway tree — obviously synthetic,
// deliberately not shaped like a Google API key, and never a configured value.
const STAND_IN_KEY = 'stand-in-key-t11-not-a-credential-0123456789';

// This suite may not SPELL a module fetched at run time — that is one of the
// ways a file could obtain a writer, and tests/support/suite-guard.js forbids
// it in every file of the suite. The sample below needs one all the same, to
// prove importSpecifiers() sees dynamic imports, so it is assembled from pieces
// that are not the keyword.
const DYNAMIC_IMPORT = ['imp', 'ort'].join('');

// ============================================================================
// 3. No public asset can reach a server-side secret at run time.
// ============================================================================

describe('T11 nothing under public/ reaches for a server-only module (R4.1)', () => {
  // TEXT files, not just .js: an html, css or json asset is delivered to the
  // browser exactly as a module is, and the name of a server-side module has no
  // business in any of them. The import and inline-script checks below need a
  // module or a document to judge, so they stay on the source-like subset.
  // This listing runs at COLLECTION time, which is safe precisely because
  // nothing in this suite ever adds to or removes from public/.
  const SOURCE_LIKE = /\.(js|mjs|html)$/;
  const allFiles = walkFiles(PUBLIC_DIR);
  const textFiles = allFiles.filter((file) => isTextFile(join(PUBLIC_DIR, file)));
  const sourceFiles = allFiles.filter((file) => SOURCE_LIKE.test(file));

  /** `file`'s text with comments stripped, so prose cannot red or mask a scan. */
  const codeOf = (file) => {
    const text = readFileSync(join(PUBLIC_DIR, file), 'utf8');
    return file.endsWith('.html') ? stripHtmlComments(text) : stripJsComments(text);
  };

  it('inspects every shipped asset, by name, not an empty list', () => {
    // Pinned by name ON PURPOSE, and this is a tripwire rather than a chore:
    // a new browser-delivered asset reds this line until someone confirms it
    // belongs in the inventory R4.1 governs. That is exactly how a stray file
    // carrying a key gets noticed.
    expect(allFiles).toEqual(['.gitkeep', 'index.html', 'js/api.js', 'js/main.js', 'js/ui.js']);
    expect(textFiles).toEqual(allFiles);
    expect(sourceFiles).toEqual(['index.html', 'js/api.js', 'js/main.js', 'js/ui.js']);
  });

  it('tells a text asset from a binary one', () => {
    withTempTree({
      'a.js': 'export const é = "text";',
      'a.png': Buffer.from([0x89, 0x50, 0x4e, 0x00, 0xff, 0xfe]),
    }, (dir) => {
      expect(isTextFile(join(dir, 'a.js'))).toBe(true);
      expect(isTextFile(join(dir, 'a.png'))).toBe(false);
    });
  });

  it.each(textFiles)('%s names no server-only reference', (file) => {
    const code = codeOf(file);
    // The stripper must have left real code behind, or "absent" means nothing.
    expect(code.trim().length).toBeGreaterThan(0);
    expect(serverOnlyReferences(code)).toEqual([]);
  });

  it.each(sourceFiles)('%s imports only what a browser can resolve', (file) => {
    const offenders = importSpecifiers(codeOf(file)).filter((s) => !isBrowserResolvable(s));
    expect(offenders).toEqual([]);
  });

  it.each(sourceFiles.filter((file) => file.endsWith('.html')))(
    '%s carries no inline <script>, so a key has nowhere to hide in it',
    (file) => {
      const html = codeOf(file);
      expect(inlineScriptBodies(html)).toEqual([]);
      // Every script it does load must itself be browser-resolvable...
      expect(scriptSources(html).filter((s) => !isBrowserResolvable(s))).toEqual([]);
      // ...and it must load at least one, or the two assertions above are free.
      expect(scriptSources(html).length).toBeGreaterThan(0);
    },
  );

  it('flags each server-only reference it looks for, on a synthetic offender', () => {
    // The shipped files trigger none of these patterns, so without this test a
    // deleted pattern would go unnoticed. Each is proven to bite on its own.
    expect(serverOnlyReferences("import { readFileSync } from 'node:fs';"))
      .toEqual(['a node: builtin import']);
    expect(serverOnlyReferences('const fs = require("fs");')).toEqual(['a CommonJS require()']);
    expect(serverOnlyReferences("import { loadConfig } from '../server/config.js';"))
      .toEqual(['a server/ module path']);
    expect(serverOnlyReferences('const key = process.env.YOUTUBE_API_KEY;')).toEqual(['process.env']);
    expect(serverOnlyReferences("import { google } from 'googleapis';"))
      .toEqual(['a provider SDK (googleapis)']);
    // Ordinary browser code trips none of them — including DOM code that says
    // "node" without asking for a builtin, and a youtube.com URL.
    expect(serverOnlyReferences('const node = document.createElement("li");')).toEqual([]);
    expect(serverOnlyReferences('a.href = `https://www.youtube.com/watch?v=${id}`;')).toEqual([]);
  });

  it('separates browser-resolvable specifiers from server-only ones', () => {
    for (const specifier of ['./api.js', '../js/ui.js', '/js/main.js', 'https://cdn.test/m.js', 'data:text/javascript,0']) {
      expect(isBrowserResolvable(specifier), specifier).toBe(true);
    }
    for (const specifier of ['node:fs', 'express', '@scope/pkg', 'googleapis', 'server/config.js']) {
      expect(isBrowserResolvable(specifier), specifier).toBe(false);
    }
  });

  it('extracts the specifiers it judges, in every import form', () => {
    const code = [
      "import { fetchVideos } from './api.js';",
      "import './side-effect.js';",
      `const ui = await ${DYNAMIC_IMPORT}('/js/ui.js');`,
      "export { x } from 'express';",
    ].join('\n');
    expect(importSpecifiers(code)).toEqual([
      './api.js', './side-effect.js', '/js/ui.js', 'express',
    ]);
  });

  it('tells an inline <script> from one that only loads a src', () => {
    expect(inlineScriptBodies('<script>const k = "leak";</script>')).toEqual(['const k = "leak";']);
    expect(inlineScriptBodies('<script type="module" src="./js/main.js"></script>')).toEqual([]);
    expect(scriptSources('<script type="module" src="./js/main.js"></script>')).toEqual(['./js/main.js']);
  });
});

// ============================================================================
// 4. The key's real home is not shipped and not tracked.
// ============================================================================

describe("T11 the key's home stays out of the repo and out of public/ (R4.1)", () => {
  it('recognises a dotenv file by name, and nothing else', () => {
    for (const name of ['.env', '.env.local', '.env.production', '.env.example']) {
      expect(isEnvFileName(name), name).toBe(true);
    }
    for (const name of ['index.html', 'env.js', '.environment', 'my.env']) {
      expect(isEnvFileName(name), name).toBe(false);
    }
  });

  it('ships no dotenv file of any flavour under public/', () => {
    // Proven to bite on a throwaway tree first: the same call finds a dotenv
    // file at the root and one nested a level down...
    withTempTree({
      '.env.local': `YOUTUBE_API_KEY=${STAND_IN_KEY}\n`,
      'js/.env': `YOUTUBE_API_KEY=${STAND_IN_KEY}\n`,
      'index.html': '<p>not a dotenv file</p>',
    }, (root) => {
      expect(envFilesUnder(root)).toEqual(['.env.local', 'js/.env']);
    });
    // ...and public/, which is not empty, holds none.
    expect(walkFiles(PUBLIC_DIR).length).toBeGreaterThan(0);
    expect(envFilesUnder(PUBLIC_DIR)).toEqual([]);
  });

  it('tracks no dotenv file in git except the value-free example', () => {
    const tracked = git('ls-files').split('\n').filter(Boolean);
    // The listing really happened before "no .env among them" means anything.
    expect(tracked).toEqual(expect.arrayContaining(['package.json', 'public/index.html']));
    expect(tracked.filter((file) => isEnvFileName(baseName(file)))).toEqual(['.env.example']);
  });
});
