# worktree remove

**Removal deletes the entire directory, its Git registration and the local branch by default.** Use `--keep-branch` to preserve commits and tracking settings. Save any uncommitted files you need first.

Run `worktree remove` from a different checkout to choose worktrees. Type to filter, press Space to select one or more entries and press Enter to review. You can also supply exact branch names or ticket IDs. A numeric ticket requires a project prefix.

```sh
worktree remove ACME-123 --keep-branch --dry-run
worktree remove ACME-123 --keep-branch
```

Use `worktree rm` as a shorter alias. To preview every eligible checkout with full paths, use `worktree remove --all --dry-run --verbose`.

If both `ACME-123` and `feature/ACME-123-add-search` exist, the ticket matches both worktrees. Choose one interactively or supply the full local ref, such as `refs/heads/ACME-123`. Ambiguous targets stop unattended removal, even with `--force --yes`.

## Review the removal plan

Deleting a local branch also removes its repository-local settings. Worktree keeps remote branches and checks publication against cached remote-tracking refs without fetching.

- `-n, --dry-run` previews the plan. Add `-v, --verbose` for absolute paths and full file lists.
- `-a, --all` considers only registered worktrees inside `worktreeDirectory`. The main checkout and your current worktree are always protected. Review the reasons for any skips.
- `-k, --keep-branch` keeps the local branch so you can return to it later.
- `-y, --yes` skips ordinary confirmation. Scripts must supply explicit targets or `--all` and use `--yes` for actual removal.
- `-f, --force` allows discarding uncommitted changes. Combining it with `--yes` requires one explicit, unambiguous worktree. Neither flag approves deleting unpublished commits.

Nested repositories require manual handling, including inside ignored `dist/` or `node_modules/` directories. Neither `--force` nor `--yes` bypasses this protection.

Run `worktree remove --help` for all options.

[All commands](../../README.md#commands) · [Technical specification](../specifications/remove.md)
