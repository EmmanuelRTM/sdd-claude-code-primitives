// Task T1 (specs/001-youtube-dashboard/tasks.md) — scaffold contract test.
//
// Verifies the promises the project makes before any feature code exists:
//  * the module layout of design.md § "Module layout"
//  * the Vitest + Supertest + jsdom tooling of design.md § "Test strategy"
//  * git hygiene for secrets (constitution P5): .env.example is committed and
//    carries no credential value, .env and node_modules are git-ignored, and
//    neither is tracked or would be staged by the next `git add -A`
//  * constitution P6: no hand-written source file over 500 lines
//
// Deliberately NOT verified here: that no credential value appears elsewhere in
// the working tree. R4.1 (no API key in browser-delivered assets) is owned by
// tasks.md T11, which scans public/; public/ holds nothing but .gitkeep at T1.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const abs = (p) => join(ROOT, p);
const read = (p) => readFileSync(abs(p), 'utf8');
const readJson = (p) => JSON.parse(read(p));
const isDir = (p) => existsSync(abs(p)) && statSync(abs(p)).isDirectory();
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

/** True when git would ignore `p`, ignoring whatever is already in the index. */
const gitIgnores = (p) => {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', p], { cwd: ROOT });
    return true;
  } catch {
    return false;
  }
};

/** vitest.config.js as Vitest itself resolves it (an object, per defineConfig). */
const loadVitestConfig = async () => (await import('../vitest.config.js')).default;

// design.md § Module layout. `tests` is deliberately absent: this suite lives
// in tests/, so asserting that tests/ exists can never fail.
describe('T1 module layout (design.md)', () => {
  it.each([
    'server',
    'server/routes',
    'server/services',
    'public',
    'public/js',
  ])('directory %s exists', (dir) => {
    expect(isDir(dir)).toBe(true);
  });
});

// --- engines.node vs. the dependencies actually installed -------------------
// Minimal semver support for the clause shapes our tree declares: "^X.Y.Z",
// ">=X.Y.Z", ">= X". Anything else throws, so an unhandled shape fails loudly
// instead of silently passing.
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const parseVersion = (v) => {
  const [major = 0, minor = 0, patch = 0] = v.split('.').map(Number);
  return [major, minor, patch];
};
const satisfies = (version, range) =>
  range.split('||').some((clause) => {
    const match = /^\s*(\^|>=)\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec(clause);
    if (!match) throw new Error(`unsupported semver clause "${clause}" in "${range}"`);
    const [, operator, major, minor = '0', patch = '0'] = match;
    const floor = [Number(major), Number(minor), Number(patch)];
    if (cmp(parseVersion(version), floor) < 0) return false;
    return operator === '>=' || parseVersion(version)[0] === floor[0];
  });

// Boundaries declared anywhere in the tree, the majors around them, and the
// gaps between a major's .0.0 and its first supported patch (the exact hole
// ">=22" left open: jsdom 30 needs 22.22.2, and rejects 22.0.0 and all of 25).
const PROBE_VERSIONS = [
  '18.0.0', '20.0.0', '20.19.0', '21.0.0',
  '22.0.0', '22.22.1', '22.22.2', '22.99.99',
  '23.0.0', '24.0.0', '24.14.9', '24.15.0', '24.99.99',
  '25.0.0', '25.99.99', '26.0.0', '27.0.0', '28.0.0',
  process.versions.node,
];

// Direct dependencies + devDependencies only. Transitive engine ranges are out
// of scope on purpose: they use clause shapes (lru-cache declares "20 || >=22")
// that `satisfies` above rejects by design, and checking them would need a real
// semver implementation. npm already fails `npm ci` on a transitive conflict.
const directDependencyEngineRanges = () => {
  const pkg = readJson('package.json');
  const names = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ];
  return names
    .map((name) => [name, readJson(`node_modules/${name}/package.json`).engines?.node])
    .filter(([, range]) => Boolean(range));
};

