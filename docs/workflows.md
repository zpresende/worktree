# Common workflows

Run these examples from a checkout of the relevant repository. Each example is independent. Substitute your own branch, ticket, remote or pull request.

## Start a feature with a ticket

```sh
worktree new feature ACME-123 "Add search"
```

This creates `feature/ACME-123-add-search`. With `ticketPrefix` set to `ACME`, you can also supply just `123`. Use `worktree open ACME-123` to find the checkout again.

## Skip the ticket prompt

```sh
worktree new chore no-ticket "Update dependencies"
```

The default branch name is `chore/update-dependencies`. Set [`noTicketLabel`](configuration.md#configuration-keys) if you want a label in the name. The older `no-jira` spelling also works.

## Review a GitHub pull request

From a checkout of the matching repository, use the URL a colleague sent you. Skip project commands and editor launch while you inspect unfamiliar code.

```sh
worktree add https://github.com/acme/shop/pull/456 --no-setup --no-open
```

The review uses a local `pr/456` branch. To fetch later changes, run the following from another checkout. A fast-forward keeps the local review on the contributor's history.

```sh
worktree add --pr 456 --update --no-setup --no-open
```

Use `worktree open --pr 456` to open the local revision after reviewing its source. Preview cleanup with `worktree remove --pr 456 --dry-run`. Removing a local review leaves the PR and the contributor's branch intact.

## Interrupt a feature for an urgent fix

```sh
worktree new fix no-ticket "Restore login" --base origin/main
```

Your unfinished feature stays in its own directory. The fix starts from `origin/main`. For a local-only repository, use `--base main` if that's your base branch. Run `worktree open -` to return to the previous checkout if it appears in Worktree's recent history.

## Sync several worktrees

```sh
worktree sync --all --dry-run
```

Check the target list and bases. Run `worktree sync --all` to proceed or `worktree sync --interactive` to select a subset. This covers linked worktrees in this repository, including those outside the configured directory. It excludes the main checkout and PR reviews. See [how batch selection differs for removal](troubleshooting.md#batch-selection-for-sync-and-removal).

## Commit just the staged changes or include everything

In your feature checkout, stage the changes you want with Git, then commit them.

```sh
git add src/search.ts
worktree commit "Add search"
```

Alternatively, preview **all** changes in the checkout, including new files Git doesn't ignore, before committing them.

```sh
worktree commit -a "Add search" --dry-run
worktree commit -a "Add search"
```

Both forms generate `feat(ACME-123): Add search` on `feature/ACME-123-add-search` with default settings. [File selection](commands/commit.md) determines what goes into the commit.

## Free up disk space and keep the branch

Commit the changes you want to keep. From another checkout, preview removal and check the directory carefully. Even ignored files in that directory will be removed.

```sh
worktree remove feature/add-search --keep-branch --dry-run
worktree remove feature/add-search --keep-branch
```

Later, run `worktree add feature/add-search` to restore the checkout from the saved branch.

## Navigate without an editor

```sh
worktree_path=$(worktree open feature/add-search --print-path) && cd "$worktree_path"
```

The shell changes directory only if the lookup succeeds. Quoting the variable preserves spaces in the path. Use `worktree open --main --print-path` to locate the main checkout.

[All commands](../README.md#commands) · [Configuration](configuration.md) · [Troubleshooting](troubleshooting.md)
