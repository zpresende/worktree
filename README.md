# Worktree

[![CI](https://github.com/zpresende/worktree/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zpresende/worktree/actions/workflows/ci.yml)
[![Latest tag](https://img.shields.io/github/v/tag/zpresende/worktree?sort=semver&label=version)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Platforms: macOS and Linux](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux-lightgrey)](docs/installation.md)

Work on multiple Git branches at once without switching branches or stashing changes.

Keep your feature open while you fix a bug or review a pull request. Worktree gives each branch its own directory, working files and staging area. All checkouts share the same Git history.

## Installation

Install Worktree with [Homebrew](https://brew.sh) on macOS 13+ or glibc-based Linux. Both platforms support ARM64 and x64.

```sh
brew install zpresende/tap/worktree
worktree --version
```

You'll need **Git 2.45 or later** to work in a repository. The executable includes its runtime.

[Update or uninstall](docs/installation.md#homebrew) · [Download a standalone executable](docs/installation.md#standalone-download) · [Run from source](docs/installation.md#run-from-source)

## Getting started

### Your first worktree in 60 seconds

Start in a Git repository with at least one commit. This example uses the built-in defaults. No setup is required.

**1. Preview the branch and directory.**

```sh
worktree new feature "Add search" --dry-run
```

**2. Create the worktree.**

```sh
worktree new feature "Add search"
```

Worktree creates `feature/add-search` and opens it in your editor if one is available. Your terminal stays in the original checkout. For a repository named `shop`, your directories now look like this.

```text
projects/
├── shop/                          ← your original checkout
└── shop-worktrees/
    └── feature/
        └── add-search/            ← your new checkout
```

**3. Reopen it later** from either checkout.

```sh
worktree open feature/add-search
```

Prefer the terminal? Run `worktree shell-init` to enable [Zsh or Bash integration](docs/commands/shell-init.md). Then use `worktree cd feature/add-search` to enter the checkout and `worktree cd -` to return. You can also get the full path with `worktree cd feature/add-search --print-path`.

**4. Preview cleanup** from the original checkout.

```sh
worktree remove feature/add-search --dry-run
```

This preview leaves everything in place. **Removing a worktree normally deletes the entire directory and its local branch.** Use `--keep-branch` to keep the branch. Remote branches are unaffected.

[Walk through your first worktree](docs/getting-started.md) · [Explore common workflows](docs/workflows.md)

## Commands

| Command                                              | When to use it                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| [`worktree new`](docs/commands/new.md)               | Start a new branch in its own directory.                             |
| [`worktree add`](docs/commands/add.md)               | Check out an existing branch or review a GitHub pull request.        |
| [`worktree open`](docs/commands/open.md)             | Find an existing checkout, open it in your editor or print its path. |
| [`worktree cd`](docs/commands/cd.md)                 | Navigate to a checkout in this terminal.                             |
| [`worktree shell-init`](docs/commands/shell-init.md) | Enable terminal navigation in Zsh or Bash.                           |
| [`worktree sync`](docs/commands/sync.md)             | Update one or more branches from their base branches.                |
| [`worktree commit`](docs/commands/commit.md)         | Create or amend a commit in the current checkout.                    |
| [`worktree remove`](docs/commands/remove.md)         | Remove finished worktrees and optionally keep their branches.        |
| [`worktree setup`](docs/commands/setup.md)           | Save personal preferences or configure a project.                    |
| [`worktree config`](docs/commands/config.md)         | See which settings apply and where they came from.                   |

Run `worktree --help` for the command list or `worktree new --help` for examples and options. Use `--dry-run` with `new`, `add`, `open`, `cd`, `sync`, `commit` or `remove` to preview the operation.

## Configuration

Run `worktree setup` in a repository to choose your editor, branch types, base branch, directory, ticket prefix and setup commands. To reuse preferences across repositories, choose **All projects** or run `worktree setup --global`.

Project settings in `.worktree.json` override global preferences in `~/.config/worktree/config.json`. Run `worktree config` to see the effective values, including defaults.

Review project commands before approving them. Use `--no-setup` with `new` or `add` to skip them.

[Configuration keys and examples](docs/configuration.md) · [Troubleshooting and exit codes](docs/troubleshooting.md)

## Help and feedback

- [Ask a question](https://github.com/zpresende/worktree/discussions/categories/q-a) about setup, commands or workflows.
- [Report a bug](https://github.com/zpresende/worktree/issues/new?template=01-bug-report.yml) with the command you ran and what happened.
- [Request a feature](https://github.com/zpresende/worktree/issues/new?template=02-feature-request.yml) and describe the problem it would solve.

## Project

[Changelog](CHANGELOG.md) · [Roadmap](docs/roadmap.md) · [Development](docs/development.md) · [Release checklist](docs/compatibility.md)

## License

Worktree is available under the [MIT license](LICENSE). Run `worktree --license` to read it offline.
