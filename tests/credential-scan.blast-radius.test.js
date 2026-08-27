// Task T11 (specs/001-youtube-dashboard/tasks.md), R4.1 — THE SUITE'S OWN
// BLAST RADIUS. Split out of tests/credential-scan.test.js on the seam "what
// the scan says about public/" versus "what the scan can DO to public/"; the
// verdict and the scanner live in that file, the shipped assets' static
// properties in tests/credential-scan.assets.test.js, and this file owns the
// one question those two cannot ask about themselves.
//
// THE HAZARD. A credential scan that plants a probe in public/ to prove it has
// teeth is a scan that DELETES a file in public/, and it deletes it in a hook,
// before any assertion can report what went missing. So this suite proves its
// teeth on throwaway trees and never touches the tree it judges — and that is
// asserted here rather than promised in a comment.
//
// THE INVARIANT IS STATED OVER CALLEES, NOT PATHS, and tests/support/suite-guard.js
// explains why at length: a rule about what a call RECEIVES is defeated by one
// alias (`const d = PUBLIC_DIR`), by a template literal, by an object property,
// by a helper that returns the path, or by a child process already cwd'd to the
// repository root. A rule about what a call IS cannot be: a writer must name
// its function. The import half closes the last door — a writer taken off a
// module object without being named — so no writing capability is reachable at
// all. The file list is DERIVED from the suite's entry points and their
// imports, so it cannot be emptied and no third file can be added beside it.
//
// SAMPLES ARE ASSEMBLED AT RUN TIME, from pieces that are not themselves whole
// identifiers. This file must prove the guard catches writers without SPELLING
// one — a sample that tripped the guard on this very file would make the suite
// unrunnable, and a guard with an exemption for "samples" would be no guard.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PUBLIC_DIR, ROOT, walkFiles } from './support/credential-scan.js';
import { CAPABILITY_ESCAPES, FS_WRITER_NAMES } from './support/fs-writers.js';
import { READ_ONLY_GIT_SUBCOMMANDS, git, isReadOnlyGitCommand } from './support/read-only-git.js';
import {
  TEMP_TREE_PREFIX, isTempTreePath, removeTempTree, withTempTree,
} from './support/temp-tree.js';
import {
  GUARDED_HELPERS, dataModuleOffences, entryFiles, exportedNames, fsWriterMentions,
  importClause, importClosure, importOffenders, indirectExports, moduleImports,
  scannedFiles, sourceOf, suiteClosure, writeCapabilities,
} from './support/suite-guard.js';

const IMPORT = ['imp', 'ort'].join('');
const WRITE = ['write', 'File', 'Sync'].join('');
const REMOVE = ['r', 'm', 'Sync'].join('');
const RUN = ['ex', 'ec', 'File', 'Sync'].join('');
const MAKE_DIR = ['mk', 'dir', 'Sync'].join('');
const MAKE_TEMP = ['mkd', 'temp', 'Sync'].join('');
const DIR = ['PUBLIC', '_DIR'].join('');

