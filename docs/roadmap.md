# Roadmap

## Available from source

The [eight command guides](../README.md#commands) cover the current CLI. See the [changelog](../CHANGELOG.md) for the history of each release.

## v1.0.0

The first stable release focuses on the existing commands, consistent configuration, Git safety, cross-platform checks, documentation and Homebrew distribution for macOS and Linux. Follow the [release checklist](compatibility.md) for validation and publishing.

## After v1

These ideas have no assigned release dates.

- [`worktree cd` and optional shell integration](specifications/open.md#future-scope) for changing the current terminal's directory.
- [Refresh pull request reviews with `worktree sync`](specifications/add.md#future-scope).
- `worktree run` to rerun setup commands in an existing checkout.
- Shell completion.
- [`worktree remove --merged`](specifications/remove.md#future-scope) to filter by merge status.
- A proposed `worktree prune` command to clean up stale registrations.
