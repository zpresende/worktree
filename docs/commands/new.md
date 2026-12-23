# worktree new

From any checkout, run `worktree new` for guided creation. Choose a branch type, enter or skip a ticket, and type a title to preview the branch name. You can edit the details before confirming. To skip the review, supply all the details up front.

```sh
worktree new feature ACME-123 "Add search" --dry-run
worktree new feature ACME-123 "Add search"
```

The second command creates `feature/ACME-123-add-search` in `../{repo}-worktrees/feature/ACME-123-add-search` by default. The original checkout keeps its current branch and uncommitted changes. If the branch already exists, [check it out](add.md) or [open its worktree](open.md).

## Name a branch

The branch type is required. Choose one interactively or supply it before the title. A numeric ticket needs a project prefix. If you omit the ticket and a prefix is configured, Worktree asks whether to add one. Use `no-ticket` or its alias `no-jira` to skip that prompt.

```sh
worktree new fix no-ticket "Restore login" --from-current --no-open
```

With the default settings, this creates `fix/restore-login` at the current commit and leaves the editor closed.

## Choose the base and destination

Worktree shows nearby directories relative to where you ran the command, with at most one `../`. For more distant locations it uses `~/` inside your home directory and absolute paths elsewhere. Use `--verbose` to see the absolute destination.

- `--dry-run` previews the plan with local Git data. It skips fetching, approval, creation, commands and editor launch.
- Use `--base origin/main` to choose a starting branch or `--from-current` to use the current commit. Automatic selection fetches `origin` when available. A remote base must match a branch and commit reported by that fetch. Use `--no-fetch` to deliberately use cached data, which may include deleted branches.

## Run setup and open the checkout

- Untrusted commands default to **Skip commands**. Review project commands before trusting them. Personal setup remembers your selected commands. For shared or edited lists, you can run once, remember your approval, choose individual commands, skip setup or cancel. An approval covers the exact list for this repository. Code called by those commands can change independently.
- Commands run in one non-interactive Bash session in the new directory. Use `--verbose` for command output or `--no-setup` to skip setup. If a step fails, the default is to stop. Retrying may repeat changes the command already made. Your new branch and directory remain available.
- Use `--print-path` for scripts. It leaves the editor closed unless explicitly requested. Supply all required arguments and check the exit code before using the path. On success stdout contains just the absolute path and a newline.

If checkout fails after Git creates a branch, Worktree reports partial success (`3`) and preserves the branch. Check `git worktree list` and `git branch` before retrying. Worktree verifies the checkout, branch and commit before it runs setup or opens the editor.

Run `worktree new --help` for all options.

[All commands](../../README.md#commands) · [Technical specification](../specifications/new.md)
