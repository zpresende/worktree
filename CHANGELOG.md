# Changelog

## Unreleased

### Changed

- Show keyboard focus without color, disclose filtered selections and confirm hidden targets before opening or syncing. Escape revisits earlier wizard questions, and cancellations use neutral messages.
- Skip untrusted commands by default and explain which worktrees a sync approval covers. Warn before retrying failed steps and default to stopping.
- Offer editing, checkout or opening during guided branch collision recovery.
- Running `worktree` displays help and exits successfully. All eight commands include examples, and invalid arguments return `2` with a usage hint. Choosing **Cancel** in setup returns `1`.
- Editor previews distinguish unsupported window options from options that need verification at launch. Configuration reports directory-compatible editors.
- Validate named bases, unique branch and commit types, and ticketless labels. Warn about commit mappings excluded by the effective type list. Show disabled warnings, unset labels and local base fallback in `worktree config`.

### Fixed

- Allow concurrent history writers more time to finish and explain busy or invalid history files.
- Request a commit type for structured edits to plain-text amendments. Clarify missing remote and ticket settings, blocked removals and partial setup recovery.
- Isolate Git's repository and index environment for each CLI invocation. Reject hidden index entries when checking changes for commit, sync, checkout updates and removal.
- Protect nested repositories from removal and incoming changes, including in ignored directories. Keep PR protections in place when a checkout hook fails.
- Recheck checkout identity and commands after approval. Refuse stale remote bases after fetching and report branches left by failed creation.
- Stop on missing tracked settings before falling back to defaults. Give full ticket IDs priority over shorter ticketless labels during selection, duplicate checks and commit generation.
- Resolve `~/` and `{repo}` consistently across setup, creation and removal. Reject symlinked directory parents and paths inside `.git`. Detached setup only saves named branches.
- Respect the selected commit's entire project file for `add` setup commands. Preview incoming sync commands and flag uncertain estimates when both sides changed the configuration.
- Reject repeated `--pr` flags before acting on a review. PR selectors follow renamed branches and stop on ambiguous ownership.
- Prevent Git filters from running during removal, sync and PR update previews.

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
