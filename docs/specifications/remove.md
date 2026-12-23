# `worktree remove` specification

[User guide](../commands/remove.md) · Introduced in **v0.4.0** · [Roadmap](../roadmap.md) · [Configuration reference](../configuration.md#configuration-keys) · [Worktree creation](new.md)

Remove a linked worktree's entire directory and Git registration, then delete its local branch by default. Keep the branch with `--keep-branch`. Always preserve remote branches. The command also accepts the alias `worktree rm`.

[Selection](#1-targets-and-selection) · [Safety](#2-safety-checks) · [Cleanup](#3-branch-and-directory-cleanup) · [Bulk removal](#4-bulk-removal) · [Options](#5-options-and-configuration) · [Terminal](#6-terminal-experience-and-recovery) · [Acceptance checks](#acceptance-checks)

## Usage

```text
worktree remove [options] [targets...]
worktree rm [options] [targets...]
```

```sh
worktree remove
worktree remove 1234
worktree remove ACME-1234
worktree remove refs/heads/ACME-1234
worktree remove feature/ACME-1234-add-search
worktree remove 1234 ACME-5678 chore/update-dependencies
worktree remove no-ticket
worktree remove no-jira
worktree remove 1234 --keep-branch
worktree rm 1234 -y
worktree remove --all --dry-run
worktree rm -a -n -v
```

### GitHub pull requests

Use `worktree remove --pr 456`, `worktree rm -p 456` or the PR URL to [remove a review](add.md#removing-a-pr-review). The picker labels registered reviews. The recorded PR head distinguishes reviewed history from additional commits. All existing file and worktree protections still apply.

## 1. Targets and selection

Run from the main checkout, a linked worktree or a subdirectory of either. Reject locations outside a Git working tree and bare repositories. Discover worktrees from Git's registrations using `git worktree list --porcelain -z`. Use registered paths directly, including paths containing spaces. A folder name alone never establishes that a directory is a worktree.

Explicit targets and the picker can select registered worktrees created by any tool, even outside the configured directory. [Bulk removal](#4-bulk-removal) has a narrower scope.

### Resolve targets

| Input                          | Resolution                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| No arguments                   | Open the searchable multiselect in an interactive terminal.                                               |
| `feature/ACME-1234-add-search` | Match the exact, case-sensitive local branch name.                                                        |
| `refs/heads/ACME-1234`         | Select only the local branch named `ACME-1234`, with exact case. Skip ticket expansion.                   |
| `1234`                         | Expand using `ticketPrefix`. If missing, ask for a full ID or explain how to supply one without a prompt. |
| `acme-1234`                    | Match the whole ticket ID case-insensitively, regardless of the configured prefix.                        |
| `no-ticket` or `no-jira`       | Match the configured `noTicketLabel` in the branch's identifier position.                                 |
| Several arguments              | Resolve every target, combine the results and deduplicate by worktree registration.                       |
| `-a` or `--all`                | Evaluate all in-scope worktrees. Reject positional targets.                                               |

Use the [branch naming rules](new.md#inputs-and-branch-names) for identifiers. For example, `ACME-123` matches `fix/ACME-123-login` and excludes `fix/ACME-1234-login`. When the ticketless label is missing or null, explain that ticketless branches cannot reliably be identified. Offer the picker interactively or request exact branch names. Never infer a ticketless branch from the absence of an ID.

- A unique match goes to review. A missing explicit target stops the entire request before any removal.
- A branch named after the ticket counts alongside branches with the same identifier. With prefix `ACME`, inputs `1234`, `acme-1234` and `ACME-1234` all match both `ACME-1234` and `feature/ACME-1234-add-search`.
- Multiple matches for one ticket or label open a multiselect restricted to those matches. Never silently choose the first match or remove all matches. Without prompts, list the matching full refs and require an unambiguous target. Reject `-fy` on ambiguous input even in a terminal.
- Fuzzy search is available only in the picker. Never apply fuzzy matching to command-line arguments.
- Hide protected worktrees from the picker. If the unfiltered interactive picker has just one eligible worktree, go directly to review. With none, report that there is nothing to remove.
- Detached worktrees have no branch name. Identify them in the picker by directory and short commit ID, subject to the checks in section 2.

```text
┌  Remove worktrees · shop
│
◆  Which worktrees would you like to remove?
│  ◻ feature/ACME-1234-add-search
│  ◼ feature/ACME-5678-add-filters
│  ◻ fix/ACME-9012-fix-login           Uncommitted changes
│  ◼ chore/update-dependencies         Unpublished commits
│
│  2 selected
└  ↑/↓ to navigate · Space to select · Enter to continue
```

Start with nothing selected. Preserve selections and the total count while filtering. Mark focus with › and identify hidden selections. Escape from review returns to the picker when one was used. Enter requires at least one selection and continues to review. Escape or Ctrl+C cancels. Omit a **Select all** row. Use `--all` for bulk cleanup.

## 2. Safety checks

Resolve and inspect every selected worktree before removing the first one. Each inspection must verify its identity, location, working files, Git operation state and commit history. Never treat a failed inspection as a clean result.

### Protected worktrees

Neither `--force` nor `--yes` overrides these protections.

| Condition                                                         | Response                                                                                                                                 |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Main checkout or the checkout containing the invoking directory   | Exclude it. For a direct request, explain the restriction. If inside the target, show a copyable command to switch to the main checkout. |
| Locked worktree                                                   | Show the lock reason when available. Leave unlocking to the user.                                                                        |
| Missing directory or mismatched registration                      | Stop for that target. Suggest `git worktree list` and `git worktree prune --dry-run` for inspection. Never prune automatically.          |
| Worktree containing submodules                                    | Require manual handling in v0.4.0.                                                                                                       |
| Merge, rebase or cherry-pick in progress, or unresolved conflicts | Ask the user to finish or abort the operation first.                                                                                     |
| Detached HEAD with commits that would lose their last reference   | Require the user to preserve the commits on a branch first.                                                                              |
| Unknown status or unsafe directory identity                       | Report the cause and leave the worktree untouched.                                                                                       |

Compare canonical paths at directory boundaries. Protect the current checkout even when invoked through a symlink or from a nested directory. Never remove a directory containing another registered checkout. An explicitly requested protected target must be reported before proceeding with any remaining selection. Bulk skip rules appear in section 4.

### Working files

Inspect staged and unstaged changes, deletions, untracked files, conflicts and ignored entries. Request untracked and ignored entries explicitly, even when local Git settings hide them. Group ignored directories in the report. Check their contents for nested repositories without following symlinks. Display names only, never file contents.

| Finding                                                                                  | Required decision                                                              |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Clean worktree                                                                           | Standard removal confirmation.                                                 |
| Staged, unstaged, deleted or untracked files                                             | Show the affected paths and require explicit permission to discard changes.    |
| Ignored generated directories such as `node_modules/` and `dist/`                        | List them in the review. Include them in ordinary directory cleanup.           |
| Potentially valuable ignored files such as `.env.local`, or entries of uncertain purpose | Highlight them separately. Require explicit permission before discarding them. |

Require manual handling for any nested repository, including Git directories, worktree markers and bare repositories. Check again immediately before removal. This protection applies even with `--force --yes`.

Only ignored `node_modules/` and `dist/` directories at the worktree root count as generated. Other ignored entries require individual review, even with `--force --yes`. Even `--keep-branch` removes files inside the worktree. It protects committed history only.

```text
▲  Uncommitted changes
│
│  Modified    src/auth/login.ts
│  Modified    src/auth/session.ts
│  Untracked   src/auth/login.test.ts
│
◆  These changes will be permanently discarded.
│  ● Cancel
│  ○ Discard changes and remove
```

Show the first ten affected paths and the remaining count by default. Show the complete list with `--verbose`. Combine the warning and final decision for a single target. Never stash, reset or discard files separately before removal.

## 3. Branch and directory cleanup

Since v0.8.0, successful removal clears the checkout's [local activity history](open.md#local-activity-history) for [`worktree open`](open.md), including with `--keep-branch`.

### Decide what happens to the branch

Evaluate the branch tip against the effective base and locally available remote-tracking refs. A tip reachable from the base is merged. A tip reachable from a remote-tracking ref is considered published for this review. A matching remote branch name alone is insufficient. Use local information only, explain that cached refs can be stale and never fetch, push or delete remote refs.

Apply the following rules in order.

| Condition                                     | Local branch action                                                |
| --------------------------------------------- | ------------------------------------------------------------------ |
| Detached HEAD                                 | No branch to delete. Apply the detached commit protection first.   |
| `--keep-branch` or protected base branch      | Keep the local branch and state why.                               |
| Merged into the retained base                 | Delete after ordinary confirmation.                                |
| Fully published, even if unmerged             | Delete after ordinary confirmation. Preserve the remote branch.    |
| Unpublished commits outside the retained base | Show the commits and require a separate decision about their loss. |

Protect the local base branch, including the local counterpart of a remote base such as `main` for `origin/main`. With no remotes, treat commits as local. If merge or publication status cannot be established, never assume deletion is safe. Offer to keep the branch. A branch scheduled for deletion cannot serve as the only surviving reference for another target.

```text
▲  Unpublished commits
│
│  feature/ACME-1234-add-search
│
│  a3f82c1  Add search component
│  b7e21d4  Add search filters
│
◆  How would you like to proceed?
│  ● Cancel
│  ○ Remove worktree and keep local branch
│  ○ Remove worktree and delete local branch
```

Neither `--force` nor `--yes` authorizes loss of unpublished commits. With `--keep-branch`, unpublished commits are informational. When both file loss and branch loss are possible, make both consequences explicit and obtain both decisions before starting.

### Execute the reviewed plan

1. Recheck the registration, actual directory, lock, branch, commit and working files immediately before each removal. Stop that target if the reviewed state changed. Never reuse approval for new risks.
2. Run `git worktree remove` with the absolute registered path as a separate argument. Use Git's `--force` only for explicitly authorized file loss. Never retry with stronger flags automatically or fall back to recursive filesystem deletion.
3. Verify that the directory and registration are gone before deleting the branch. If removal fails, keep the branch and report the actual state.
4. Delete only the reviewed local branch at the reviewed commit. Preserve it and its settings if the tip moved, another worktree uses it or the deletion fails.
5. After successful deletion, clear that branch's settings from the repository's local Git config so recreating it cannot inherit stale tracking. Preserve settings for retained branches, similarly named branches, included files and other config scopes. Report incomplete cleanup if the config cannot be updated.
6. Remove empty type directories beneath the configured worktree root using empty-directory removal only. Stop at a nonempty directory, a symlink or the root. Never remove the root itself or clean up parents of worktrees outside it.

For example, removing the last worktree at `../shop-worktrees/feature/ACME-1234-add-search` also removes the empty `feature/` directory. The `shop-worktrees/` root and its other contents remain. Never run a repository-wide prune or change the invoking checkout's branch, index or files.

## 4. Bulk removal

### Scope and eligibility

`--all` considers only Git-registered worktrees strictly inside the configured `worktreeDirectory`. Resolve the root against the main checkout and expand `{repo}` exactly as [creation](new.md#resolve-the-destination-and-create) does. Check canonical containment at directory boundaries. A sibling with the same name prefix or a symlink leading elsewhere must never expand the scope. Leave unrelated folders alone.

Exclude the main checkout, current checkout and worktrees outside the root. Explain other skips in the review. Apply every applicable safety check. A worktree with several risks must satisfy all of them.

| State                                                  | Default `--all` behavior                                       |
| ------------------------------------------------------ | -------------------------------------------------------------- |
| Clean worktree with a merged or fully published branch | Include. Preserve protected branches.                          |
| Uncommitted changes or untracked files                 | Skip. `--force` can include them for interactive confirmation. |
| Unpublished commits that deletion would discard        | Skip. Include with `--keep-branch` if otherwise eligible.      |
| Only ignored generated directories                     | Include and list the directories in the review.                |
| Potentially valuable or unknown ignored entries        | Skip. Require individual review before removal.                |
| Detached HEAD                                          | Skip, even if the commit is referenced elsewhere.              |
| Locked, missing, in-progress or otherwise protected    | Skip and state why.                                            |

```text
┌  Remove worktrees · shop
│
◇  Ready to remove
│  ✓ feature/ACME-1234-add-search
│  ✓ feature/ACME-5678-add-filters
│  ✓ chore/update-dependencies
│
◇  Skipped
│  ▲ fix/ACME-9012-fix-login        Uncommitted changes
│  ▲ feature/ACME-3456-add-cart     Unpublished commits
│  ▲ chore/upgrade-node             Locked
│
◆  Remove 3 worktrees and their local branches?
│  ● Cancel
│  ○ Remove worktrees
│  ○ Edit selection
└
```

Use one confirmation for the eligible group. **Edit selection** reopens the picker with the eligible entries selected. Preserve the bulk scope. Allow individual review of skipped entries that can be resolved, while keeping protected worktrees unavailable. Recalculate actions, warnings and counts after every edit.

For multiple explicit targets, show the selected set even outside the bulk root. Offer **Remove safe worktrees**, **Review warnings** and **Cancel** when risks differ. Identify each item that would be left behind. Never silently reduce an explicit request in automation. If any target needs an unresolved decision, fail before changing anything.

### Execution

Process worktrees sequentially. After a failure, continue with independent targets whose checks still pass. Stop scheduling removals on Ctrl+C. Report completed, skipped, failed and unattempted targets separately. A failure during execution can leave partial results. Recreating a directory cannot restore discarded local changes, so do not attempt automatic rollback.

## 5. Options and configuration

### Command reference

`worktree remove` is the primary name. `worktree rm` accepts identical arguments and options. Show grouped help and examples without requiring a repository.

```text
Usage: worktree remove [options] [targets...]

Remove worktrees and their local branches

Arguments:
  targets            Branch names, refs/heads/<branch>, tickets or GitHub PR URLs

Selection options:
  -p, --pr <number>  Remove a local GitHub PR review
  -a, --all          Select all eligible worktrees in the configured directory

Removal options:
  -k, --keep-branch  Preserve local branches after removal
  -f, --force        Allow discarding uncommitted changes
  -y, --yes          Skip standard confirmation prompts

Output options:
  -n, --dry-run      Preview removal without making changes
  -v, --verbose      Show absolute paths and detailed Git output

Options:
  -h, --help         Display help
```

Short and long forms are interchangeable. Validate combinations before any removal, including mixed forms and grouped short flags. Name conflicting options and suggest `worktree remove --help`.

| Example                     | Behavior                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `worktree rm -a -k`         | Review eligible worktrees and preserve all local branches.                                                                |
| `worktree rm -a -y`         | Remove eligible worktrees without standard confirmation. Report every skip.                                               |
| `worktree rm -a -f`         | Include uncommitted changes in an interactive review. Require confirmation.                                               |
| `worktree rm -a -f -y`      | Reject. Never permit unattended forced bulk removal.                                                                      |
| `worktree rm 1234 5678 -fy` | Reject. The same restriction applies to multiple targets.                                                                 |
| `worktree rm 1234 -f -k`    | Allow discarding changes after confirmation and keep the branch.                                                          |
| `worktree rm 1234 -f -y`    | Allow unattended loss of uncommitted changes for one explicit, unambiguous worktree only. Branch protections still apply. |
| `worktree rm 1234 -n -v`    | Show a detailed, read-only preview.                                                                                       |
| `worktree rm 1234 -n -f`    | Show the effect of forced removal without authorizing any changes.                                                        |
| `worktree rm 1234 -n -y`    | Preview only. `--yes` has no effect on a dry run.                                                                         |
| `worktree rm -a 1234`       | Reject. Choose either bulk scope or explicit targets.                                                                     |

`--yes` alone never selects a worktree or permits discarding uncommitted changes. `--force` alone never skips confirmation. Accept their combination only with one explicit target resolving uniquely without a picker. Reject attempts to bypass the restriction using aliases, repeated targets, grouped flags or a ticket with several matches.

### Existing settings

Reuse [configuration resolution](../../src/config/resolve.ts) and [validation](../../src/config/schema.ts). Setup remains optional. Invalid configuration stops removal and identifies the file and key. Never open setup or write preferences during removal.

| Setting             | Use                                                                             |
| ------------------- | ------------------------------------------------------------------------------- |
| `worktreeDirectory` | Scope `--all` and empty directory cleanup. Default to `../{repo}-worktrees`.    |
| `ticketPrefix`      | Expand numeric tickets without assuming a specific tracking service.            |
| `noTicketLabel`     | Resolve `no-ticket` and `no-jira`. There is no default label.                   |
| `baseBranch`        | Protect the base and check merge status. Use local base detection when omitted. |

Do not restrict removal to currently configured `branchTypes`. Older and externally created branches remain selectable. Ignore `fetchBeforeCreate`, editor preferences and `postCreateCommands`. Add no configuration keys or setup questions. Destructive permissions apply only to the current invocation.

## 6. Terminal experience and recovery

### Review

Follow [the creation command's terminal conventions](new.md#6-terminal-experience). Use **Remove worktree** for one target and **Remove worktrees** for selection or multiple targets. Default every destructive prompt to **Cancel**.

```text
┌  Remove worktree · shop
│
◇  Review removal
│
│  Branch          feature/ACME-1234-add-search
│  Directory       ../shop-worktrees/feature/ACME-1234-add-search
│  Local branch    Delete
│  Remote branch   Keep
│
◆  Remove this worktree and its local branch?
│  ● Cancel
│  ○ Remove
└
```

With `--keep-branch`, show **Local branch · Keep** and ask **Remove this worktree and keep its local branch?** Hide inapplicable rows. For several targets, list branches and warnings, summarize worktree and branch counts separately, and offer **Edit selection**. Identify exceptions whenever some local branches will be kept.

Show paths relative to the invocation directory with at most one `../`. Use `~/` for more distant locations inside the home directory and absolute paths elsewhere. Never truncate names or paths. With `--verbose`, show every absolute directory, branch decision, affected path and Git diagnostic.

### Dry run

Perform the same discovery, eligibility, branch and directory checks without confirmation or writes. Show what would be removed, preserved or skipped, including reasons and pending decisions. Never fetch, update the index, change registrations or refs, remove files or save settings. Do not treat an unresolved destructive decision as approval.

In an interactive terminal, a dry run can use the picker to select targets. End after showing the preview. Outside a terminal, require explicit targets or `--all` even for a dry run.

```text
◇  Dry run · No changes will be made
│
│  feature/ACME-1234-add-search
│  Directory       ../shop-worktrees/feature/ACME-1234-add-search
│  Local branch    Delete
│  Remote branch   Keep
│
◇  Skipped
│  ▲ fix/ACME-5678-add-filters       Uncommitted changes
│
└  1 worktree and 1 local branch would be removed.
```

### Progress and results

Use blue for prompts and active progress, green for success, yellow for warnings and skips, and red for failures and destructive warnings. Pair colors with symbols and text. Respect `NO_COLOR`. Show an active spinner, elapsed time and right-aligned durations when space permits.

For a single worktree, report directory removal and local branch deletion separately. Identify the preserved branch when relevant. For multiple worktrees, show one result per target and summarize actual outcomes.

```text
◇  Removing worktrees
│  ✓ feature/ACME-1234-add-search                0.3s
│  ✓ feature/ACME-5678-add-filters               0.4s
│  ✗ chore/update-dependencies                   0.2s
│
◇  Removal summary
│  Worktrees removed       2
│  Local branches deleted  2
│  Skipped                 3
│  Failed                  1
│
▲  chore/update-dependencies
│  Permission denied. Check directory permissions.
│
└  Completed with errors in 0.9s
```

Every error should identify the target, cause, preserved state and next action. When directory removal succeeds but branch deletion fails, explicitly report **Worktree removed, but local branch deletion failed** and name the surviving branch. Never report that nothing changed after a partial removal.

### Automation and exits

Without an interactive terminal, require explicit targets or `--all`. Require `--yes` for actual removal. Use plain text without spinners or prompts. Send warnings and errors to standard error. Fail before removal if a requested target is ambiguous, protected or requires a decision that the supplied flags cannot authorize. Expected bulk skips remain eligible for a successful exit.

| Code  | Meaning                                                                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- |
| `0`   | Successful removal, valid dry run, or nothing eligible in the picker or bulk scope. Expected bulk skips alone are successful. |
| `1`   | Explicit cancellation, missing or blocked target, unresolved decision, or failed removal with no completed changes.           |
| `2`   | Invalid arguments, contradictory options or invalid configuration.                                                            |
| `3`   | Partial removal or incomplete cleanup, including a failed branch deletion after directory removal.                            |
| `130` | Interrupted with Ctrl+C, including after partial progress. Report what changed.                                               |

## Acceptance checks

Test both the explicit project launcher and compiled CLI in disposable Git repositories with isolated home directories and local remotes. Keep the existing scripts untouched.

| Area      | Verify                                                                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection | Exact branches, whole ticket IDs, different prefixes, both ticketless keywords, missing labels, changed branch types, ambiguous matches, deduplication and selection persistence across filters.    |
| Scope     | Main and linked subdirectories, custom roots, sibling paths with matching prefixes, symlinks, external worktrees, nested checkouts and stale registrations.                                         |
| Safety    | Staged, unstaged, deleted, untracked and ignored files, lock reasons, active Git operations, conflicts, submodules, unknown status, detached commits and changes after review.                      |
| History   | Merged, published and local-only commits, multiple remotes, no remote, protected bases, `--keep-branch`, moved branch tips and branch deletion failures. Preserve remote refs in every case.        |
| Cleanup   | Entire target directory and registration removed, only empty type directories cleaned up, root preserved, unrelated registrations untouched and no automatic prune.                                 |
| Options   | Both command names, every short and long option, grouped flags, invalid combinations, help outside Git and unattended force restrictions.                                                           |
| Terminal  | Single and multiple reviews, safe defaults, dry runs without side effects, non-interactive failures, narrow terminals, quoted paths, `NO_COLOR`, partial results, interruption and every exit code. |

## Future scope

Plan `worktree remove --merged` and `worktree remove --all --merged` as equivalent filters over the bulk scope. Both retain all safety checks and can combine with `--dry-run`, `--keep-branch` or `--yes`. Resolve squash-merge detection before shipping this option. Never interpret an unknown or unsupported filter as an unfiltered bulk removal.

Defer `--older-than`, `--json` and `--interactive`. Reserve `worktree prune` for a separate command to clean up stale registrations. Remote branch deletion stays outside the scope of worktree cleanup.
