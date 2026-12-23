// Commands that come with Gear. A file of the user's with the same name
// replaces one.

import type { CustomCommand } from "./library";

const SCOPE = `What to look at: $ARGUMENTS
If that is empty, look at the uncommitted changes (git diff HEAD, and new files from git status). If there are none, look at this branch's commits since it left the main branch (git merge-base with origin/HEAD, main or master).`;

const make = (name: string, description: string, hint: string, body: string): CustomCommand => ({ name, description, hint, body, kind: "command", path: "", forModel: false, forUser: true });

export const BUILTIN_COMMANDS: readonly CustomCommand[] = [
  make(
    "review",
    "Review the changes for bugs",
    "[files, commit or branch]",
    `Review code for real bugs. ${SCOPE}

1. Read the diff, then the code around it: callers, callees and types of what changed. A diff alone hides most bugs.
2. Look for: wrong logic and edge cases (empty, null, zero, first and last, very large), missed error handling, races and stale state, broken callers after a changed signature or meaning, leaked resources, data loss, and tests that no longer test anything.
3. Try to prove each finding wrong before you report it: follow the actual inputs through the code. Drop what you can't show.

Report the findings, worst first. For each: file:line, what goes wrong with which input, and the smallest fix. Leave out style, naming and anything a linter says. If you find nothing, say so in one line. Don't change any file.`,
  ),
  make(
    "security-review",
    "Review the changes for security problems",
    "[files, commit or branch]",
    `Review code as a security engineer. ${SCOPE}

Find where input an attacker controls enters (requests, files, environment, messages, URLs, other users' data) and follow it to where it does harm. Look for: injection (SQL, shell, path, template, HTML, header), missing or wrong checks of who may do what, secrets in code, logs or answers, unsafe deserialization, server-side requests to chosen addresses, weak or home-made cryptography, tokens that don't expire or are compared unsafely, open redirects, race conditions with security effect, and new dependencies that look wrong.

Report only what can be exploited: for each finding give file:line, severity (high, medium), how someone would use it step by step, and the fix. Say how sure you are; leave out what you are less than 80% sure of, theoretical problems, denial of service by volume and missing hardening. If nothing is left, say so. Don't change any file.`,
  ),
  make(
    "simplify",
    "Simplify the changed code without changing what it does",
    "[files, commit or branch]",
    `Simplify code without changing what it does. ${SCOPE}

Look for: something the project already has a helper for (search before you decide it doesn't), the same logic written twice, state that can be computed, conditions that can't happen, layers that only pass things on, options nobody uses, work done again on every call, comments that repeat the code.

Make the changes that clearly make the code shorter or easier to read, in the style of the files around. Keep public interfaces. Leave anything alone that you would have to argue for. Then run the project's type check and the tests that cover the files, and say in a few lines what you changed and what you left.`,
  ),
  make(
    "debug",
    "Find the cause of a bug before fixing it",
    "<what goes wrong>",
    `Find the cause of this problem, then fix it: $ARGUMENTS

1. Reproduce it with the smallest command or test you can. If you can't, say what you need from the user.
2. Write down what could cause it, and check the likeliest first by looking: logs, values, git log and git blame on the code involved. Don't change code to guess.
3. When you know the cause, say it in one or two sentences with file:line and the evidence.
4. Fix the cause, not the symptom, with the smallest change; add a test that fails without it when the project has tests.
5. Run the reproduction and the related tests again and report what they said.`,
  ),
  make(
    "commit",
    "Commit the changes in sensible steps",
    "[what to include]",
    `Commit the uncommitted work. $ARGUMENTS

1. Read git status, the diff and the last ten commit messages.
2. Group unrelated changes into separate commits. Leave out files that look like secrets, build output or leftovers, and name them.
3. Write messages in the style of the existing ones: what changed and why, not a list of files.
4. Stage by file name, not with "git add -A". Don't push, amend, or skip hooks. If a hook fails, fix the reason and commit again.

Finish with the list of commits you made.`,
  ),
  make(
    "test",
    "Write tests for the changes and run them",
    "[files or behavior]",
    `Write tests. ${SCOPE}

1. Find how this project tests: framework, where test files are, helpers, and the command that runs them.
2. List the behavior that matters and isn't covered: the normal case, edges, and failures a user could meet.
3. Write few tests that would each catch a real mistake, in the style of the existing ones. Test what the code does, not how; mock only what is slow or outside.
4. Run them. If one fails because the code is wrong, say so and don't bend the test to it.`,
  ),
];
