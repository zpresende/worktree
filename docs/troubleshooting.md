# Troubleshooting

Start with `worktree config` and `git worktree list` in the affected repository. The first shows effective settings and their sources. The second shows registered checkouts, including those outside the configured directory.

## The branch already exists

Use `worktree open feature/add-search` if the branch already has a checkout. Otherwise, use `worktree add feature/add-search`. Supply a full branch name when a ticket matches multiple branches. During guided creation, you can also edit the name before trying again.

On a case-insensitive filesystem, Worktree rejects branch names that differ from an existing local branch only in case. This also applies to previews and packed branches.

## Worktree cannot find a base branch

Check `git branch -a`. In a repository without a remote, try `worktree sync --base main --dry-run` from a feature checkout, substituting your actual base. Set [`baseBranch`](configuration.md#project-settings) in `.worktree.json` to reuse it. Only `new` and `remove` fall back to the main checkout's current branch or detached commit when no remote base can be detected.

## My terminal stays in the same directory

Run `worktree shell-init` and load the [function for your shell](commands/shell-init.md). Check that `type worktree` shows a function. Call `worktree cd` through that function. Running an executable directly, inside a pipeline or in a subshell cannot move the parent shell.

If `worktree cd -` has no previous checkout, first move between two checkouts using `worktree cd` in the same terminal. If a checkout has disappeared, inspect `git worktree list` and `git worktree prune --dry-run` before deciding how to recover it.

## No editor opens

Look at `editor`, `fallbackEditor` and `openInEditor` in `worktree config`. A standalone terminal may have no host IDE. Set a [fallback editor](configuration.md#global-preferences) or specify an installed editor with `worktree open --editor zed feature/add-search`.

If a checkout was created successfully, it stays available even if launching the editor fails. Find it with `worktree open feature/add-search --print-path`. To skip launching an editor during creation, add `--no-open` to `new` or `add`.

## Setup commands were skipped

Personal setup remembers the exact list you selected for this repository. For shared or edited lists, **Skip commands** is the default. Review the commands and the code they call before approving them. An unchanged command can run different code on another branch.

For a new checkout, `worktree add` checks the selected commit's project file. An existing file without `postCreateCommands` means no setup commands. To skip setup deliberately, use `--no-setup` with `new` or `add`. [Sync](commands/sync.md) requests separate approvals.

## No changes are staged

Run `git status` in the intended checkout. Stage specific files with `git add` or use `worktree commit --interactive` to select files. Use `worktree commit -a "Add search" --dry-run` to preview all changes, including untracked files that Git doesn't ignore.

## Removal reports unpublished commits

Review `git status` and `git log` in the target checkout. Save any uncommitted changes first. From another checkout, use `worktree remove feature/add-search --keep-branch` to retain the commits and branch settings. Neither `--yes` nor `--force` approves deleting unpublished commits. Publication checks use cached remote-tracking references.

## Batch selection for sync and removal

Both commands operate on **one Git repository**. Preview each selection before proceeding.

| Preview                           | Eligible linked worktrees                                                         | Exclusions                              |
| --------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------- |
| `worktree sync --all --dry-run`   | Anywhere in the repository's worktree list, including the current linked checkout | Main checkout and registered PR reviews |
| `worktree remove --all --dry-run` | Within the configured worktree directory, including PR reviews                    | Main checkout and current checkout      |

Other safety checks can still block individual targets. Use `worktree add --pr 456 --update` from another checkout to refresh a review.

## An operation only partly succeeded

Read the recovery message before repeating the command. Use `git worktree list` and `git branch` to see what was created or removed. Run `git status` in each affected checkout that still exists. A branch may exist even if checkout failed. A failed setup command can leave a completed checkout or Git update in place. Inspect its effects before running it again.

If Git reports a conflict, follow the instructions in the affected checkout. Other selected worktrees may already have finished.

## A configuration file is invalid

Check the reported file and key against the [configuration reference](configuration.md). The `config` and `setup` commands can display usable values while you repair the file. If a tracked `.worktree.json` is missing, inspect `git status` and restore the intended file before proceeding.

## Help, previews and exit codes

Run `worktree` or `worktree --help` for the command list. Each command has examples under `--help`. For example, run `worktree sync --help` to see which checkouts `--all` includes.

Use `-n` or `--dry-run` to preview a workflow with local data. Previews skip Git hooks, external filters, filesystem monitors and lazy fetches. Filtered files can appear different during a preview. Sync and PR update previews check submodule revisions and leave checks for changes inside submodules to the real operation.

Previews preserve working files, staged contents, refs and configuration. Git can refresh internal metadata while reading it, including a split index's shared file timestamp.

Worktree locates each checkout from its directory. It clears inherited repository-specific Git variables such as `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` inside the CLI process. This keeps one checkout's staging area separate from another's. If the index hides entries marked `assume-unchanged` or `skip-worktree`, inspect them with `git ls-files -v`. Commit, sync, checkout updates and removal stop when they cannot verify those paths.

| Code  | Meaning                                                          |
| ----- | ---------------------------------------------------------------- |
| `0`   | Success, including help, a valid preview or an expected no-op    |
| `1`   | Cancelled, blocked or failed before completing the operation     |
| `2`   | Invalid arguments or configuration                               |
| `3`   | Partial success. Check the recovery instructions before retrying |
| `130` | Interrupted, for example with Ctrl+C                             |

An unknown editor name is invalid input (`2`). An explicitly requested editor that cannot be found blocks the request (`1`).

[All commands](../README.md#commands) · [Common workflows](workflows.md)
