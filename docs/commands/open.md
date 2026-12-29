# worktree open

Run `worktree open` to search the current repository's checkouts. Type to filter and press Enter to open the highlighted worktree. With `-m`, press Space to select several worktrees. Selections survive filtering and open in the order you chose them.

| Task                      | Command                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| Open by branch            | `worktree open feature/ACME-123-add-search`                              |
| Open by ticket in Zed     | `worktree open ACME-123 --editor zed`                                    |
| Choose multiple checkouts | `worktree open --multiple`                                               |
| Preview a selection       | `worktree open feature/ACME-123-add-search fix/ACME-456-login --dry-run` |
| Open a local review       | `worktree open --pr 456`                                                 |

## Shortcuts and navigation

Use `--main` for the main checkout, `.` for the current one and `-` for the most recent other checkout created, opened or visited through Worktree. The picker also considers recent commits. Activity history stays local under `~/.local/state/worktree/`. Opening leaves your terminal in its current directory. To navigate in the terminal, see [worktree cd](cd.md). Use `--print-path` to get one absolute path without prompts or editor launches.

```sh
worktree_path=$(worktree open ACME-123 --print-path) && cd "$worktree_path"
```

## Open a pull request review

Existing worktrees open offline, even with `openInEditor` disabled. A PR number or URL opens the local revision. Forks and unverified revisions require confirmation each time. Use `worktree add` to refresh a review. For a single missing checkout, **Create and open** starts the usual `add` workflow, including its setup approvals.

Run `worktree open --help` for all options.

[All commands](../../README.md#commands) · [Technical specification](../specifications/open.md)
