# `worktree commit` specification

[User guide](../commands/commit.md) · Introduced in **v0.6.0** · [Roadmap](../roadmap.md) · [Configuration](../configuration.md#configuration-keys) · [Branch naming](new.md) · [Synchronization](sync.md)

Create or amend one commit in the current checkout. Infer a Conventional Commit subject from the branch, preserve the user's staging choices and leave publishing to the user. Setup is optional.

[Usage](#1-usage-and-execution-modes) · [Messages](#2-commit-message-generation) · [Staging](#3-file-selection-and-staging) · [Review](#4-interactive-review) · [Safety](#5-amendments-hooks-and-safety) · [Options and output](#6-configuration-options-and-terminal-experience) · [Acceptance checks](#acceptance-checks)

## 1. Usage and execution modes

```text
worktree commit [type] [message] [options]
```

### What changes with `-a`?

```sh
worktree commit "Add search"
worktree commit -a "Add search"
```

On `feature/ACME-123-add-search`, both commands produce `feat(ACME-123): Add search`. **`-a` changes which files go into the commit.** Assume the following working tree and compare the two commands from the same starting point.

| File                 | State                 | Default   | With `-a`        |
| -------------------- | --------------------- | --------- | ---------------- |
| `src/search.ts`      | Staged                | Include   | Include          |
| `src/index.ts`       | Modified, unstaged    | Leave out | Include          |
| `src/old-search.ts`  | Deleted, unstaged     | Leave out | Include deletion |
| `src/search.test.ts` | New, untracked        | Leave out | Include          |
| `.env`               | Untracked and ignored | Leave out | Leave out        |

With nothing staged, the first command asks you to select files in a terminal. The second selects all eligible changes across the current checkout, even when run from a subdirectory. A partially staged file requires a [separate decision](#partially-staged-files) with `-a`.

Worktree's `-a` includes new, unignored files, like [`git add -A`](https://git-scm.com/docs/git-add). Native [`git commit -a`](https://git-scm.com/docs/git-commit) leaves untracked files out. Use `worktree commit -an "Add search"` to preview the selection without staging anything.

### Choose a mode

```sh
worktree commit
worktree commit fix "Handle empty results"
worktree commit -a fix "Handle empty results"
worktree commit -i "Add search"
worktree commit --staged "Add search"
worktree commit --amend
worktree commit --amend --no-edit
```

- **Current checkout only.** Accept the main checkout and linked worktrees, including subdirectories. Resolve paths from that checkout's root. Never switch branches, select other worktrees, fetch or push. There is no command alias or bulk mode.
- **Guided.** With no arguments, gather missing details and show the final review. Use `-i` to request review even when the command is complete.
- **Direct.** One positional argument supplies the description. Two supply the commit type and description. Quote multiword descriptions. An explicit type such as `fix` overrides branch inference independently of file selection. With a complete message, resolved selection and no outstanding decisions, commit immediately.
- **Incomplete.** Ask only for missing decisions. Show the review after collecting missing message details or selecting files interactively. Safety confirmations still apply to direct commands. Without a terminal, stop if a decision is required.
- **Preview.** Add `-n` to either mode to show the proposed commit without applying it.

## 2. Commit message generation

Build the subject as `type(scope)!: description`. Omit the parentheses for an absent scope and include `!` only for a breaking change. Separate an optional body from the subject with a blank line.

### Type

Use the explicit type first. Otherwise, look up the branch type before the first slash in `commitTypeMap`. If there is no mapping, use the branch type itself when it appears in `commitTypes`. For example, `feature` maps to `feat`, `maintenance` to `chore`, and `fix` remains `fix`.

Validate the result against the effective commit types, independently of `branchTypes`. If inference fails, offer the allowed types or require an explicit type without a terminal. Reject an invalid explicit type and show the available choices. Never assume `feat` for an unfamiliar branch.

### Ticket and scope

Read the leading identifier in the branch name after the type, using the [creation conventions](new.md). Match whole identifiers. A number later in the slug is insufficient. Uppercase ticket IDs. Recognize the configured `noTicketLabel` and the existing `NO-JIRA` and `NO-TICKET` markers case-insensitively and render these labels in lowercase. A branch without a ticket or label contributes no identifier.

- `-t ACME-456` overrides the branch identifier. Expand `-t 456` with the project's `ticketPrefix`. If it is missing, ask for a full ID or fail with guidance in automation.
- `--no-ticket` suppresses both detected tickets and ticketless labels. Preserve any explicit scope.
- `-s search` supplies the scope. With the default ticket position, move the ticket to the suffix when the scope is occupied. Render the identifier once.

| `commitTicketPosition` | Without a custom scope         | With `-s search`                       |
| ---------------------- | ------------------------------ | -------------------------------------- |
| `scope`                | `feat(ACME-123): Add filters`  | `feat(search): Add filters (ACME-123)` |
| `prefix`               | `feat: ACME-123 Add filters`   | `feat(search): ACME-123 Add filters`   |
| `suffix`               | `feat: Add filters (ACME-123)` | `feat(search): Add filters (ACME-123)` |

### Description and body

Trim surrounding whitespace. Preserve capitalization, punctuation and meaningful spacing. Require a nonempty, single-line description. Use `--body` for additional paragraphs. Reject malformed scopes and line breaks in subject fields. Keep the message as data throughout execution, including shell characters and quotes.

```sh
worktree commit -s search "Add filters"
worktree commit -t 456 "Add pagination"
worktree commit --no-ticket "Update documentation"
worktree commit feat "Replace authentication API" --breaking --body "Use the new token endpoint."
```

Warn when the complete generated subject exceeds `maxCommitSubjectLength`, including type, scope, ticket, punctuation and breaking marker. Show the actual length and limit. Allow editing or proceeding without truncation. A warning alone never blocks a direct commit. A value of `null` disables the warning.

## 3. File selection and staging

Use Git's view of the current checkout. Preserve exact paths, renames, deletions and staged content. Exclude ignored untracked files. An ignore pattern does not exclude an already tracked file.

| Situation                          | Selection                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Changes staged                     | Use exactly the staged content. Leave all additional changes alone.                                                                              |
| Nothing staged, terminal available | Open the file picker. Preselect modified and deleted tracked files. Leave untracked files unchecked.                                             |
| Nothing staged, no terminal        | Stop and suggest staging files or explicitly supplying `--all`.                                                                                  |
| `--staged`                         | Require staged changes. Never fall back to the picker or expand the selection.                                                                   |
| `-a`, `--all`                      | Select staged changes, remaining tracked edits, deletions and untracked files across this checkout. Respect the partial staging safeguard below. |
| `-i`, `--interactive`              | Start with the applicable selection above and allow review. With `--staged`, keep the selection fixed.                                           |
| Clean checkout                     | Report **Nothing to commit. Your working tree is clean.** Allow a message-only amendment.                                                        |

When only untracked files exist, start with nothing selected. Require a selection for a new commit. Never interpret an empty selection as permission to include everything.

When a tracked file is replaced by a directory, selecting the deletion removes only the old file. Select each new file separately. Stop before committing if the selection would also remove an unchecked path or leave out a selected staged change. Identify the conflicting path so the user can adjust the selection.

```text
◆  Which changes would you like to commit?
│  ◼ src/index.ts            Modified
│  ◼ src/old-search.ts       Deleted
│  ◻ src/search.test.ts      Untracked
│
│  2 selected
│  ↑/↓ to navigate · Space to select · Enter to confirm
```

### Partially staged files

If a file has both staged and unstaged changes, the default commit uses its staged version exactly. When `--all` or an edited selection would include the remaining changes, list the affected paths and ask before expanding the selection.

```text
▲  Some files are partially staged.
│  src/search.ts
│
◆  Which changes should be included for these files?
│  ● Keep only the staged changes
│  ○ Include the remaining changes
│  ○ Cancel
```

The choice applies only to the listed files. Keep the other selections intact. Without a terminal, stop before expanding a partial selection and suggest `--staged` or staging the intended changes explicitly. A preview can show the pending decision without granting permission.

### Protect the staging area

Build the proposed snapshot separately from the real index. Use an isolated temporary index where needed for selection, statistics and diff review. Do not run `git add -A` against the user's index to prepare a preview.

- Before execution, confirm the checkout, branch, HEAD, index and selected content still match the reviewed snapshot. Invalidate stale reviews and require another review or stop in automation. Never silently include a newly appeared file.
- Cancellation before execution leaves the original index and working files untouched. Remove temporary state on every exit.
- On success, reconcile the index with the actual commit. Keep excluded staged changes staged and excluded working edits unstaged. Never stage remaining hunks as a side effect.
- On failure, preserve the original staging and working changes. Account for independent edits by hooks or other processes. Never discard changes to restore a snapshot. Report any state that needs manual review.

## 4. Interactive review

Name the repository in the heading. Show the branch and file summary. Skip questions with reliable answers. Offer the branch slug as a readable description suggestion with hyphens replaced by spaces and the type and identifier removed. Tab or Right Arrow accepts the suggestion in an empty field. Never commit placeholder text implicitly.

Update the formatted subject and length warning as the user types. Prefill prior answers when editing. Keep the proposed selection and message together through navigation.

```text
┌  New commit · my-project
│
◇  Branch
│  feature/ACME-123-add-search
│
◇  Staged changes
│  2 files · 84 insertions · 12 deletions
│
◇  Commit message
│  Add search
│
◇  Review commit
│  feat(ACME-123): Add search
│
│  M  src/search.ts
│  A  src/search.test.ts
│
◆  What would you like to do?
│  ● Commit
│  ○ Review changes
│  ○ Edit commit details
│  ○ Edit file selection
│  ○ Cancel
```

- **Commit** applies the reviewed plan after any required safety checks. Use **Amend commit** for an amendment and **Show preview** for a dry run.
- **Review changes** opens the proposed diff in a pager and returns to the review. Include selected new files. Exclude unselected edits to partially staged files.
- **Edit commit details** lets the user change the type, description, scope, ticket, body and breaking change marker. Recompute the preview after each edit.
- **Edit file selection** reopens the picker with the current choices. Rebuild the proposed snapshot and statistics. Hide unavailable actions under `--staged` or `--no-edit`.
- **Cancel** exits. Escape goes back one step. Ctrl+C interrupts the operation. If execution has begun, inspect and report the resulting Git state.

## 5. Amendments, hooks and safety

### Amend the current tip

| Command                                    | Behaviour                                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `worktree commit --amend`                  | Review the previous commit and any staged changes. Offer to keep or edit the message, review changes, edit file selection or cancel. |
| `worktree commit --amend --no-edit`        | Include staged changes and reuse the complete message. With no selected changes, stop.                                               |
| `worktree commit --amend "Improve search"` | Replace the description, preserving the remaining details and including staged changes.                                              |
| `worktree commit --amend -a`               | Apply the usual all-files selection and partial staging checks.                                                                      |
| `worktree commit --amend -n`               | Preview the amendment and any required approvals.                                                                                    |

Start from the previous commit, including its author, type, scope, ticket, breaking marker, body and trailers. Preserve everything the user leaves unchanged. Keep a nonconventional message intact unless the user edits it. When a scope, ticket or breaking marker needs a type, ask the user to choose one and show the resulting subject before saving. Escape discards the pending edit. Never regenerate an existing message from the current branch automatically.

Show the previous short hash and subject. Distinguish newly selected changes relative to HEAD from the contents of the resulting commit. With nothing staged, allow editing only the message without selecting unrelated working changes. Reject an unchanged message with no content changes. Require an existing, non-merge tip. Never amend an older commit.

### Base branch protection

Use the checkout's configured `baseBranch` or [automatic base detection](sync.md#2-base-branches-and-fetching) using local references. Protect the local counterpart of a remote base, such as `develop` for `origin/develop`, or the configured local branch itself. Apply this rule in main and linked checkouts. Do not infer protection solely from the checkout directory or a familiar branch name.

For a new commit on the base branch, show the branch name and ask **Commit directly to develop?** with **Cancel** selected. Require `--allow-base-commit` without a terminal. Block base branch amendments unconditionally. Neither safety override permits them.

### Publication checks

Before amending, check whether any locally available remote-tracking ref contains the exact current tip, including refs outside the branch's upstream. Use cached data only. It can be stale.

- If any ref contains the tip, identify the matching ref and warn about rewriting published history.
- If the branch is ahead of a known upstream and no remote-tracking ref contains the tip, proceed normally.
- With incomplete information, including a missing upstream and no positive match, explain that publication could not be determined. Require the same approval as a published amendment.

```text
▲  This commit appears on origin/feature/ACME-123-add-search.
│  a3f82c1 · feat(ACME-123): Add search
│
│  Amending it will rewrite published history.
│  Updating the remote branch may require a force push.
│
◆  Amend this commit anyway?
│  ○ Amend commit
│  ● Cancel
```

Without a terminal, require `--amend --allow-published-amend` for a published or uncertain tip. This permission covers only the reviewed amendment. Never push automatically.

### Repository checks

Block detached HEAD, unresolved conflicts, bare repositories and locations outside a working tree. Allow a normal initial commit on an unborn branch. Check for an active Git operation even when all conflicts have been resolved.

| State                                | Guidance                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------ |
| Merge                                | Resolve conflicts, stage the resolutions and use `git merge --continue`. |
| Rebase                               | Finish the rebase with `git rebase --continue` when ready.               |
| Cherry-pick or revert                | Use `git cherry-pick --continue` or `git revert --continue` when ready.  |
| Bisect                               | Finish the bisect before committing.                                     |
| Missing author or committer identity | Explain how to configure the missing Git identity.                       |

Never finish or abort another operation implicitly. Block empty new commits. Report Git errors such as a locked index or signing failure with actionable recovery guidance.

### Git hooks and failure recovery

Use native [Git commit](https://git-scm.com/docs/git-commit) execution once. Respect Git identity, signing preferences and [configured hooks](https://git-scm.com/docs/githooks). Stream hook output as it runs. The hooks must see the proposed selection.

`--no-verify` skips `pre-commit` and `commit-msg`. It leaves `prepare-commit-msg` and `post-commit` enabled. Never save this choice, retry automatically or bypass checks after a failure.

If Git rejects the commit, explain the failure and report what remains staged or modified. Preserve hook fixes for review. Check HEAD before advising a retry. If Git created a commit, report its actual hash and message even if a later step failed. A post-commit hook cannot reject the commit. Surface its diagnostics and report a warning when a failure is observable. Never infer failure solely from hook output. Worktree checks Git's Trace2 events in a temporary directory for failed post-commit and post-rewrite hooks. If the user already routes these events elsewhere or Git omits the events, Worktree leaves that configuration alone and displays the hook output without inferring an exit code.

## 6. Configuration, options and terminal experience

### Configuration

Read settings using the [existing resolution rules](../../src/config/resolve.ts) for the current checkout. Prefer explicit CLI choices, then project settings, global preferences and built-in defaults. Reuse the project settings `ticketPrefix`, `noTicketLabel` and `baseBranch`. With no configuration, proceed without a recurring setup reminder.

Add four optional keys at both global and project level. Keep them out of the setup wizard. Existing files require no migration.

```json
{
  "commitTypes": [
    "feat",
    "fix",
    "chore",
    "docs",
    "style",
    "refactor",
    "perf",
    "test",
    "build",
    "ci",
    "revert"
  ],
  "commitTypeMap": {
    "feature": "feat",
    "bugfix": "fix",
    "hotfix": "fix",
    "maintenance": "chore"
  },
  "commitTicketPosition": "scope",
  "maxCommitSubjectLength": 72
}
```

- `commitTypes` is a nonempty list of allowed types. A supplied list replaces the inherited list.
- `commitTypeMap` merges by branch type. Override one entry without losing the others. If a mapped type is unavailable in the effective list, ask for a valid type or require one explicitly.
- `commitTicketPosition` accepts `scope`, `prefix` or `suffix`.
- `maxCommitSubjectLength` accepts a positive integer or `null`.

For example, a project can add a branch type mapping and move tickets to the end of the subject while inheriting the other defaults.

```json
{
  "commitTypeMap": { "improvement": "feat" },
  "commitTicketPosition": "suffix"
}
```

In `worktree config`, place **Commits** after **Branch naming**. Show each effective mapping and its source. Wrap long lists. Omit project overrides in `worktree config --global`.

```text
◇  Commits
│  commitTypes             feat, fix, chore, docs, style,  Default
│                          refactor, perf, test, build,
│                          ci, revert
│  commitTypeMap           feature → feat                  Default
│                          bugfix → fix                    Default
│                          hotfix → fix                    Default
│                          maintenance → chore             Default
│                          improvement → feat              Project
│  commitTicketPosition    suffix                          Project
│  maxCommitSubjectLength  72                              Default
```

### Command reference

Group help by file selection, message, amendments, safety and output. Include examples for a staged commit, `--all`, interactive review and an amendment.

| Option                    | Effect for this invocation                                                        |
| ------------------------- | --------------------------------------------------------------------------------- |
| `-a, --all`               | Include tracked changes, deletions and new unignored files in this checkout.      |
| `--staged`                | Require and use only already staged changes.                                      |
| `-i, --interactive`       | Review files and commit details interactively.                                    |
| `-s, --scope <scope>`     | Supply a commit scope.                                                            |
| `-t, --ticket <ticket>`   | Override the branch ticket with a full ID or a number.                            |
| `--no-ticket`             | Omit the ticket or ticketless label.                                              |
| `-b, --body <body>`       | Set the commit body.                                                              |
| `--breaking`              | Mark the commit as a breaking change.                                             |
| `--amend`                 | Replace the current tip.                                                          |
| `--no-edit`               | Reuse the previous commit message during amendment.                               |
| `--no-verify`             | Skip Git's pre-commit and commit-msg hooks.                                       |
| `--allow-base-commit`     | Authorize a new commit directly on the base branch.                               |
| `--allow-published-amend` | Authorize an amendment when the tip is published or its publication is uncertain. |
| `-n, --dry-run`           | Preview the proposed commit without applying it.                                  |
| `-v, --verbose`           | Show detailed changes, absolute paths and Git diagnostics.                        |
| `-h, --help`              | Show usage, options and examples.                                                 |

Accept grouped short flags such as `-ai`, `-an` and `-anv`. Validate arguments and configuration before staging or invoking hooks. Reject unknown flags, extra positionals, missing option values and these combinations.

- `--all` with `--staged`.
- `--ticket` with `--no-ticket`.
- `--no-edit` without `--amend`, or with a type, description, scope, ticket override, `--no-ticket`, body or breaking marker.
- `--allow-published-amend` without `--amend`.
- `--allow-base-commit` with `--amend`.

Name the conflicting options and explain how to choose between them. There is no general `--yes`, `--force` or arbitrary Git option forwarding.

### Results

Follow the [terminal conventions for creation](new.md#6-terminal-experience). Use **New commit** or **Amend commit** with the repository name. Wrap long names, respect `NO_COLOR` and show paths relative to the checkout by default. Keep direct output concise.

```text
┌  New commit · my-project
│
◇  Commit created
│  a3f82c1 · feat(ACME-123): Add search
│
│  1 file changed · 20 insertions · 2 deletions
│  2 unstaged changes · 1 untracked file remaining
│
└  Push your changes with git push
```

Read the final subject, short hash and statistics from the actual commit. Report remaining staged, unstaged and untracked changes when present. For amendments, identify the replaced commit. Follow [sync's push guidance](sync.md#progress-and-results) only when the upstream and cached state support it. Omit uncertain advice. After a published rewrite, call for review before suggesting `git push --force-with-lease` for a verified destination.

### Dry run

```text
┌  New commit · my-project
│
◇  Dry run · No changes will be made
│
│  Branch    feature/ACME-123-add-search
│  Type      feat
│  Ticket    ACME-123
│  Files     4 selected
│  Hooks     Enabled for a real commit
│
◇  Commit message
│  feat(ACME-123): Add search
│
◇  Changes
│  M  src/search.ts
│  M  src/index.ts
│  D  src/old-search.ts
│  A  src/search.test.ts
│
└  4 files changed · 84 insertions · 12 deletions
```

Show the proposed message, file selection, statistics, blockers and pending approvals. Identify skipped verification hooks when applicable. Collect missing inputs interactively as needed. Never request execution approval during a preview. Leave the repository, index, working files, refs and configuration unchanged. Never fetch, run hooks or project commands, launch an editor or sign a commit. Hook and signing outcomes cannot be predicted.

Git may refresh a shared split-index file's timestamp while reading it. Preserve its contents and the staged selection. Reject hidden `assume-unchanged` and `skip-worktree` entries when checking the index in previews and real commits.

Disable external Git filters during status checks and preview staging, including required filters. Warn when a filter applies to a changed path. The preview uses the existing staged content or the unfiltered working copy, so the file list, diff and statistics can differ from a real commit. Real commits use the configured filters.

### Automation and exits

Without a terminal, use plain text without spinners or prompts. Send warnings and errors to stderr. Reject `--interactive`. Require enough information to resolve the type, description and selection. If a decision is missing, explain the exact action needed. A valid preview may report pending approvals without requiring them.

| Code  | Meaning                                                            |
| ----- | ------------------------------------------------------------------ |
| `0`   | Commit created or amended, or a valid preview completed.           |
| `1`   | Nothing to commit, cancelled, blocked or failed before committing. |
| `2`   | Invalid arguments or configuration.                                |
| `3`   | Commit created but a subsequent step needs attention.              |
| `130` | Interrupted with Ctrl+C. Report any completed changes.             |

## Acceptance checks

Exercise the explicit project launcher and compiled CLI in disposable repositories with isolated home directories, local remotes and stand-in hooks. Inspect the resulting commits, refs, index and working files alongside terminal output. Keep existing scripts untouched.

| Area            | Scenarios to verify                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope           | Main and linked checkouts, subdirectories, paths with spaces, unborn branches, bare repositories and detached HEAD. No changes in sibling checkouts.                                                                            |
| Message         | Inferred, explicit, unknown and custom types. Full and numeric tickets, missing prefix, labels, ticket suppression, explicit scope, all three positions, breaking changes, multiline body, punctuation and length warnings.     |
| Selection       | Reproduce the opening comparison from identical starting states. Check the actual committed blobs and remaining changes. Cover tracked edits, new files, ignored files, deletions, renames, untracked-only and clean checkouts. |
| Replacements    | Replace a file with a directory. Check deletion alone, individual children and incompatible selections before and after staging.                                                                                                |
| Partial staging | Verify staged hunks only by default, both expansion choices, cancellation, unattended refusal, edits excluded in review and changes appearing after review.                                                                     |
| Review          | Tab and Right Arrow suggestions, prefilled edits, live previews, pager content, back navigation, cancellation, stale reviews and Ctrl+C before and during execution.                                                            |
| Amendments      | Staged and message-only changes, preserved messages and authorship, trailers, nonconventional messages, no-op rejection, initial and merge tips.                                                                                |
| Safety          | Local and remote bases, known published and uncertain tips, another remote containing HEAD, missing upstream, explicit permissions, pending Git operations and conflicts. Verify no remote writes.                              |
| Hooks           | Successful and rejected commits, formatting edits, modified messages, signing failure, bypassed verification, post-commit diagnostics and recovery without double commits.                                                      |
| Configuration   | No files, global only, project only, list replacement, per-entry map inheritance, custom types, disabled length warning, invalid settings and correct sources in both config views.                                             |
| CLI             | Grouped flags, invalid combinations, help, narrow terminals, plain output, stderr, exit codes and safe handling of user-supplied strings.                                                                                       |
| Preview         | Compare state before and after direct, interactive, all-file and amendment previews. Verify no hooks, filters, editor, signing, project commands or network activity. Confirm real commits still apply filters.                 |

## Future scope

Defer merge commit amendments, empty commits, fixup and squash workflows, author resets, automatic retries, automatic pushing and custom pre-commit or post-commit commands. Use native Git for those workflows.
