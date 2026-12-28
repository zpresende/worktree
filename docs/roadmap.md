# Roadmap

## v1.0.0 · Released December 23, 2026

[Worktree v1.0.0](https://github.com/zpresende/worktree/releases/tag/v1.0.0) is the first stable release. It ships all [eight commands](../README.md#commands) for macOS and Linux on ARM64 and x64.

[Install with Homebrew](installation.md#homebrew) · [Download a standalone executable](installation.md#standalone-download) · [Read the changelog](../CHANGELOG.md)

## After v1

These ideas have no assigned release dates.

- [`worktree cd` and optional shell integration](specifications/open.md#future-scope) for changing the current terminal's directory.
- [Refresh pull request reviews with `worktree sync`](specifications/add.md#future-scope).
- `worktree run` to rerun setup commands in an existing checkout.
- Shell completion.
- [`worktree remove --merged`](specifications/remove.md#future-scope) to filter by merge status.
- A proposed `worktree prune` command to clean up stale registrations.
