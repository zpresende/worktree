# Configuration

Run [`worktree setup`](commands/setup.md) to create a file or [`worktree config`](commands/config.md) to see which settings apply. Both files are optional.

| File                                  | Scope                                    |
| ------------------------------------- | ---------------------------------------- |
| `~/.config/worktree/config.json`      | Personal preferences across repositories |
| `.worktree.json` at the checkout root | Project settings and overrides           |

Explicit command options take precedence over project settings, then global preferences, then built-in defaults. Git supplies a base branch when it can detect one.

[All keys](#configuration-keys) · [Global defaults](#global-preferences) · [Project example](#project-settings)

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

Choose **All projects** during project setup or run `worktree setup --global` separately to create `~/.config/worktree/config.json`. These are the built-in defaults.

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
