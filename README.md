# Worktree

Worktree is a command-line tool for managing Git worktrees and committing changes in them. Choose your editor and branch types once, then set the base branch, directory and setup commands for each project.

**[v0.8.0](CHANGELOG.md)** — Find and open existing worktrees in your editor with [`worktree open`](docs/commands/open.md). Check out a branch or GitHub pull request with [`worktree add`](docs/commands/add.md), or start a new branch with [`worktree new`](docs/commands/new.md). Record changes with [`worktree commit`](docs/commands/commit.md), update the branch with [`worktree sync`](docs/commands/sync.md) and clean up with [`worktree remove`](docs/commands/remove.md). Setup is optional. Use `worktree setup` to save preferences and `worktree config` to inspect them.

## Getting started

Homebrew installation is planned for v1.0.0 through [zpresende/tap](https://github.com/zpresende/homebrew-tap). For now, run Worktree from source or build the standalone executable locally.

Worktree targets macOS 13 or later and glibc-based Linux on ARM64 and x64. Repository commands require **Git 2.45 or later**. The standalone binary includes its runtime. To run from source, use **Bun 1.4.3**, clone the repository and install the locked dependencies.

```sh
git clone https://github.com/zpresende/worktree.git
cd worktree
bun install --frozen-lockfile
cli="$PWD/worktree"
"$cli" --version
```

In the same terminal, switch to the Git repository you want to configure.

```sh
cd /path/to/your/project
"$cli" setup
```

Use ↑ and ↓ to navigate, Space to toggle checkboxes, and Enter to confirm. The › marker shows focus even with `NO_COLOR`. Press Tab or → to insert a suggestion in an empty field. Escape goes back when a previous step is available. Ctrl+C interrupts the operation.

Search keeps your selections, including any hidden by the filter. In `sync -i` and `open --multiple`, **Review selection** clears the filter so you can check everything before proceeding. Removal always shows the selected worktrees for review.

On first setup, **All projects** creates global preferences and a separate project configuration. Choose **This project only** to keep everything in the project.

Review the JSON for each file before saving. Press Enter to **Save**, choose **Save and open** to open the saved files in your editor, or choose **Cancel** to leave everything unchanged. Press Ctrl+C at any step before saving to cancel. When saving both files, one confirmation covers both. If a save fails, setup rolls back the files it created.

Run the same command again to open an existing file without replacing it. Add `--no-open` to hide **Save and open** and skip opening existing files.

The local launcher runs the TypeScript source without changing the current directory. For a standalone binary, run `bun run build` and use `dist/worktree`. The binary includes the Bun runtime and dependencies. Project setup still needs Git. Neither approach installs a command on your PATH.

### Optional dependencies

You can launch Worktree from any shell. Project commands, dependency installation and automatic lockfile repair use `/bin/bash`. Without Bash, use `--no-setup` with `new` or `add`. For `sync`, use `--no-commands --no-install --no-resolve-lockfiles` to skip all shell tasks. Help, version information and global settings work without Git.

On a case-insensitive filesystem, Worktree rejects branch names that differ from an existing local branch only in case. This also applies to previews and packed branches.

## Help, previews and exit codes

Run `worktree` or `worktree --help` for the command list. Each command has examples under `--help`. For example, run `worktree sync --help` to see which checkouts `--all` includes.

Use `-n` or `--dry-run` to preview a workflow with local data. Previews skip Git hooks, external filters, filesystem monitors and lazy fetches. Filtered files can appear different during a preview. Sync and PR update previews check submodule revisions and leave checks for changes inside submodules to the real operation.

Previews preserve working files, staged contents, refs and configuration. Git can refresh internal metadata while reading it, including a split index's shared file timestamp.

Worktree locates each checkout from its directory. It clears inherited repository-specific Git variables such as `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` inside the CLI process. This keeps one checkout's staging area separate from another's. If the index hides entries marked `assume-unchanged` or `skip-worktree`, inspect them with `git ls-files -v`. Commit, sync, checkout updates and removal stop when they cannot verify those paths.

| Code  | Meaning                                                          |
| ----- | ---------------------------------------------------------------- |
| `0`   | Success, including help, a valid preview or an expected no-op    |
| `1`   | Cancelled, blocked or failed before completing the operation     |
| `2`   | Invalid arguments or configuration                               |
| `3`   | Partial success. Check the recovery instructions before retrying |
| `130` | Interrupted, for example with Ctrl+C                             |

An unknown editor name is invalid input (`2`). An explicitly requested editor that cannot be found blocks the request (`1`). If automatic opening fails after a successful checkout, Worktree prints a warning and keeps the checkout. The `config` and `setup` commands can still read usable settings from a malformed configuration to help you repair it.

## Create a worktree

From any checkout, run `"$cli" new` for guided creation. Choose a branch type, enter or skip a ticket, and type a title to preview the branch name. You can edit the details before confirming. To skip the review, supply all the details up front.

```sh
"$cli" new feature ACME-123 "Add search" --dry-run
"$cli" new feature ACME-123 "Add search"
"$cli" new fix no-ticket "Fix login" --from-current --no-open
```

The second command creates `feature/ACME-123-add-search` in `../{repo}-worktrees/feature/ACME-123-add-search` by default. The original checkout keeps its current branch and uncommitted changes. A numeric ticket needs a project prefix. Use `no-ticket` or `no-jira` to skip it explicitly.

Worktree shows nearby directories relative to where you ran the command, with at most one `../`. For more distant locations it uses `~/` inside your home directory and absolute paths elsewhere. Use `--verbose` to see the absolute destination.

- `--dry-run` previews the plan with local Git data. It skips fetching, approval, creation, commands and editor launch.
- Use `--base origin/main` to choose a starting branch or `--from-current` to use the current commit. Automatic selection fetches `origin` when available. A remote base must match a branch and commit reported by that fetch. Use `--no-fetch` to deliberately use cached data, which may include deleted branches.
- Untrusted commands default to **Skip commands**. Review project commands before trusting them. Personal setup remembers your selected commands. For shared or edited lists, you can run once, remember your approval, choose individual commands, skip setup or cancel. An approval covers the exact list for this repository. Code called by those commands can change independently.
- Commands run in one non-interactive Bash session in the new directory. Use `--verbose` for command output or `--no-setup` to skip setup. If a step fails, the default is to stop. Retrying may repeat changes the command already made. Your new branch and directory remain available.
- Use `--print-path` for scripts. It leaves the editor closed unless explicitly requested. Supply all required arguments and check the exit code before using the path. On success stdout contains just the absolute path and a newline.

If checkout fails after Git creates a branch, Worktree reports partial success (`3`) and preserves the branch. Check `git worktree list` and `git branch` before retrying. Worktree verifies the checkout, branch and commit before it runs setup or opens the editor.

Run `"$cli" new --help` for all options. The [command reference](docs/commands/new.md) covers naming, conflicting branches, approval, recovery and exit codes.

## Check out an existing branch or GitHub PR

In guided creation, you can edit a conflicting branch name without starting over. For an existing local branch, you can also check it out or open its registered worktree.

Run [`worktree add`](docs/commands/add.md) without arguments for a searchable branch picker, or supply an exact branch name, ticket or GitHub pull request.

```sh
"$cli" add
"$cli" add origin/feature/ACME-123-add-search --dry-run
"$cli" add ACME-123
"$cli" add https://github.com/acme/shop/pull/456
"$cli" add -p 456 --update
"$cli" remove -p 456 --dry-run
```

A remote-only branch gets a local branch tracking the selected source. If a single-branch clone or other fetch rules prevent tracking, Worktree stops before creating a branch or directory. For an existing local branch, use `--update` to allow a fast-forward or `--no-update` to keep its current revision. An ordinary branch already checked out elsewhere keeps its existing directory and skips setup.

For a new checkout, `add` reads setup commands from the selected commit's `.worktree.json`. If that file omits `postCreateCommands`, setup has zero commands. Only a commit without a project file can inherit the main checkout's personal setup commands. Directory and editor choices still come from the invoking checkout.

A PR URL must match the repository Git actually fetches from. Use `git remote get-url origin` to check the fetch URL for `origin`. Use `-p 456` for PR #456 and a bare number for a ticket. Reviews use an isolated `pr/456` branch. Run the command again from another checkout to revisit the review. The optional GitHub CLI provides PR details. Without verified source information, setup commands and editor opening require explicit choices. If a checkout hook fails after creating the review, Worktree keeps it unverified. Incomplete review records block opening, synchronization and removal until you inspect the local Git settings.

Use `-p` or `--pr` once per command. To open or remove several reviews, pass their URLs as separate arguments. If you rename a review branch, `add`, `open` and `remove` find it by its saved PR metadata. They stop if several branches claim the same PR number.

From another checkout, remove a review by its PR URL, `--pr` number or local branch. Cleanup preserves the GitHub PR and the contributor's branch. Use `--keep-branch` to retain the local review branch and its metadata.

## Open existing worktrees

Run [`worktree open`](docs/commands/open.md) to search the current repository's checkouts. Type to filter and press Enter to open the highlighted worktree. With `-m`, press Space to select several worktrees. Selections survive filtering and open in the order you chose them.

```sh
"$cli" open
"$cli" open -m
"$cli" open ACME-123 -e zed
"$cli" open feature/ACME-123-add-search fix/ACME-456-login --dry-run
"$cli" open --main
"$cli" open .
"$cli" open -
"$cli" open -p 456
worktree_path=$("$cli" open ACME-123 --print-path) && cd "$worktree_path"
```

Use `--main` for the main checkout, `.` for the current one and `-` for the most recent other checkout created or opened through Worktree. The picker also considers recent commits. Activity history stays local under `~/.local/state/worktree/`. Opening leaves your terminal in its current directory. Use `--print-path` to get one absolute path without prompts or editor launches.

Existing worktrees open offline, even with `openInEditor` disabled. A PR number or URL opens the local revision. Forks and unverified revisions require confirmation each time. Use `worktree add` to refresh a review. For a single missing checkout, **Create and open** starts the usual `add` workflow, including its setup approvals.

## Remove worktrees

Run `"$cli" remove` from a different checkout to choose worktrees. Type to filter, press Space to select one or more entries and press Enter to review. You can also supply exact branch names or ticket IDs. A numeric ticket requires a project prefix.

```sh
"$cli" remove ACME-123 --dry-run
"$cli" rm ACME-123 --keep-branch
"$cli" rm -anv
```

If both `ACME-123` and `feature/ACME-123-add-search` exist, the ticket matches both worktrees. Choose one interactively or supply the full local ref, such as `refs/heads/ACME-123`. Ambiguous targets stop unattended removal, even with `-fy`.

By default, removal deletes the entire directory, its Git registration and the local branch, including that branch's repository-local settings. **`--keep-branch` preserves the branch, commits and tracking settings.** Save any uncommitted files you need first. The CLI keeps remote branches and checks publication against cached remote-tracking refs without fetching.

- `-n, --dry-run` previews the plan. Add `-v, --verbose` for absolute paths and full file lists.
- `-a, --all` considers only registered worktrees inside `worktreeDirectory`. The main checkout and your current worktree are always protected. Review the reasons for any skips.
- `-k, --keep-branch` keeps the local branch so you can return to it later.
- `-y, --yes` skips ordinary confirmation. Scripts must supply explicit targets or `--all` and use `--yes` for actual removal.
- `-f, --force` allows discarding uncommitted changes. Combining it with `--yes` requires one explicit, unambiguous worktree. Neither flag approves deleting unpublished commits.

Nested repositories require manual handling, including inside ignored `dist/` or `node_modules/` directories. Neither `--force` nor `--yes` bypasses this protection.

See the [removal reference](docs/commands/remove.md) for ignored files, safety checks, partial cleanup and exit codes.

## Sync worktrees

Run `"$cli" sync` in a checkout to bring its branch up to date with the project's base branch. The current checkout can be the main repository or a linked worktree. You can also name branches or tickets from another checkout in the same repository.

```sh
"$cli" sync --dry-run
"$cli" sync
"$cli" sync ACME-123 --rebase
"$cli" sync 123 456 --base origin/develop
"$cli" sync -i
"$cli" sync --all --dry-run
```

**`sync --all` covers linked worktrees in this Git repository only.** It includes linked worktrees outside `worktreeDirectory` and excludes the main checkout and registered PR reviews. To refresh a review, run `worktree add --pr 456` from another checkout. Each target uses its own project settings. Worktree fetches each required remote once and records the base commits before processing targets in sequence.

- Use `--base` to override `baseBranch`. Otherwise automatic detection checks `origin/HEAD`, `origin/develop`, `origin/main` and `origin/master`. For a local-only project, specify a local branch. Use `--no-fetch` for cached references or `--dry-run` for a local preview.
- Sync fast-forwards when possible and merges divergent branches by default. Choose `--rebase` or `--ff-only` to override the strategy. A local counterpart of the remote base only accepts fast-forward updates. Worktree never pushes.
- Commit or stash tracked changes before syncing. If a target is blocked or encounters conflicts, independent worktrees can still finish. Follow the printed Git recovery instructions in the affected checkout.
- If incoming commits change `.worktree.json`, the preview uses the incoming settings for post-sync commands when only the incoming side changed the file. If both sides changed it, the preview warns that it uses current settings. The actual run reads the resulting checkout before requesting approval.
- Sync checks for nested repositories in the paths an update could change. If the checkout, revision or proposed commands change during approval, Worktree stops the affected step. Completed Git updates remain in place.
- Review commands before approving them. Worktree can regenerate supported lockfiles when they are the only conflicts, install dependencies when manifests or lockfiles change, and run `postSyncCommands` after an update. These approvals are separate from creation. **Allow for this sync** covers identical commands for the same purpose across the selected worktrees in this invocation. **Skip commands** is the default. Use `--no-resolve-lockfiles`, `--no-install` and `--no-commands` to skip each step independently.
- If a command fails after Git succeeds, the branch stays updated. Finish pending steps manually. Sync skips setup when the branch is already up to date.

Run `"$cli" sync --help` for options. The [sync reference](docs/commands/sync.md) covers publication checks, command approval, conflict recovery and exit codes.

## Commit changes

Run `"$cli" commit` in the checkout containing your changes. Worktree suggests a description from the branch name. Accept it with Tab or Right Arrow, or type your own. Review the message and selected files before committing. A complete command goes straight to the commit when no decisions remain.

```sh
"$cli" commit "Add search"
"$cli" commit -an "Add search"
"$cli" commit -a "Add search"
"$cli" commit fix "Handle empty results"
"$cli" commit -i
"$cli" commit --amend --no-edit
```

On `feature/ACME-123-add-search`, the first three commands generate `feat(ACME-123): Add search`. The selection determines what goes into the commit.

- By default, commit only staged changes. If nothing is staged, choose files interactively or stage them first. Use `--staged` to require existing staging.
- **`-a, --all` includes new unignored files** alongside tracked edits and deletions throughout this checkout. Partially staged files require a decision before including their remaining edits. Use `-an` to preview the selection.
- Dry runs skip external Git filters. If a filter applies, the preview warns that file contents may differ when you commit.
- Override the inferred type with a positional type such as `fix`. Use `-s search` for a scope, `-t ACME-456` for a different ticket or `--no-ticket` to omit the identifier.
- Use `--amend` to review the last commit. Add `--no-edit` to keep its message and include staged changes. Worktree checks cached remote references and asks before rewriting published or uncertain history. It never amends the base branch or pushes automatically.

Run `"$cli" commit --help` for all options. The [commit reference](docs/commands/commit.md) explains file selection, message formatting, hook behaviour and safety checks.

## Inspect your configuration

Run `worktree config` from anywhere inside a checkout, including a linked worktree. If you're using the launcher from the example above, run `"$cli" config`.

```text
◇  Branch naming
│  branchTypes         feature, fix, chore, maintenance  Global
│  ticketPrefix        ACME                              Project
│  noTicketLabel       Not set                           Default
│  maxSlugLength       50                                Default
```

The report starts with the configuration files it found. If there are none, it shows which setup command to run and still lists every available setting.

Each row shows the effective value and its source. **Project** overrides **Global**. **Detected** means Git supplied the base branch because the project didn't specify one. **Default** marks built-in settings. For example, `auto (Zed)` shows the editor detected for this terminal, while the source describes where the `auto` preference came from.

A missing ticketless label appears as **Not set**. Setting `maxCommitSubjectLength` to `null` displays **Disabled**. The report shows the number of post-creation and post-sync commands. It never runs those commands, opens an editor, fetches branches or writes configuration files.

Use `worktree config --global` to see just the global preferences and their defaults. Outside a Git repository, `worktree config` shows global preferences alongside the project defaults. Inside a repository it resolves a missing base branch using the same local Git references as setup.

## Configuration keys

The global file sets your defaults. A project can override any preference by using the same key in `.worktree.json`. Remove an override to inherit the global preference again.

A linked checkout uses its own project file as a whole. If it has none, it can use the main checkout's untracked personal file. A missing tracked `.worktree.json` stops the command with exit code `2`. Restore it before continuing. This keeps `remove --all` from silently switching to the default directory.

Both type lists require unique entries. A project list replaces the global list. Each `commitTypeMap` entry overrides just that branch type. If the merged map points to a type outside `commitTypes`, `config`, `setup` and `commit` warn you. You can still supply an allowed type explicitly.

| Key                         | Where it applies  | What to enter                                                                                    |
| --------------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| `editor`                    | Global or project | `"auto"`, `"zed"`, `"code"` (VS Code), `"cursor"`, `"webstorm"` or `"windsurf"`                  |
| `fallbackEditor`            | Global or project | An editor from the list above, excluding `"auto"`, for terminals outside an editor               |
| `openInEditor`              | Global or project | `true` to open new worktrees automatically or `false` to leave them closed                       |
| `editorWindow`              | Global or project | `"default"`, `"existing"` or `"new"`                                                             |
| `branchTypes`               | Global or project | One or more branch types, such as `["feature", "fix"]`. A project list replaces the global list. |
| `commitTypes`               | Global or project | Allowed commit types. A project list replaces the global list.                                   |
| `commitTypeMap`             | Global or project | Override individual mappings from branch to commit type, e.g. `{"feature": "feat"}`.             |
| `commitTicketPosition`      | Global or project | Put the ticket in the `"scope"` (default), `"prefix"` or `"suffix"`.                             |
| `maxCommitSubjectLength`    | Global or project | Warn when the subject exceeds this length. Defaults to `72`. Use `null` to disable.              |
| `maxSlugLength`             | Global or project | A positive integer limiting the title portion of a branch name. The default is `50`.             |
| `fetchBeforeCreate`         | Global or project | Fetch the selected remote before creating a worktree. Defaults to `true`.                        |
| `syncStrategy`              | Global or project | `"merge"` (default), `"rebase"` or `"ff-only"`                                                   |
| `autoResolveLockfiles`      | Global or project | Attempt approved lockfile repair during sync. Defaults to `true`.                                |
| `installDependenciesOnSync` | Global or project | Install dependencies after relevant changes. Defaults to `true`.                                 |
| `postSyncCommands`          | Project only      | Ordered commands to run after an update, such as `["pnpm run generate"]`. Defaults to `[]`.      |
| `baseBranch`                | Project only      | Named branch for creation, removal checks, sync and commit protection, such as `"origin/main"`   |
| `worktreeDirectory`         | Project only      | The parent directory for new worktrees, such as `"../{repo}-worktrees"`                          |
| `ticketPrefix`              | Project only      | An optional prefix, such as `"ACME"` for ticket `ACME-123`                                       |
| `noTicketLabel`             | Project only      | A label such as `"NO-TICKET"` for branches without tickets. Omit it or use `null` for no label.  |
| `postCreateCommands`        | Project only      | Commands in execution order, such as `["nvm use", "pnpm install"]`, or `[]` for none             |

When you reopen a file, setup reports invalid entries and keeps using valid settings. It leaves the file unchanged so you can correct it in your editor.

## Global preferences

Choose **All projects** during project setup or run `"$cli" setup --global` separately to create `~/.config/worktree/config.json`. These are the built-in defaults.

```json
{
  "editor": "auto",
  "openInEditor": true,
  "editorWindow": "default",
  "branchTypes": ["feature", "fix", "chore", "maintenance"],
  "maxSlugLength": 50,
  "commitTypes": [
    "feat",
    "fix",
    "chore",
    "docs",
    "style",
    "refactor",
    "perf",
    "test",
    "build",
    "ci",
    "revert"
  ],
  "commitTypeMap": {
    "feature": "feat",
    "bugfix": "fix",
    "hotfix": "fix",
    "maintenance": "chore"
  },
  "commitTicketPosition": "scope",
  "maxCommitSubjectLength": 72,
  "fetchBeforeCreate": true,
  "syncStrategy": "merge",
  "autoResolveLockfiles": true,
  "installDependenciesOnSync": true
}
```

The wizard offers Auto-detect and the supported editors it finds on this machine. It checks executable paths and, on macOS, registered applications and Applications folders. Auto-detect saves `"editor": "auto"` so it can adapt to another terminal.

Standalone terminals such as Terminal.app have no host IDE. With Auto-detect, setup automatically selects the only supported editor it finds as the fallback. If it finds several, it asks you to choose one. For example, `"fallbackEditor": "zed"` uses Zed in Terminal.app while the VS Code terminal still uses VS Code. Selecting a specific preferred editor skips this question and uses that editor everywhere.

If the fallback is missing or unavailable, Auto-detect checks `VISUAL`, then `EDITOR`, then the system opener for configuration files. For directories, `worktree config` shows `auto (No editor detected)` when no launcher is available. You can still create a checkout and use the printed navigation command. Previews show the editor's default for unsupported window options and mark support as unverified when it requires running the editor. Project settings can inherit or override the global fallback. To add a fallback to an existing configuration, reopen it with setup and add the `fallbackEditor` field.

`openInEditor` controls whether to open new worktrees automatically. When enabled, the wizard checks the selected editor's CLI help for both window actions. If either is unavailable, the wizard skips the window question. The `editorWindow` preference has three possible values.

- `"default"` leaves window management to the editor. A project can use this to override a global preference.
- `"existing"` reuses an existing window.
- `"new"` opens a new window.

In either wizard, select **Add custom types…** to enter comma-separated branch types. Press Tab or → in the empty field to fill in `hotfix, release, refactor`. You can edit the list before pressing Enter to confirm.

Edit `maxSlugLength`, `fetchBeforeCreate`, commit settings and sync preferences directly in either configuration file. The wizard leaves these advanced settings out. `maxSlugLength` limits the branch title. `maxCommitSubjectLength` warns about the complete commit subject without truncating it.

## Project settings

Project setup starts with your preferences, then asks for the base branch, worktree directory, optional ticket prefix, post-creation commands and sharing choice.

- If global preferences exist, review them and choose **Use global preferences** or **Customize for this project…**. Select only the settings you want to change. The rest stay in the global file so later changes apply to the project.
- If some preferences are missing, setup asks for the applicable ones and saves your answers alongside any overrides in `.worktree.json`.
- If the global file is missing, **All projects** is the default. Editor preferences and branch types go in the global file. The base branch, directory, ticket prefix and post-creation commands stay in `.worktree.json`. Sharing applies only to the project file.

For example, a project that inherits all its preferences and has an NVM version file and a pnpm lockfile might use the following `.worktree.json` at the repository root.

```json
{
  "baseBranch": "origin/main",
  "worktreeDirectory": "../{repo}-worktrees",
  "ticketPrefix": "ACME",
  "postCreateCommands": ["nvm use", "pnpm install"]
}
```

- Setup uses the detected base branch automatically when there are no alternatives. Otherwise, press Enter to accept the displayed branch or select **Choose another branch…** to search local and remote-tracking branches. Setup checks the local `origin/HEAD` target, then `origin/develop`, `origin/main`, `origin/master` and the main checkout's current branch, in that order. It saves the selected branch name without fetching. With a detached main checkout and no detected remote base, setup offers named branches or leaves the setting unset if none exist.
- Without a configured or detected remote base, only `new` and `remove` fall back to the main checkout's current branch or detached commit. Set `baseBranch` to a named branch for local sync and commit protection. Use `worktree new --base HEAD` or `--from-current` to start from the invoking checkout once.
- Press Enter to use `../{repo}-worktrees`, press Tab or → to edit the default, or type your own directory. As you type, the preview replaces `{repo}` with the main checkout's name. Relative paths start at the main checkout. Absolute paths and `~/` are supported. Worktree refuses symlinked parents and paths inside `.git`. Setup saves the template without creating a directory.
- For tickets like `ACME-123`, enter `ACME` as the ticket prefix. Setup then offers an optional label for work without a ticket. Press Enter to omit the label. You can also set `noTicketLabel` manually without a prefix. Start with a letter or digit and use letters, digits, hyphens or underscores. Choose a label distinct from the ticket prefix, ignoring case. Labels cannot start with a ticket ID. A complete ID like `ACME-123` takes precedence over a shorter label like `ACME`, even when the project uses a different prefix.
- Setup suggests commands from `.nvmrc`, package manager metadata, lockfiles, and the package's setup script. All suggestions start checked. Deselect any or all of them. You can edit the array after saving. Setup never executes these commands.

**Just me** is the default. It writes the config in the main checkout and uses Git's local exclude file to keep it untracked. Linked worktrees can open that config when they have no config of their own. Local ignore rules do not protect files already tracked by Git.

**My team** writes the file in the current checkout and leaves ignore rules alone. Setup warns you before saving if Git already ignores the file. Review and commit it yourself to share it. Neither option edits `.gitignore` or stages anything.

## Development and verification

Run the checks and both test suites locally before pushing changes.

```sh
bun run check
bun test
bun run test:compiled
```

`bun run check` runs Oxlint, Oxfmt and TypeScript's type checker without changing files. Use `bun run lint:fix` for automatic lint fixes and `bun run format` to apply formatting.

The tests drive the CLI through a Bun pseudoterminal with a temporary home directory, disposable Git repositories and a stand-in editor. `test:compiled` builds the executable and runs the same suite against it.

Run `bun run test:platform` to include a native smoke test of all eight commands. The first build downloads the pinned Bun runtime archive from npm, verifies its SHA-512 digest and caches it under `dist/.runtimes`. Builds require `tar` and, on macOS, the Xcode command line tools.

Run `bun run build:release` on macOS to build and verify all four targets. Follow the [compatibility checklist](docs/compatibility.md) to test each binary on its target platform before distribution.

## Versioning

Before v1.0.0, new commands, features and breaking changes increment the minor version. Bug fixes and small refinements increment the patch version. Each version has an annotated Git tag such as `v0.2.0` and an entry in the [changelog](CHANGELOG.md).

## Roadmap

| Version | Command or milestone                                                                       | Status                |
| ------- | ------------------------------------------------------------------------------------------ | --------------------- |
| 0.1.0   | `worktree setup` for global and project settings                                           | Available from source |
| 0.2.0   | `worktree config` and configuration resolution                                             | Available from source |
| 0.3.0   | [`worktree new`](docs/commands/new.md) creates a new branch and its worktree               | Available from source |
| 0.4.0   | [`worktree remove`](docs/commands/remove.md) removes worktrees and local branches          | Available from source |
| 0.5.0   | [`worktree sync`](docs/commands/sync.md) updates worktrees from their base branches        | Available from source |
| 0.6.0   | [`worktree commit`](docs/commands/commit.md) creates or amends a commit in this checkout   | Available from source |
| 0.7.0   | [`worktree add`](docs/commands/add.md) checks out existing branches and GitHub PRs         | Available from source |
| 0.8.0   | [`worktree open`](docs/commands/open.md) opens existing worktrees in your editor           | Available from source |
| 0.9.0   | [`worktree cd` and optional shell integration](docs/commands/open.md#future-scope)         | Planned               |
| TBD     | [`worktree sync` refreshes PR reviews](docs/commands/add.md#future-scope)                  | Planned               |
| TBD     | `worktree run` reruns setup commands in an existing worktree                               | Planned               |
| TBD     | Shell autocompletion                                                                       | Planned               |
| TBD     | [`worktree remove --merged`](docs/commands/remove.md#future-scope) filters by merge status | Planned               |
| TBD     | `worktree prune` cleans up stale worktree registrations                                    | Proposed              |
| 1.0.0   | Stable CLI, installation and GitHub Actions on macOS and Linux                             | Planned               |

## License

Worktree is available under the [MIT license](LICENSE). Run `worktree --license` to read it offline.