// --- npm script command parsing ---------------------------------------------
// A handful of node flags take their value as a separate token; the rest are
// self-contained (`--watch`) or carry it inline (`--loader=x`).
const NODE_FLAGS_TAKING_A_VALUE = new Set([
  '-r', '--require', '--import', '--loader', '--experimental-loader',
  '-e', '--eval', '-p', '--print', '-C', '--conditions',
]);
const IS_ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * The file an npm script hands to `node`, or undefined when it does not run
 * node directly. Skips leading `VAR=value` env assignments and node's own
 * flags, so `NODE_ENV=production node --watch server/index.js` resolves to
 * `server/index.js` rather than to `--watch` (a false red) or to nothing at
 * all (a false green).
 */
const nodeScriptTarget = (command) => {
  const tokens = String(command ?? '').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && IS_ENV_ASSIGNMENT.test(tokens[i])) i += 1;
  if (tokens[i] !== 'node') return undefined;
  i += 1;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    const flag = tokens[i];
    i += 1;
    if (!flag.includes('=') && NODE_FLAGS_TAKING_A_VALUE.has(flag)) i += 1;
  }
  return tokens[i];
};

/** `"<script> -> <target>"` for every script whose node target does not exist. */
const missingScriptTargets = (scripts) =>
  Object.entries(scripts)
    .map(([name, command]) => [name, nodeScriptTarget(command)])
    .filter(([, target]) => target && !existsSync(abs(target)))
    .map(([name, target]) => `${name} -> ${target}`);

/** True when an npm command runs Vitest once and exits (never in watch mode). */
const isNonWatchingVitest = (command) => {
  const tokens = String(command ?? '').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && IS_ENV_ASSIGNMENT.test(tokens[i])) i += 1;
  if (tokens[i] === 'npx') i += 1;
  if (tokens[i] !== 'vitest') return false;
  const args = tokens.slice(i + 1);
  if (args.includes('watch')) return false;
  return args[0] === 'run' || args.includes('--run');
};

