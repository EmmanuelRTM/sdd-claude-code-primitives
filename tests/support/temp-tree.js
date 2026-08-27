// The ONE module of the T11 suite that may create, write or delete a file
// (tasks.md T11, R4.1). It is named in suite-guard.js's GUARDED_HELPERS, which
// is pinned by name in tests/credential-scan.blast-radius.test.js; every other
// file of the suite is forbidden to mention a writer at all.
//
// WHAT CONFINES IT — asserted in that suite, not merely intended:
//   1. It never takes a directory from its caller. The root is always a FRESH
//      mkdtemp directory under os.tmpdir(), so no caller can aim it at the tree
//      the scan is judging. There is no parameter that would let them try.
//   2. Every file name is checked BEFORE the tree even exists, and the whole
//      set is checked before the first byte is written, so one bad name means
//      no tree and no partial write. A name that is neither absolute nor
//      carries a '..' segment cannot resolve outside the tree it is joined to,
//      which is the property the check is built on and the suite asserts.
//   3. It removes exactly the directory it made, through removeTempTree, which
//      REFUSES any path that is not one of its own — and it removes it even
//      when the body throws, so a failing assertion cannot leave litter behind.
// That is why the credential scan proves its teeth on throwaway trees instead
// of planting probes in public/: a scan that plants files in the tree under
// test is a scan that deletes files in the tree under test.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

/** The real temporary directory, symlinks resolved (macOS /var → /private/var). */
const TMP_ROOT = realpathSync(tmpdir());

/** Marks a directory as this suite's to make, and this suite's to remove. */
export const TEMP_TREE_PREFIX = 'tubeboard-t11-';

/**
 * True only for a directory this module could itself have made: sitting
 * DIRECTLY in the system temporary directory and carrying the prefix. The
 * repository root, public/ and the temporary directory itself are all false,
 * which is what makes it safe to hand this path to a recursive remove.
 */
export const isTempTreePath = (path) =>
  typeof path === 'string'
  && dirname(path) === TMP_ROOT
  && basename(path).startsWith(TEMP_TREE_PREFIX)
  && basename(path).length > TEMP_TREE_PREFIX.length;

/** Refuses a name that is not plainly relative, BEFORE any directory exists. */
const checkName = (name) => {
  if (typeof name !== 'string' || name.trim() === '' || isAbsolute(name)
    || name.split('/').includes('..') || name.split('\\').includes('..')) {
    throw new Error(
      `temp tree refuses the file name ${JSON.stringify(name)}: `
      + 'names are relative to the throwaway tree and may not leave it',
    );
  }
};

/**
 * Removes a throwaway tree, and refuses anything else. The one call in this
 * suite that deletes, so it is also the one place a repository path must never
 * be able to reach: `removeTempTree(PUBLIC_DIR)` throws instead of emptying the
 * assets the scan is judging.
 */
export const removeTempTree = (root) => {
  if (!isTempTreePath(root)) {
    throw new Error(`refusing to remove ${String(root)}: not a throwaway tree of this suite`);
  }
  rmSync(root, { recursive: true, force: true });
};

/**
 * Runs `body(root)` against a throwaway tree holding `files` — an object of
 * '/'-separated relative names to string or Buffer contents, parent directories
 * created as needed — and removes the whole tree afterwards, pass or throw.
 * Returns whatever `body` returns.
 */
export const withTempTree = (files, body) => {
  for (const name of Object.keys(files)) checkName(name);
  const root = mkdtempSync(join(TMP_ROOT, TEMP_TREE_PREFIX));
  try {
    for (const [name, contents] of Object.entries(files)) {
      const full = resolve(root, name);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, contents);
    }
    return body(root);
  } finally {
    removeTempTree(root);
  }
};
