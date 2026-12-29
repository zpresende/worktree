# Installation

Worktree runs on macOS 13 or later and glibc-based Linux, each on ARM64 and x64. Repository commands require **Git 2.45 or later**. Check your version with `git --version`. Help, version information and global settings work without Git.

## Homebrew

Install the latest stable release from the [shared tap](https://github.com/zpresende/homebrew-tap). Homebrew selects the executable for your platform and verifies its checksum. The executable includes its runtime.

```sh
brew install zpresende/tap/worktree
worktree --version
```

Open a terminal in a Git repository and [create your first worktree](getting-started.md). Setup is optional.

| Task                | Command                                 |
| ------------------- | --------------------------------------- |
| Check for an update | `brew outdated zpresende/tap/worktree`  |
| Upgrade             | `brew upgrade zpresende/tap/worktree`   |
| Uninstall           | `brew uninstall zpresende/tap/worktree` |

Uninstalling the formula leaves your branches, worktrees, configuration files and saved command approvals in place.

## Standalone download

Without Homebrew, download `checksums.txt` and the archive for your system from the [latest GitHub release](https://github.com/zpresende/worktree/releases/latest). Run `uname -sm` to identify your platform.

| System                 | `uname -sm`     | Archive                    |
| ---------------------- | --------------- | -------------------------- |
| macOS on Apple Silicon | `Darwin arm64`  | `worktree-darwin-arm64.gz` |
| macOS on Intel         | `Darwin x86_64` | `worktree-darwin-x64.gz`   |
| Linux on ARM64         | `Linux aarch64` | `worktree-linux-arm64.gz`  |
| Linux on x64           | `Linux x86_64`  | `worktree-linux-x64.gz`    |

Save both files in an empty directory. From that directory, set `archive` to your filename. This example verifies and extracts the Apple Silicon build.

```sh
archive=worktree-darwin-arm64.gz
awk -v file="$archive" '$2 == file' checksums.txt | shasum -a 256 -c - &&
  gzip -dc "$archive" > worktree &&
  chmod +x worktree &&
  ./worktree --version
```

On Linux, you can use `sha256sum -c -` in place of `shasum -a 256 -c -`. Use the absolute path to the executable from your project, or put it in a directory already on your `PATH`.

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

## Optional shell integration

To enable [terminal navigation](commands/cd.md), run `worktree shell-init` for setup instructions. With a standalone or source launcher, run `"$cli" shell-init` using the absolute path saved above. The [shell guide](commands/shell-init.md) includes the startup lines for Zsh and Bash. You can try either line in one session before editing any file.

## Optional tools

- **Editor** — choose one in [setup](commands/setup.md) or use `--no-open` with `new` or `add`. For an existing worktree, print its path with `worktree open feature/add-search --print-path`.
- **GitHub CLI** — `gh` provides extra information about pull requests. Git still needs access to the repository.
- **Bash** — You can launch Worktree from any shell. Project commands, dependency installation and automatic lockfile repair use `/bin/bash`. Without Bash, use `--no-setup` with `new` or `add`. For `sync`, use `--no-commands --no-install --no-resolve-lockfiles` to skip all shell tasks.

[Getting started](getting-started.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)