describe('T11 the suite cannot write to the tree it judges (R4.1)', () => {
  it('assembles its samples out of pieces that are not identifiers themselves', () => {
    // If a piece were a whole writer name, this file would trip its own guard;
    // if an assembled name were NOT a writer, every sample below would be
    // vacuous. Both halves are pinned here, once, for all of them.
    expect(FS_WRITER_NAMES).toEqual(
      expect.arrayContaining([WRITE, REMOVE, RUN, MAKE_DIR, MAKE_TEMP]),
    );
    const pieces = ['imp', 'ort', 'write', 'File', 'Sync', 'r', 'm', 'ex', 'ec', 'mk', 'dir', 'mkd', 'temp'];
    expect(pieces.filter((piece) => FS_WRITER_NAMES.includes(piece))).toEqual([]);
  });

  it('derives the files it checks instead of trusting a list written down', () => {
    // The list cannot be emptied to silence the guard, because it is not a
    // list: the entry points are LISTED out of tests/ and everything they
    // import is pulled in with them. It is pinned as well as derived, so a
    // derivation that suddenly returned nothing reds here instead of passing.
    const { files, outside } = suiteClosure();
    expect(entryFiles()).toEqual([
      'credential-scan.assets.test.js',
      'credential-scan.blast-radius.test.js',
      'credential-scan.test.js',
    ]);
    expect(files).toEqual([
      'tests/credential-scan.assets.test.js',
      'tests/credential-scan.blast-radius.test.js',
      'tests/credential-scan.test.js',
      'tests/support/credential-scan.js',
      'tests/support/fs-writers.js',
      'tests/support/read-only-git.js',
      'tests/support/suite-guard.js',
      'tests/support/temp-tree.js',
    ]);
    // The one import that leaves tests/, argued for rather than assumed: the
    // suite reads DEFAULT_PUBLIC_DIR from the server so the scan follows the
    // directory that is actually served. server/ is another task's blast
    // radius, and public/ is watched at run time by the last test in this file.
    expect(outside).toEqual(['tests/credential-scan.test.js imports ../server/index.js']);
    expect(GUARDED_HELPERS).toEqual([
      'tests/support/fs-writers.js',
      'tests/support/read-only-git.js',
      'tests/support/temp-tree.js',
    ]);
    expect(scannedFiles()).toEqual([
      'tests/credential-scan.assets.test.js',
      'tests/credential-scan.blast-radius.test.js',
      'tests/credential-scan.test.js',
      'tests/support/credential-scan.js',
      'tests/support/suite-guard.js',
    ]);
  });

  it('reaches a file nobody listed, by following an import into it', () => {
    // The third-file hole, closed and proven closed: support/probes.js is named
    // in no list, and the derivation finds it anyway — as it finds anything
    // else a future test file imports.
    withTempTree({
      'credential-scan.sample.test.js':
        `${IMPORT} { plant } from './support/probes.js';\n`
        + `${IMPORT} { DEFAULT_PUBLIC_DIR } from '../server/index.js';\n`,
      'support/probes.js': `${IMPORT} { helper } from './helper.js';\n`,
      'support/helper.js': 'export const helper = 1;\n',
      'unrelated.test.js': 'export const nothing = 0;\n',
    }, (root) => {
      expect(entryFiles(root)).toEqual(['credential-scan.sample.test.js']);
      const { files, outside } = importClosure(root, entryFiles(root));
      expect(files).toEqual([
        'credential-scan.sample.test.js', 'support/helper.js', 'support/probes.js',
      ]);
      expect(outside).toEqual(['credential-scan.sample.test.js imports ../server/index.js']);
    });
  });

  it('holds for every file the suite is made of', () => {
    // THE assertion. Not one of these files can create, overwrite, move or
    // delete anything: none names a writer, and none can obtain one.
    const scanned = scannedFiles();
    expect(scanned.length).toBeGreaterThanOrEqual(5);
    for (const file of scanned) {
      expect(writeCapabilities(sourceOf(file)), file).toEqual([]);
    }
  });

  it('flags every writer it knows, and nothing that merely resembles one', () => {
    expect(FS_WRITER_NAMES.length).toBeGreaterThanOrEqual(30);
    for (const name of FS_WRITER_NAMES) {
      expect(fsWriterMentions(`${name}(target, data);`), name).toEqual([name]);
      expect(fsWriterMentions(`fs.${name}(target);`), name).toEqual([name]);
      expect(fsWriterMentions(`const x = ${name}Extra + pre${name};`), name).toEqual([]);
    }
    // Prose about a writer is not a writer: comments are stripped first, which
    // is what lets the paragraphs in this suite discuss the hazard by name.
    expect(fsWriterMentions(`// ${WRITE} is exactly what this suite must not do\n`)).toEqual([]);
    expect(fsWriterMentions(`/* ${REMOVE}(${DIR}) */ const clean = true;`)).toEqual([]);
  });

  it('catches the evasions a path-based rule lets through', () => {
    // Every shape below defeats a check on the PATH: the path is aliased,
    // interpolated, stashed, returned, defaulted or never named at all. Each
    // one still has to name — or import — its writer, which is why they die.
    const attacks = [
      ['a variable alias',
        `const aliasDir = ${DIR};\nconst probe = join(aliasDir, 'js', 'evasion-probe.js');\n`
        + `${WRITE}(probe, 'x');\n${REMOVE}(probe, { force: true });`],
      ['a template literal',
        `${WRITE}(\`\${${DIR}}/js/evasion-probe.js\`, 'x');`],
      ['a computed member off a namespace import',
        `${IMPORT} * as fs from 'node:fs';\nfs['r' + 'mSync'](join(${DIR}, 'js'));`],
      ['a bracket member off a default import',
        `${IMPORT} fs from 'node:fs';\nfs['${REMOVE}'](join(${DIR}, 'js'));`],
      ['a helper that returns the path',
        `const target = () => join(${DIR}, 'js', 'p.js');\n${REMOVE}(target(), { force: true });`],
      ['a path stashed in an object property',
        `const paths = { probe: join(${DIR}, 'js', 'p.js') };\n${WRITE}(paths.probe, 'x');`],
      ['a path stashed in an array element',
        `const paths = [join(${DIR}, 'js', 'p.js')];\n${WRITE}(paths[0], 'x');`],
      ['a default parameter',
        `const plant = (target = join(${DIR}, 'js', 'p.js')) => ${WRITE}(target, 'x');`],
      ['a deferred assignment',
        `let target;\ntarget = join(${DIR}, 'js', 'p.js');\n${WRITE}(target, 'x');`],
      ['a child process already inside the repository root',
        `${IMPORT} { ${RUN} } from 'node:child_process';\n`
        + `${RUN}('git', ['clean', '-fdx'], { cwd: ROOT });`],
      ['a module fetched at run time',
        `const fs = await ${IMPORT}('node:fs');\nfs['r' + 'mSync'](join(${DIR}, 'js'));`],
      ['a writing binding imported under another name',
        `${IMPORT} { ${REMOVE} as sweep } from 'node:fs';\nsweep(join(${DIR}, 'js'));`],
    ];
    for (const [label, source] of attacks) {
      expect(writeCapabilities(source), label).not.toEqual([]);
    }
    // Named exactly, for the two the reviewer used: the alias shape is caught
    // by the CALLEE half, the computed member — which names nothing — only by
    // the IMPORT half. Both halves are load-bearing; neither alone suffices.
    expect(writeCapabilities(attacks[0][1])).toEqual([`names ${WRITE}`, `names ${REMOVE}`]);
    expect(fsWriterMentions(attacks[2][1])).toEqual([]);
    expect(importOffenders(attacks[2][1])).toEqual(['imports the whole of node:fs']);
    expect(fsWriterMentions(attacks[10][1])).toEqual([]);
    expect(importOffenders(attacks[10][1])).toEqual(['fetches a module at run time']);
    // Each import rule is pinned on its own, because the shapes above trip
    // more than one at a time: drop any single rule and one of these reds.
    expect(importOffenders(`${IMPORT} fs from 'node:fs';`))
      .toEqual(['imports the whole of node:fs']);
    expect(importOffenders(`${IMPORT} { ${REMOVE} as sweep } from 'node:fs';`))
      .toEqual([`imports ${REMOVE} from node:fs`]);
    expect(importOffenders(`${IMPORT} { ${RUN} } from 'node:child_process';`))
      .toEqual(['imports node:child_process']);
    expect(importOffenders(`${IMPORT} { tmpdir } from 'node:os';`)).toEqual(['imports node:os']);
    expect(importOffenders(`${IMPORT} { x } from 'express';`)).toEqual(['imports express']);
    for (const escape of CAPABILITY_ESCAPES) {
      expect(importOffenders(`const f = ${escape};`), escape).toEqual([`names ${escape}`]);
    }
    // ...and what the suite legitimately imports trips none of them.
    expect(importOffenders(
      `${IMPORT} { describe, it, expect } from 'vitest';\n`
      + `${IMPORT} { readFileSync } from 'node:fs';\n`
      + `${IMPORT} { join } from 'node:path';\n`
      + `${IMPORT} { fileURLToPath } from 'node:url';\n`
      + `${IMPORT} { withTempTree } from './support/temp-tree.js';\n`,
    )).toEqual([]);
    // ...and reading the tree it judges is not an offence, or the rule would
    // simply forbid the suite from working.
    expect(writeCapabilities(
      `const files = walkFiles(${DIR});\nexpect(files.length).toBeGreaterThan(0);`,
    )).toEqual([]);
    expect(writeCapabilities(
      `${IMPORT} { readFileSync } from 'node:fs';\nreadFileSync(join(${DIR}, 'index.html'));`,
    )).toEqual([]);
  });

  it('reads an import statement, and reads a quoted one as the prose it is', () => {
    const source = `${IMPORT} { a, b as c } from './x.js';\n${IMPORT} * as ns from 'node:path';\n`
      + `${IMPORT} './side-effect.js';\nexport { d } from 'vitest';\n`;
    expect(moduleImports(source).map((entry) => entry.specifier))
      .toEqual(['./x.js', 'node:path', 'vitest', './side-effect.js']);
    // The IMPORTED name, not the local one: `{ rmSync as sweep }` has to be
    // judged as rmSync, whatever the file then calls it.
    expect(importClause('{ a, b as c }')).toEqual({ named: ['a', 'b'], namespace: false, defaults: [] });
    expect(importClause('* as ns')).toEqual({ named: [], namespace: true, defaults: [] });
    expect(importClause('fallback, { a }')).toEqual({ named: ['a'], namespace: false, defaults: ['fallback'] });
    // A sample quoted inside a string is not a declaration — that is what lets
    // the assets suite quote server-only imports — while one smuggled onto the
    // tail of another statement still is.
    expect(moduleImports(`const sample = "${IMPORT} * as fs from 'node:fs';";`)).toEqual([]);
    expect(moduleImports(`const x = 1; ${IMPORT} * as fs from 'node:fs';`).map((e) => e.specifier))
      .toEqual(['node:fs']);
    expect(importOffenders(`const x = 1; ${IMPORT} * as fs from 'node:fs';`))
      .toEqual(['imports the whole of node:fs']);
  });
});