describe('T1 tooling contract (design.md § Test strategy)', () => {
  it('ships a package.json that parses', () => {
    expect(existsSync(abs('package.json'))).toBe(true);
    expect(() => readJson('package.json')).not.toThrow();
  });

  it('is an ESM package', () => {
    expect(readJson('package.json').type).toBe('module');
  });

  it('declares an engines.node range every direct dependency accepts', () => {
    const declared = readJson('package.json').engines?.node ?? '';
    expect(declared).not.toBe('');

    const dependencyRanges = directDependencyEngineRanges();
    expect(dependencyRanges.length).toBeGreaterThan(0);

    const allowed = PROBE_VERSIONS.filter((version) => satisfies(version, declared));
    expect(allowed.length).toBeGreaterThan(0); // the loop below must really run

    const conflicts = allowed.flatMap((version) =>
      dependencyRanges
        .filter(([, range]) => !satisfies(version, range))
        .map(([name, range]) => `Node ${version} is allowed by package.json but rejected by ${name} (${range})`),
    );
    expect(conflicts).toEqual([]);
  });

  it('runs on a Node version its own engines.node range admits', () => {
    const declared = readJson('package.json').engines?.node ?? '';
    expect(satisfies(process.versions.node, declared)).toBe(true);
  });

  it('exposes a non-watching test script (a watch mode would hang CI/hooks)', () => {
    expect(isNonWatchingVitest(readJson('package.json').scripts?.test)).toBe(true);
    // The check is semantic, not a string pin: flags may be added later...
    expect(isNonWatchingVitest('vitest run --coverage')).toBe(true);
    // ...but the watching shapes it exists to catch must still fail.
    expect(isNonWatchingVitest('vitest')).toBe(false);
    expect(isNonWatchingVitest('vitest watch')).toBe(false);
  });

  it('resolves a node script target past env assignments and flags', () => {
    expect(nodeScriptTarget('node server/index.js')).toBe('server/index.js');
    // A plausible T6a/T12 addition must not red merely for carrying a flag.
    expect(nodeScriptTarget('node --watch server/index.js')).toBe('server/index.js');
    expect(nodeScriptTarget('node --import ./register.js server/index.js')).toBe('server/index.js');
    // ...and an env-prefixed command must still be inspected, not skipped.
    expect(nodeScriptTarget('NODE_ENV=production node server/MISSING.js')).toBe('server/MISSING.js');
    expect(nodeScriptTarget('vitest run')).toBeUndefined();
  });

  it('declares no npm script that points at a missing file', () => {
    // Proven against both failure modes before it is trusted on the real file.
    expect(missingScriptTargets({ serve: 'NODE_ENV=production node server/MISSING.js' }))
      .toEqual(['serve -> server/MISSING.js']);
    expect(missingScriptTargets({ dev: 'node --watch vitest.config.js' })).toEqual([]);

    expect(missingScriptTargets(readJson('package.json').scripts ?? {})).toEqual([]);
  });

  it('declares vitest, supertest and jsdom as dev dependencies', () => {
    const dev = Object.keys(readJson('package.json').devDependencies ?? {});
    expect(dev).toEqual(expect.arrayContaining(['vitest', 'supertest', 'jsdom']));
  });

  it('declares express as a runtime dependency', () => {
    const deps = Object.keys(readJson('package.json').dependencies ?? {});
    expect(deps).toContain('express');
  });

  it.each(['supertest', 'jsdom', 'express'])('%s is installed and importable', async (mod) => {
    await expect(import(/* @vite-ignore */ mod)).resolves.toBeDefined();
  });

  it('vitest.config.js resolves to the node environment by default', async () => {
    expect(existsSync(abs('vitest.config.js'))).toBe(true);
    const config = await loadVitestConfig();
    expect(config.test.environment).toBe('node');
  });

  it('collects co-located server/ and public/ tests, never node_modules', async () => {
    const { test } = await loadVitestConfig();
    expect(test.include).toEqual(
      expect.arrayContaining([
        'tests/**/*.test.js',
        'server/**/*.test.js',
        'public/**/*.test.js',
      ]),
    );
    expect(test.exclude).toEqual(expect.arrayContaining(['**/node_modules/**']));
  });
});

describe('T1 secrets and git hygiene (constitution P5)', () => {
  it('.env.example exists and names YOUTUBE_API_KEY and PORT', () => {
    expect(existsSync(abs('.env.example'))).toBe(true);
    const env = read('.env.example');
    expect(env).toMatch(/^YOUTUBE_API_KEY=/m);
    // Only that PORT is documented as an environment variable. design.md
    // § Configuration takes its value from the environment, so no spec pins a
    // number here and this test must not invent one.
    expect(env).toMatch(/^PORT=/m);
  });

  it('.env.example carries no real credential value', () => {
    const env = read('.env.example');
    const value = env.match(/^YOUTUBE_API_KEY=(.*)$/m)?.[1];
    expect(value).toBeDefined();
    expect(value.trim()).toBe('');
    expect(env).not.toMatch(/AIza[0-9A-Za-z_-]{10,}/); // Google API key shape
  });

  it('.gitignore excludes node_modules, .env and coverage', () => {
    expect(existsSync(abs('.gitignore'))).toBe(true);
    const entries = read('.gitignore')
      .split('\n')
      .map((line) => line.trim().replace(/\/$/, ''))
      .filter((line) => line && !line.startsWith('#'));
    expect(entries).toEqual(expect.arrayContaining(['node_modules', '.env', 'coverage']));
  });

  it('git ignores node_modules and .env, and does not ignore what must ship', () => {
    expect(gitIgnores('node_modules/express/index.js')).toBe(true);
    expect(gitIgnores('node_modules/vitest/package.json')).toBe(true);
    expect(gitIgnores('.env')).toBe(true);
    expect(gitIgnores('.env.example')).toBe(false);
    expect(gitIgnores('package-lock.json')).toBe(false);
  });

  it('would stage no node_modules path and no .env, and tracks neither today', () => {
    // Tracking: empty before the first commit, load-bearing after it.
    const tracked = git('ls-files', '--', 'node_modules', '.env').trim();
    expect(tracked).toBe('');

    // Staging: what the next `git add -A` would really do. The plan is empty on
    // a clean tree (so this must not demand a non-empty one — that would red
    // the suite the moment T1 is committed, and on every CI checkout); the
    // anti-vacuity job belongs to the `git check-ignore` matrix above.
    const staged = git('add', '-A', '--dry-run')
      .split('\n')
      .map((line) => line.match(/^\w+ '(.*)'$/)?.[1])
      .filter(Boolean);
    expect(staged.filter((p) => p === '.env' || p.startsWith('node_modules/'))).toEqual([]);
  });
});

