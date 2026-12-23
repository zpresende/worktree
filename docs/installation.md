# Installation

Worktree targets macOS 13 or later and glibc-based Linux, each on ARM64 and x64. Repository commands require Git 2.45 or later. Help, version information and global settings work without Git. Check your version with `git --version`.

## Run from source

Use Bun 1.4.3. Clone Worktree in a directory of your choice and install the locked dependencies.

```sh
git clone https://github.com/zpresende/worktree.git
cd worktree
bun install --frozen-lockfile
cli="$PWD/worktree"
"$cli" --version
```

The launcher runs the TypeScript source in your current directory. In the same terminal, change to a project you already work on. Replace the example path with your own.

```sh
cd /path/to/your/project
"$cli" new feature "Add search" --dry-run
```

Continue with [your first worktree](getting-started.md). In these guides, replace the leading `worktree` with `"$cli"`. The variable lasts for the current shell session. You can also use the absolute path to the launcher.

## Build a standalone executable

From the Worktree source directory, after installing dependencies, run the following commands.

```sh
bun run build
cli="$PWD/dist/worktree"
"$cli" --version
```

The build needs `tar` and, on macOS, the Xcode command line tools. The first build downloads and verifies the pinned runtime. The executable includes Bun and its dependencies. Neither local approach installs a command on your PATH.

## Homebrew

Once the [shared tap](https://github.com/zpresende/homebrew-tap) lists the Worktree formula, install it and check the version with the commands below. If a release has yet to reach the tap, use the [source instructions](#run-from-source).

```sh
brew install zpresende/tap/worktree
worktree --version
```

| Task                | Command                                 |
| ------------------- | --------------------------------------- |
| Check for an update | `brew outdated zpresende/tap/worktree`  |
| Upgrade             | `brew upgrade zpresende/tap/worktree`   |
| Uninstall           | `brew uninstall zpresende/tap/worktree` |

Uninstalling the formula leaves your branches, worktrees, configuration files and saved command approvals in place.

## Optional tools

- **Editor** — choose one in [setup](commands/setup.md) or use `--no-open` with `new` or `add`. For an existing worktree, print its path with `worktree open feature/add-search --print-path`.
- **GitHub CLI** — `gh` provides extra information about pull requests. Git still needs access to the repository.
- **Bash** — You can launch Worktree from any shell. Project commands, dependency installation and automatic lockfile repair use `/bin/bash`. Without Bash, use `--no-setup` with `new` or `add`. For `sync`, use `--no-commands --no-install --no-resolve-lockfiles` to skip all shell tasks.

[Getting started](getting-started.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)
