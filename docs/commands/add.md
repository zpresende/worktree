# worktree add

Run `worktree add` without arguments for a searchable branch picker, or supply an exact branch name, ticket or GitHub pull request.

```sh
worktree add origin/feature/ACME-123-add-search --dry-run
worktree add origin/feature/ACME-123-add-search
```

## Existing branches

You can also use `worktree add ACME-123` to find the branch by ticket.

A remote-only branch gets a local branch tracking the selected source. If a single-branch clone or other fetch rules prevent tracking, Worktree stops before creating a branch or directory. For an existing local branch, use `--update` to allow a fast-forward or `--no-update` to keep its current revision. An ordinary branch already checked out elsewhere keeps its existing directory and skips setup.

For a new checkout, `add` reads setup commands from the selected commit's `.worktree.json`. If that file omits `postCreateCommands`, setup has zero commands. Only a commit without a project file can inherit the main checkout's personal setup commands. Directory and editor choices still come from the invoking checkout.

## Review a GitHub pull request

```sh
worktree add https://github.com/acme/shop/pull/456 --no-setup --no-open
```

A PR URL must match the repository Git actually fetches from. Use `git remote get-url origin` to check the fetch URL for `origin`. Use `-p 456` for PR #456 and a bare number for a ticket. Reviews use an isolated `pr/456` branch. To refresh it from another checkout, run `worktree add --pr 456 --update --no-setup --no-open`.

The optional GitHub CLI provides PR details. Without verified source information, setup commands and editor opening require explicit choices. If a checkout hook fails after creating the review, Worktree keeps it unverified. Incomplete review records block opening, synchronization and removal until you inspect the local Git settings.

Use `-p` or `--pr` once per command. To open or remove several reviews, pass their URLs as separate arguments. If you rename a review branch, `add`, `open` and `remove` find it by its saved PR metadata. They stop if several branches claim the same PR number.

Preview removal with `worktree remove --pr 456 --dry-run` from another checkout. Remove a review by its PR URL, `--pr` number or local branch. Cleanup preserves the GitHub PR and the contributor's branch. Use `--keep-branch` to retain the local review branch and its metadata.

Run `worktree add --help` for all options.

[All commands](../../README.md#commands) · [Technical specification](../specifications/add.md)