describe('constitution P6: every source file stays under 500 lines', () => {
  const SKIP_DIRS = new Set(['node_modules', '.git', 'coverage', 'dist']);

  // P6 interpretation (flagged to the human for ratification): the 500-line
  // limit governs hand-written modules — code with a single responsibility and
  // a documented public interface. Two kinds of file have neither and are
  // exempt:
  //   1. package-lock.json — generated wholesale by npm; nobody reads or
  //      maintains it, and it cannot be "split and imported".
  //   2. recorded provider responses under tests/fixtures/ — captured verbatim
  //      from the YouTube API (a search.list + videos.list pair covering the 12
  //      videos of R1.1 runs past 500 lines); trimming one to fit would falsify
  //      the very thing it records. tasks.md T3/T5 store them there.
  // Both exemptions are narrow and literal: one exact path, plus *.json (never
  // *.js, never any other extension) beneath one documented directory. No glob
  // that could widen to arbitrary source; package.json and vitest.config.js
  // stay inspected. The test below pins the rule so it cannot quietly grow.
  const P6_EXEMPT_PATHS = ['package-lock.json'];
  const P6_FIXTURE_DIR = 'tests/fixtures/';
  const isP6Exempt = (file) =>
    P6_EXEMPT_PATHS.includes(file) ||
    (file.startsWith(P6_FIXTURE_DIR) && file.endsWith('.json'));

  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (SKIP_DIRS.has(entry.name)) return [];
      const full = join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });

  const inspectedFiles = () =>
    walk(ROOT)
      .map((file) => relative(ROOT, file))
      .filter((file) => /\.(js|mjs|cjs|html|css|json)$/.test(file))
      .filter((file) => !isP6Exempt(file));

  it('exempts only the generated lockfile and recorded json fixtures', () => {
    expect(P6_EXEMPT_PATHS).toEqual(['package-lock.json']);
    expect(isP6Exempt('package-lock.json')).toBe(true);
    expect(isP6Exempt('tests/fixtures/search.list.json')).toBe(true);
    // Nothing else: not another lockfile, not source hidden under fixtures/,
    // not a fixtures-lookalike directory, not the config this suite reads.
    expect(isP6Exempt('pnpm-lock.json')).toBe(false);
    expect(isP6Exempt('tests/fixtures/helper.js')).toBe(false);
    expect(isP6Exempt('tests/fixtures-extra/recorded.json')).toBe(false);
    expect(isP6Exempt('server/services/youtube.js')).toBe(false);
    expect(isP6Exempt('package.json')).toBe(false);
    expect(isP6Exempt('vitest.config.js')).toBe(false);
  });

  it('holds for every js/html/css/json file in the repo', () => {
    const inspected = inspectedFiles();
    // Guard against a vacuous pass: the walker must really have reached the
    // repo's own files before an empty offender list means anything. Only
    // files no rename can remove are named, so splitting this suite is safe.
    expect(inspected.length).toBeGreaterThan(0);
    expect(inspected).toEqual(
      expect.arrayContaining(['package.json', 'vitest.config.js']),
    );

    const offenders = inspected.filter(
      (file) => read(file).split('\n').length > 500,
    );
    expect(offenders).toEqual([]);
  });
});