describe('T11 the helpers that may write are confined (R4.1)', () => {
  it('keeps the writers in three small files, and says which writers', () => {
    // The guarded helpers are the only files of the suite that may name a
    // writer. Which writers each may name is pinned too, so a new one cannot
    // be slipped into the file that is allowed to have them.
    const mentions = (file) => fsWriterMentions(sourceOf(file)).slice().sort();
    expect(mentions('tests/support/temp-tree.js'))
      .toEqual([MAKE_DIR, MAKE_TEMP, REMOVE, WRITE].sort());
    expect(mentions('tests/support/read-only-git.js')).toEqual([RUN]);
    expect(mentions('tests/support/fs-writers.js').length).toBe(FS_WRITER_NAMES.length);
    for (const helper of GUARDED_HELPERS) {
      expect(sourceOf(helper).split('\n').length, helper).toBeLessThan(100);
    }
  });

  it('pins what each of those three files hands out', () => {
    // Constrained contents are worth nothing if the surface can grow: one more
    // export — `export { rmSync as sweep }`, or a one-line wrapper around it —
    // would hand a writer to the files forbidden to name one, and every check
    // above would still pass. So the surface is pinned, and the pass-through
    // export forms are refused outright.
    expect(exportedNames(sourceOf('tests/support/temp-tree.js')))
      .toEqual(['TEMP_TREE_PREFIX', 'isTempTreePath', 'removeTempTree', 'withTempTree']);
    expect(exportedNames(sourceOf('tests/support/read-only-git.js')))
      .toEqual(['READ_ONLY_GIT_SUBCOMMANDS', 'git', 'isReadOnlyGitCommand']);
    expect(exportedNames(sourceOf('tests/support/fs-writers.js'))).toEqual([
      'CAPABILITY_ESCAPES', 'FS_WRITER_NAMES', 'IMPORTABLE_BUILTINS',
      'IMPORTABLE_PACKAGES', 'READ_ONLY_FS_BINDINGS',
    ]);
    for (const helper of GUARDED_HELPERS) {
      expect(indirectExports(sourceOf(helper)), helper).toEqual([]);
    }
    // ...and the two calls really do see what they claim to.
    expect(exportedNames('export const a = 1;\nexport function b() {}\nconst c = 2;'))
      .toEqual(['a', 'b']);
    expect(indirectExports(`export { ${REMOVE} as sweep } from 'node:fs';`))
      .toEqual([`export { ${REMOVE} as sweep } from 'node:fs'`]);
    expect(indirectExports("export * from './x.js';")).toEqual(["export * from './x.js'"]);
  });

  it('lets the file that spells every writer call nothing at all', () => {
    // fs-writers.js may say every dangerous name because it is data: no
    // import, no call, no constructor, no template tag. It cannot reach the
    // file system however it is read.
    expect(dataModuleOffences(sourceOf('tests/support/fs-writers.js'))).toEqual([]);
    expect(moduleImports(sourceOf('tests/support/fs-writers.js'))).toEqual([]);
    // ...and the check would notice if that stopped being true.
    expect(dataModuleOffences(`export const a = ${WRITE}(x);`)).toEqual(['a call']);
    expect(dataModuleOffences('export const a = `x`;')).toEqual(['a template literal']);
    expect(dataModuleOffences('export const a = new Thing;')).toEqual(['a constructor']);
    expect(dataModuleOffences(`${IMPORT} { a } from 'node:fs';`)).toEqual(['an import']);
  });

  it('makes its throwaway trees under the temporary directory, and removes them', () => {
    const made = withTempTree({ 'a/b.txt': 'x' }, (root) => {
      expect(isTempTreePath(root)).toBe(true);
      expect(basename(root).startsWith(TEMP_TREE_PREFIX)).toBe(true);
      expect(readFileSync(join(root, 'a', 'b.txt'), 'utf8')).toBe('x');
      return root;
    });
    expect(existsSync(made)).toBe(false);

    // Removed even when the body throws — a failing assertion must not leave
    // litter behind, and the failure itself must still reach the report.
    let second = null;
    expect(() => withTempTree({}, (root) => {
      second = root;
      throw new Error('boom');
    })).toThrow('boom');
    expect(existsSync(second)).toBe(false);

    // The tree it judges is never one of its own, so the one call that deletes
    // can never be aimed at it.
    expect(isTempTreePath(ROOT)).toBe(false);
    expect(isTempTreePath(PUBLIC_DIR)).toBe(false);
    expect(isTempTreePath(join(PUBLIC_DIR, 'js'))).toBe(false);
    // Stated as a refusal too, on paths that DO NOT EXIST — deliberately: a
    // weakened guard must red here, and a test that proved the point by
    // pointing this call at public/ would be the very hazard T11 is about.
    // A recursive delete of a missing path is a silent no-op, so "it threw"
    // is the assertion, and only the guard can make it true.
    expect(() => removeTempTree(join(ROOT, 'no-such-directory-t11')))
      .toThrow(/refusing to remove/);
    expect(() => removeTempTree(join(ROOT, 'public-t11-does-not-exist')))
      .toThrow(/refusing to remove/);
    expect(() => removeTempTree(null)).toThrow(/refusing to remove/);

    // Each half of "one of its own" is asserted where only that half can
    // decide: a neighbour of its trees, and one of its names a level too deep.
    withTempTree({}, (root) => {
      const temporaryDirectory = dirname(root);
      expect(isTempTreePath(join(temporaryDirectory, 'someone-elses-directory'))).toBe(false);
      expect(isTempTreePath(join(root, `${TEMP_TREE_PREFIX}nested`))).toBe(false);
      expect(isTempTreePath(temporaryDirectory)).toBe(false);
      expect(isTempTreePath(join(temporaryDirectory, TEMP_TREE_PREFIX))).toBe(false);
    });
  });

  it('refuses a name that would take a write out of the throwaway tree', () => {
    withTempTree({ 'marker.txt': 'original' }, (outer) => {
      // EVERY escape here is aimed at the outer throwaway tree on purpose. It
      // is a real escape — a sibling directory under the temporary directory,
      // holding a real file — so the refusal is doing real work; and if a
      // future change weakened it, the stray write would land somewhere that
      // is thrown away anyway, and the marker below would still report it.
      // Aiming these at /etc or at public/ to make the point would be the
      // hazard this suite exists to remove.
      const escapes = [
        `../${basename(outer)}/marker.txt`,
        `js/../../${basename(outer)}/marker.txt`,
        join(outer, 'marker.txt'),
        '',
        '   ',
      ];
      for (const name of escapes) {
        expect(() => withTempTree({ [name]: 'tampered' }, () => null), name)
          .toThrow(/refuses the file name/);
      }
      expect(readFileSync(join(outer, 'marker.txt'), 'utf8')).toBe('original');

      // Refused BEFORE anything exists: names are checked as a set, so one bad
      // name means no tree, no partial write and nothing to clean up.
      let root = null;
      expect(() => withTempTree(
        { 'good.txt': 'x', [`../${basename(outer)}/marker.txt`]: 'y' },
        (made) => {
          root = made;
          return null;
        },
      )).toThrow(/refuses the file name/);
      expect(root).toBe(null);
      expect(readFileSync(join(outer, 'marker.txt'), 'utf8')).toBe('original');
    });

    // The other half of the same property: every name it DOES accept lands
    // inside the tree, so the shape check is not merely necessary but
    // sufficient — a relative name with no '..' segment cannot escape.
    withTempTree({
      'plain.txt': 'a', './dot.txt': 'b', 'a/b/c.txt': 'c', 'a/./d.txt': 'd',
      '..hidden.txt': 'e', '.env': 'f',
    }, (root) => {
      expect(walkFiles(root)).toEqual([
        '..hidden.txt', '.env', 'a/b/c.txt', 'a/d.txt', 'dot.txt', 'plain.txt',
      ]);
    });
  });

  it('runs only git subcommands that cannot change a file', () => {
    // A variadic runner already cwd'd to the repository root is a writer with
    // extra steps, and no check on its ARGUMENT can stop that — the subcommand
    // can be computed. So it is refused on the way in.
    expect(READ_ONLY_GIT_SUBCOMMANDS).toEqual(['ls-files']);
    expect(git('ls-files', 'public').split('\n').filter(Boolean).length).toBeGreaterThan(0);

    // The destructive shapes go to the PREDICATE, never to the runner. Proving
    // the refusal by actually calling `git clean -fdx` would be this task's own
    // hazard, one mutation away from emptying the working tree — the suite that
    // must not touch public/ would have deleted everything git does not track.
    for (const attack of [['clean', '-fdx'], ['checkout', '.'], ['reset', '--hard'],
      ['init'], ['stash'], ['restore', 'public'], ['ls-files; touch x']]) {
      expect(isReadOnlyGitCommand(attack), attack.join(' ')).toBe(false);
    }
    expect(isReadOnlyGitCommand(['ls-files'])).toBe(true);
    expect(isReadOnlyGitCommand(['ls-files', 'public'])).toBe(true);
    expect(isReadOnlyGitCommand([])).toBe(false);
    expect(isReadOnlyGitCommand([['ls-files']])).toBe(false);
    expect(isReadOnlyGitCommand('ls-files')).toBe(false);
    // Every argument, not just the first: a non-string is refused rather than
    // left to a child process to coerce into something nobody wrote.
    expect(isReadOnlyGitCommand(['ls-files', 123])).toBe(false);
    expect(isReadOnlyGitCommand(['ls-files', null])).toBe(false);
    expect(isReadOnlyGitCommand(['ls-files', ['public']])).toBe(false);

    // ...and the runner really does consult it — proven with a subcommand that
    // stays harmless even if the refusal were taken out.
    expect(() => git('status')).toThrow(/refusing to run git/);
    expect(() => git()).toThrow(/refusing to run git/);
    expect(() => git(['ls-files'])).toThrow(/refusing to run git/);
  });

  it('leaves the shipped tree exactly as git has it: no litter, nothing missing', () => {
    // The same rule at run time instead of in the source: whatever this suite
    // did, public/ still holds exactly the files git tracks — so a stray file
    // from an interrupted run, or an asset a test took with it, reds here
    // loudly instead of being swept up by a later run and never noticed.
    const tracked = git('ls-files', 'public').split('\n').filter(Boolean)
      .map((file) => file.replace(/^public\//, ''));
    expect(tracked.length).toBeGreaterThan(0);
    expect(walkFiles(PUBLIC_DIR)).toEqual(tracked);
  });
});
