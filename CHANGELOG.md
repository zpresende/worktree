# Changelog

## [1.1.0](https://github.com/zpresende/worktree/compare/v1.0.0...v1.1.0) · 2026-12-29

Move between existing checkouts in the same terminal with [`worktree cd`](https://github.com/zpresende/worktree/blob/v1.1.0/docs/commands/cd.md). If you leave `shop/src/components` to review a pull request, `worktree cd -` takes you back to `shop/src/components`.

### Getting started

Run `worktree shell-init` and follow the [instructions for Zsh or Bash](https://github.com/zpresende/worktree/blob/v1.1.0/docs/commands/shell-init.md). Shell integration is optional. Your existing settings and startup files stay unchanged.

### Added

- Run `worktree cd` to search registered checkouts and preview each directory. Jump directly by branch, ticket, local PR number or GitHub PR URL.
- Use `worktree cd .` for the current checkout’s root and `worktree cd --main` for the main checkout. Each shell remembers the previous checkout separately for each repository.
- Preview a destination with `--dry-run` or get its absolute path with `--print-path`. Both work without shell integration except when looking up the previous checkout.

### Changed

- Moving between checkouts updates the activity used by the picker and `worktree open -`. Opening an editor leaves `worktree cd -` unchanged.

### Fixed

- Keep confirmation prompts for fork and unverified PR reviews when HEAD is detached. Older detached reviews that match a recorded revision require confirmation before entry or editor launch.

## [1.0.0](https://github.com/zpresende/worktree/compare/v0.8.0...v1.0.0) · 2026-12-23

Worktree’s first stable release brings all eight commands to macOS and Linux as standalone executables. Start a branch, review a pull request, sync changes and commit in separate checkouts without interrupting work in your original directory.

### Upgrading from 0.8.0

- Repository commands now require **Git 2.45 or later**. Check your version with `git --version`. Project commands, dependency installation and automatic lockfile repair use `/bin/bash`.
- Run `worktree config` to check your settings. Worktree validates named base branches, unique branch and commit types, and ticketless labels. It warns when a branch maps to a commit type outside the allowed list.
- Untrusted commands default to **Skip commands**. After a command fails, Worktree defaults to stopping and warns before retrying.
- Invalid arguments return exit code `2` with a usage hint. Cancelling setup returns `1`. Running `worktree` without arguments displays help and returns `0`.

### Added

- Standalone downloads and SHA-256 checksums for macOS 13+ and glibc-based Linux on ARM64 and x64. The release build also generates and tests the Homebrew formula for `zpresende/tap/worktree`.
- A [quick start](https://github.com/zpresende/worktree/blob/v1.0.0/docs/getting-started.md), guides for every command, a configuration reference and troubleshooting advice. All eight commands include examples in `--help`. Use `worktree --license` to read the MIT license offline.
- When a branch name is taken during guided creation, edit the name, check out the existing branch or open its worktree.

### Changed

- Keyboard focus stays visible without color. Escape revisits earlier questions. Pickers disclose hidden selections and let you review them before opening or syncing.
- Sync explains which worktrees each command approval covers. Previews use incoming settings when only the incoming branch changed the configuration and warn when both sides changed it.
- Editor previews distinguish unsupported window options from those that require a check at launch. `worktree config` reports editors that can open directories, disabled warnings, unset labels and local base selection.

### Fixed

- Isolate each checkout from inherited Git repository and index variables. Stop when hidden index entries prevent reliable checks before committing, syncing, updating or removing a checkout.
- Protect nested repositories from removal and incoming changes, including in ignored directories. Skip external Git filters during removal, sync and PR update previews.
- Recheck checkout identity and commands after approval. Refuse stale remote bases after fetching and report branches left by failed creation.
- Stop when a tracked configuration file is missing. Use the selected commit’s full project file for `worktree add` setup commands. Resolve `~/` and `{repo}` consistently and reject symlinked directory parents and paths inside `.git`.
- Respect case-only branch collisions on case-insensitive filesystems, including packed branches. Give full ticket IDs priority over shorter ticketless labels. Save only named bases during detached setup.
- Retain PR safeguards after a checkout hook fails. Reject repeated `--pr` flags, follow renamed review branches and stop when several branches claim the same PR.
- Allow concurrent history writers more time to finish and explain busy or invalid history files. Ask for a commit type when switching a plain-text amendment to structured editing. Clarify recovery instructions for blocked removals and partial setup.

## [0.8.0](https://github.com/zpresende/worktree/compare/v0.7.0...v0.8.0) · 2026-12-23

### Added

- Open existing worktrees in your editor with `worktree open`. Search by branch, ticket or GitHub PR. Use `-m` to select several worktrees or pass multiple targets in the order you want them opened.
- Use `--main` for the main checkout, `.` for the current one and `-` for the previous one. Preview with `--dry-run` or get one absolute directory with `--print-path`.
- Open local PR reviews offline. Forks and unverified revisions require confirmation each time, including after a branch rename. If a checkout is missing, **Create and open** can hand the confirmed branch or PR to `worktree add`.

### Changed

- Worktree records creations and successful editor launches in local activity history under `~/.local/state/worktree/`. Removing a worktree clears its entry even when you keep the branch.
- `worktree add` records PR source verification for the reviewed revision. Reviews created with v0.7.0 require confirmation to open until the source is verified.

## [0.7.0](https://github.com/zpresende/worktree/compare/v0.6.0...v0.7.0) · 2026-12-23

### Added

- Check out an existing local or remote branch with `worktree add`. Search interactively or supply a branch name, full ref or ticket. Use `--update` to allow a fast-forward or `--no-update` to keep the local revision.
- Review a GitHub pull request by URL or with `worktree add --pr 456`. Each review gets an isolated local branch. Repeat the command from another checkout to refresh it. PR setup requires fresh approval, and opening a fork or unverified review requires an explicit choice.
- Remove a review by URL or PR number with `worktree remove` or `worktree rm`. Cleanup distinguishes the reviewed revision from additional local commits and leaves the GitHub PR untouched.
- Choose individual setup commands in `new` and `add` for one run. Use `-e`, `-n` and `-v` for editor selection, dry runs and verbose output.

### Changed

- **Breaking change** — Replace `worktree new --no-commands` with `worktree new --no-setup` in scripts. The `worktree sync --no-commands` flag is unchanged.
- `--print-path` leaves the editor closed unless explicitly requested. Combine it with `--dry-run` to print the planned directory without creating it.
- Regular sync excludes registered PR reviews so they stay at the reviewed revision. PR matching uses Git's effective fetch URL. Branch checkout checks tracking compatibility before creating a worktree, including in single-branch clones.

## [0.6.0](https://github.com/zpresende/worktree/compare/v0.5.0...v0.6.0) · 2026-12-22

### Added

- Create or amend a commit in the current checkout with `worktree commit`. Infer the commit type and ticket from the branch or edit the message interactively.
- Commit staged changes by default, select individual files or use `--all` to include new unignored files. Review partially staged changes before adding the remaining edits.
- Preview the message and changes with `--dry-run` without running hooks or external Git filters. Real commits respect Git hooks and signing preferences.
- Confirm direct commits to the base branch and review amendments that could rewrite published history. Worktree blocks amendments on the base branch and never pushes automatically.
- Customize commit types, branch mappings, ticket placement and subject length warnings globally or per project. Inspect effective settings with `worktree config`.

## [0.5.0](https://github.com/zpresende/worktree/compare/v0.4.0...v0.5.0) · 2026-12-22

### Added

- Update the current checkout with `worktree sync`, select linked worktrees by branch or ticket, or use `--interactive` and `--all`. Preview changes with `--dry-run`.
- Choose merge, rebase or fast-forward-only updates. Review published history before rebasing and get Git recovery instructions when a sync pauses.
- Approve automatic lockfile repair, dependency installation and project-specific post-sync commands. Inspect the new settings with `worktree config`.

## [0.4.0](https://github.com/zpresende/worktree/compare/v0.3.0...v0.4.0) · 2026-12-22

### Added

- Remove linked worktrees and their local branches with `worktree remove` or `worktree rm`. Select multiple worktrees interactively or supply branch names and tickets.
- Preview removal with `--dry-run`, preserve local branches with `--keep-branch` and limit bulk cleanup to the configured directory with `--all`.
- Review local changes, ignored files and unpublished commits before removal. Recheck each target before deleting it and report any incomplete cleanup.
- Resolve ticket collisions interactively or specify an exact local ref such as `refs/heads/ACME-123`. Deleting a branch clears its repository-local settings so a recreated branch starts without its old upstream.

## [0.3.0](https://github.com/zpresende/worktree/compare/v0.2.0...v0.3.0) · 2026-12-22

### Added

- Create a branch and worktree with `worktree new`. Use the interactive preview and review or supply the branch type, optional ticket and title directly.
- Choose a base branch, check for conflicts and preview changes with `--dry-run`. Set `fetchBeforeCreate` globally or per project to change the default fetch policy.
- Approve project commands, recover from setup failures and launch the configured editor. Use `--print-path` to capture a successful creation in scripts.
- Worktree previews and summaries show compact directory paths. Use `--verbose` to see absolute paths and command output.

### Changed

- Personal setup remembers command approval locally. Shared commands and changes to a saved list require approval before use.
- Creation stops on invalid configuration. Configuration inspection still reports valid entries alongside warnings.

## [0.2.0](https://github.com/zpresende/worktree/compare/v0.1.0...v0.2.0) · 2026-12-22

### Added

- Run `worktree config` to see effective settings and their sources. Use `--global` to inspect global preferences and defaults alone.
- The report identifies detected base branches, shows configuration file paths and suggests the appropriate setup command when no files exist.
- Project setup offers an optional `noTicketLabel` after you enter a ticket prefix. The default is `null`.
- Set `maxSlugLength` in either configuration file to override the default of 50 characters for the title portion of a branch name.

### Changed

- Setup and configuration inspection now share the same rules for resolving project overrides, global preferences and personal configuration files in linked worktrees.

## [0.1.0](https://github.com/zpresende/worktree/tree/v0.1.0) · 2026-12-22

### Added

- Interactive setup for project settings and global preferences with `worktree setup` and `worktree setup --global`.
- Editor detection, branch types, base branch selection, directory previews and suggested post-creation commands.
- Personal or shared project configuration, with a JSON preview before saving.
