# Worktree

Worktree is a command-line tool for configuring Git worktrees. Choose your editor and branch types once, then set the base branch, directory and setup commands for each project.

**Current scope · 0.1.0** — The interactive wizards create and open configuration files. Worktree creation and management are on the [roadmap](#roadmap). Setup never runs the commands it saves.

## Getting started

Use Git and Bun 1.4.3 on macOS or Linux. Clone this repository, install the locked dependencies and save the launcher's absolute path for this terminal session.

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

Use ↑ and ↓ to navigate, Space to toggle checkboxes, and Enter to confirm. On first setup, **All projects** creates global preferences and a separate project configuration. Choose **This project only** to keep everything in the project.

Review the JSON for each file before saving. Press Enter to **Save**, choose **Save and open** to open the saved files in your editor, or choose **Cancel** to leave everything unchanged. Press Ctrl+C at any step before saving to cancel. When saving both files, one confirmation covers both. If a save fails, setup rolls back the files it created.

Run the same command again to open an existing file without replacing it. Add `--no-open` to hide **Save and open** and skip opening existing files.

The local launcher runs the TypeScript source without changing the current directory. For a standalone binary, run `bun run build` and use `dist/worktree`. The binary includes the Bun runtime and dependencies. Project setup still needs Git. Neither approach installs a command on your PATH.

## Configuration keys

The global file sets your defaults. A project can override any preference by using the same key in `.worktree.json`. Remove an override to inherit the global preference again.

| Key                  | Where it applies  | What to enter                                                                                    |
| -------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| `editor`             | Global or project | `"auto"`, `"zed"`, `"code"` (VS Code), `"cursor"`, `"webstorm"` or `"windsurf"`                  |
| `fallbackEditor`     | Global or project | An editor from the list above, excluding `"auto"`, for terminals outside an editor               |
| `openInEditor`       | Global or project | `true` to open new worktrees automatically or `false` to leave them closed                       |
| `editorWindow`       | Global or project | `"default"`, `"existing"` or `"new"`                                                             |
| `branchTypes`        | Global or project | One or more branch types, such as `["feature", "fix"]`. A project list replaces the global list. |
| `baseBranch`         | Project only      | The starting branch, such as `"origin/main"`                                                     |
| `worktreeDirectory`  | Project only      | The parent directory for new worktrees, such as `"../{repo}-worktrees"`                          |
| `ticketPrefix`       | Project only      | An optional prefix, such as `"ACME"` for ticket `ACME-123`                                       |
| `postCreateCommands` | Project only      | Commands in execution order, such as `["nvm use", "pnpm install"]`, or `[]` for none             |

When you reopen a file, setup reports invalid entries and keeps using valid settings. It leaves the file unchanged so you can correct it in your editor.

## Global preferences

Choose **All projects** during project setup or run `"$cli" setup --global` separately to create `~/.config/worktree/config.json`. These are the built-in defaults.

```json
{
  "editor": "auto",
  "openInEditor": true,
  "editorWindow": "default",
  "branchTypes": ["feature", "fix", "chore", "maintenance"]
}
```

The wizard offers Auto-detect and the supported editors it finds on this machine. It checks executable paths and, on macOS, registered applications and Applications folders. Auto-detect saves `"editor": "auto"` so it can adapt to another terminal.

Standalone terminals such as Terminal.app have no host IDE. With Auto-detect, setup automatically selects the only supported editor it finds as the fallback. If it finds several, it asks you to choose one. For example, `"fallbackEditor": "zed"` uses Zed in Terminal.app while the VS Code terminal still uses VS Code. Selecting a specific preferred editor skips this question and uses that editor everywhere.

If the fallback is missing or unavailable, Auto-detect checks `VISUAL`, then `EDITOR`, then the system opener. Project settings can inherit or override the global fallback. To add a fallback to an existing configuration, reopen it with setup and add the `fallbackEditor` field.

`openInEditor` controls whether to open new worktrees automatically. When enabled, the wizard checks the selected editor's CLI help for both window actions. If either is unavailable, the wizard skips the window question. The `editorWindow` preference has three possible values.

- `"default"` leaves window management to the editor. A project can use this to override a global preference.
- `"existing"` reuses an existing window.
- `"new"` opens a new window.

In either wizard, select **Add custom types…** to enter comma-separated branch types. Press Tab or → in the empty field to fill in `hotfix, release, refactor`. You can edit the list before pressing Enter to confirm.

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

- Setup uses the detected base branch automatically when there are no alternatives. Otherwise, press Enter to accept the displayed branch or select **Choose another branch…** to search local and remote-tracking branches. Setup checks the local `origin/HEAD` target, then `origin/develop`, `origin/main`, `origin/master` and the main checkout's current branch, in that order. It saves the selected branch name without fetching.
- Press Enter to use `../{repo}-worktrees`, press Tab or → to edit the default, or type your own directory. As you type, the preview replaces `{repo}` with the main checkout's name. Setup saves the template without creating a directory.
- For tickets like `ACME-123`, enter `ACME` as the ticket prefix. Press Enter to skip this step.
- Setup suggests commands from `.nvmrc`, package manager metadata, lockfiles, and the package's setup script. All suggestions start checked. Deselect any or all of them. You can edit the array after saving. Setup never executes these commands.

**Just me** is the default. It writes the config in the main checkout and uses Git's local exclude file to keep it untracked. Linked worktrees can open that config when they have no config of their own. Local ignore rules do not protect files already tracked by Git.

**My team** writes the file in the current checkout and leaves ignore rules alone. Setup warns you before saving if Git already ignores the file. Review and commit it yourself to share it. Neither option edits `.gitignore` or stages anything.

## Development and verification

Run `bun run check` to lint the TypeScript files with Oxlint, check formatting with Oxfmt, and run TypeScript's type checker. This command leaves files unchanged. Use `bun run lint:fix` for automatic lint fixes and `bun run format` to apply formatting.

```sh
bun run dev setup --help
bun run lint
bun run format:check
bun run typecheck
bun test
bun run test:compiled
```

The tests drive the CLI through a Bun pseudoterminal with a temporary home directory, disposable Git repositories and a stand-in editor. `test:compiled` builds the executable and runs the same suite against it.

GitHub Actions runs these checks on macOS and Linux for pushes and pull requests.

## Roadmap

| Version | Command or milestone                           | Status                |
| ------- | ---------------------------------------------- | --------------------- |
| 0.1.0   | `worktree setup` and `worktree setup --global` | Available from source |
| 0.2.0   | `worktree new`                                 | Planned               |
| 0.3.0   | `worktree remove`                              | Planned               |
| 0.4.0   | `worktree sync`                                | Planned               |
| 0.5.0   | `worktree commit`                              | Planned               |
| 1.0.0   | Stable CLI and installation                    | Planned               |

Future distribution plans include standalone binaries for macOS and Linux on ARM64 and x64 through GitHub Releases, followed by Homebrew support.
