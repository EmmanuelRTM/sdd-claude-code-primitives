// The ONE module of the T11 suite that may start a child process (tasks.md
// T11, R4.1). It is named in suite-guard.js's GUARDED_HELPERS, pinned by name
// in tests/credential-scan.blast-radius.test.js.
//
// A variadic runner already cwd'd to the repository root is a writer with extra
// steps: `git('clean', '-fdx')` would empty the very tree this suite judges,
// and no check on the ARGUMENT it is handed can stop that, because the
// subcommand can be computed. So the refusal is made at RUN time, on the way
// in, where nothing can route around it: one allow-list, exact match, first
// argument. Every subcommand on it only reads.
//
// The decision is SPLIT OUT into isReadOnlyGitCommand, a pure predicate, so the
// suite can put a destructive invocation to the rule without putting it to git.
// A test that proved the refusal by actually calling `git('clean', '-fdx')`
// would be the hazard this task exists to remove: one weakened guard, and the
// suite that must not touch public/ empties the entire working tree instead.
import { execFileSync } from 'node:child_process';
import { ROOT } from './credential-scan.js';

/** Read-only git subcommands. Nothing may join this list that can change a file. */
export const READ_ONLY_GIT_SUBCOMMANDS = ['ls-files'];

/**
 * True when `args` is a git invocation that cannot change a file: strings only,
 * first one on the allow-list. Pure — it decides, it never runs anything — so
 * the suite can hold a destructive invocation up to the rule in safety.
 */
export const isReadOnlyGitCommand = (args) =>
  Array.isArray(args)
  && args.every((argument) => typeof argument === 'string')
  && READ_ONLY_GIT_SUBCOMMANDS.includes(args[0]);

/** `git <args>` in the repository root, as text; throws for anything else. */
export const git = (...args) => {
  if (!isReadOnlyGitCommand(args)) {
    throw new Error(
      'refusing to run git with these arguments: this suite may run only '
      + `${READ_ONLY_GIT_SUBCOMMANDS.join(', ')}, as strings — every other subcommand `
      + 'can change the tree it is judging',
    );
  }
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
};
