// The vocabulary the T11 no-write invariant is stated in (tasks.md T11, R4.1).
//
// DATA ONLY. This module imports nothing and contains no call syntax at all —
// no parentheses, no template tag, no `new`, no `import` — and
// tests/credential-scan.blast-radius.test.js asserts exactly that by reading
// this file back. A module that imports nothing and calls nothing cannot reach
// the file system whatever its contents spell, which is the whole reason the
// identifiers below may be written out here in full while every other file of
// the T11 suite is forbidden to mention a single one of them.
//
// WHY THE INVARIANT IS STATED OVER CALLEES INSTEAD OF PATHS. A check on the
// PATH a call receives is defeated by one alias (`const d = PUBLIC_DIR`), by a
// template literal, by stashing the path in an object, or by a helper that
// returns it. A check on the CALLEE cannot be: a writer has to NAME its
// function somewhere, whatever it then does with the path. The only remaining
// escape is to obtain the function without naming it — `fs['rm' + 'Sync']` —
// and that needs an `fs` binding, so the import side of the invariant
// (IMPORTABLE_BUILTINS, READ_ONLY_FS_BINDINGS, CAPABILITY_ESCAPES) closes it:
// the suite may not import a namespace, a default, a writing binding, a
// child-process module, or fetch a module at run time.

/**
 * Identifiers that create, overwrite, move or delete something on disk, or
 * hand that job to a child process. Node's own names, sync and async, plus the
 * child-process runners — `execFileSync(cmd, args, { cwd: ROOT })` is a writer
 * with extra steps. Bare English words ('write', 'read') are deliberately NOT
 * here: they would fire on ordinary prose in a test name and teach the next
 * reader to work around the check instead of respecting it. `exec` IS here,
 * so this suite says `text.match(re)` where it would have said `re.exec(text)`.
 */
export const FS_WRITER_NAMES = [
  'writeFileSync', 'writeFile', 'writeSync',
  'appendFileSync', 'appendFile',
  'mkdirSync', 'mkdir', 'mkdtempSync', 'mkdtemp',
  'rmSync', 'rm', 'rmdirSync', 'rmdir',
  'unlinkSync', 'unlink',
  'renameSync', 'rename',
  'cpSync', 'cp', 'copyFileSync', 'copyFile',
  'truncateSync', 'truncate', 'ftruncateSync',
  'openSync', 'createWriteStream',
  'symlinkSync', 'symlink', 'linkSync',
  'chmodSync', 'chmod', 'chownSync', 'chown', 'utimesSync', 'utimes',
  'execFileSync', 'execFile', 'execSync', 'exec',
  'spawnSync', 'spawn', 'fork',
];

/**
 * The only node:fs bindings the suite may import. Every one of them reads and
 * nothing else, so no amount of aliasing turns one into a write. Anything not
 * on this list — including a namespace or default import of node:fs, which
 * carries the whole module — is an offence.
 */
export const READ_ONLY_FS_BINDINGS = [
  'readFileSync', 'readdirSync', 'existsSync', 'statSync', 'lstatSync',
  'realpathSync', 'readlinkSync', 'accessSync', 'createReadStream',
];

/**
 * The builtin modules the suite may import at all. node:path and node:url
 * only build strings; node:fs is admitted for the read-only bindings above.
 * node:child_process, node:module, node:os, node:worker_threads and the rest
 * are absent on purpose: each is a way to obtain a writer.
 */
export const IMPORTABLE_BUILTINS = ['node:fs', 'node:path', 'node:url'];

/** The only bare specifier the suite may import: the test framework itself. */
export const IMPORTABLE_PACKAGES = ['vitest'];

/**
 * Ways to fetch a module, or build code, at RUN time — each one hands back a
 * live namespace object whose members never have to be named in the source.
 * A dynamic `import` is caught separately, by shape, since `import` alone is
 * the ordinary static keyword.
 */
export const CAPABILITY_ESCAPES = ['createRequire', 'eval', 'Function'];
