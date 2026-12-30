# Roadmap

## v1.0.0 · Released December 23, 2026

[Worktree v1.0.0](https://github.com/zpresende/worktree/releases/tag/v1.0.0) is the first stable release. It ships all [eight commands](../README.md#commands) for macOS and Linux on ARM64 and x64.

[Install with Homebrew](installation.md#homebrew) · [Download a standalone executable](installation.md#standalone-download) · [Read the changelog](../CHANGELOG.md)

## v1.1.0 · Released December 30, 2026

[Worktree v1.1.0](https://github.com/zpresende/worktree/releases/tag/v1.1.0) adds shell integration for navigating between worktrees in the same terminal.

- Use [`worktree cd`](commands/cd.md) to choose an existing checkout, return to its root with `.` or revisit the previous checkout with `-`.
- Enable navigation in Zsh or Bash with [`worktree shell-init`](commands/shell-init.md). See the [navigation specification](specifications/cd.md) for the release checks.

## v1.2.0 · Planned

- Add Tab completion for commands, options and local suggestions in Zsh and Bash.
- Reuse the v1.1.0 initialization line. After upgrading, start a new shell or reload the integration to enable completion. Completion behavior will have a separate specification.

## Future ideas

These ideas have no assigned release dates.

- [`worktree new --cd` and `worktree add --cd`](specifications/cd.md#future-scope) to enter a checkout after creation, independently of opening an editor.
- [Refresh pull request reviews with `worktree sync`](specifications/add.md#future-scope).
- `worktree run` to rerun setup commands in an existing checkout.
- [`worktree remove --merged`](specifications/remove.md#future-scope) to filter by merge status.
- A proposed `worktree prune` command to clean up stale registrations.
