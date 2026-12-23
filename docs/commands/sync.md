# worktree sync

Run `worktree sync` in a checkout to bring its branch up to date with the project's base branch. The current checkout can be the main repository or a linked worktree. You can also name branches or tickets from another checkout in the same repository.

```sh
worktree sync --dry-run
worktree sync
```

## Select worktrees

| Task                                      | Command                                       |
| ----------------------------------------- | --------------------------------------------- |
| Select from a list                        | `worktree sync --interactive`                 |
| Rebase one branch by ticket               | `worktree sync ACME-123 --rebase`             |
| Sync two tickets with a configured prefix | `worktree sync 123 456 --base origin/develop` |
| Preview every eligible checkout           | `worktree sync --all --dry-run`               |

**`sync --all` covers linked worktrees in this Git repository only.** It includes linked worktrees outside `worktreeDirectory` and excludes the main checkout and registered PR reviews. To refresh a review, run `worktree add --pr 456 --update` from another checkout. Each target uses its own project settings. Worktree fetches each required remote once and records the base commits before processing targets in sequence.

## Choose a base and strategy

- Use `--base` to override `baseBranch`. Otherwise automatic detection checks `origin/HEAD`, `origin/develop`, `origin/main` and `origin/master`. For a local-only project, specify a local branch. Use `--no-fetch` for cached references or `--dry-run` for a local preview.
- Sync fast-forwards when possible and merges divergent branches by default. Choose `--rebase` or `--ff-only` to override the strategy. A local counterpart of the remote base only accepts fast-forward updates. Worktree never pushes.
- Commit or stash tracked changes before syncing. If a target is blocked or encounters conflicts, independent worktrees can still finish. Follow the printed Git recovery instructions in the affected checkout.

## Run commands after syncing

- If incoming commits change `.worktree.json`, the preview uses the incoming settings for post-sync commands when only the incoming side changed the file. If both sides changed it, the preview warns that it uses current settings. The actual run reads the resulting checkout before requesting approval.
- Sync checks for nested repositories in the paths an update could change. If the checkout, revision or proposed commands change during approval, Worktree stops the affected step. Completed Git updates remain in place.
- Review commands before approving them. Worktree can regenerate supported lockfiles when they are the only conflicts, install dependencies when manifests or lockfiles change, and run `postSyncCommands` after an update. These approvals are separate from creation. **Allow for this sync** covers identical commands for the same purpose across the selected worktrees in this invocation. **Skip commands** is the default. Use `--no-resolve-lockfiles`, `--no-install` and `--no-commands` to skip each step independently.
- If a command fails after Git succeeds, the branch stays updated. Finish pending steps manually. Sync skips setup when the branch is already up to date.

Run `worktree sync --help` for all options.

[All commands](../../README.md#commands) · [Technical specification](../specifications/sync.md)
