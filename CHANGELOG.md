# Changelog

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
