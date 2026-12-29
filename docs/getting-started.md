# Your first worktree

A Git worktree is a directory where you can work on a branch. Linked worktrees share branches and commits, but each has its own files and staging area. A change you haven't committed in one checkout stays there.

## Start in your project

Follow the [installation guide](installation.md), then open a terminal in a Git repository with at least one commit. Use a project with the default settings and no existing `feature/add-search` branch for this example.

```sh
git status
worktree config
```

If there are no configuration files, Worktree shows the built-in defaults. You can start immediately.

## Preview and create

```sh
worktree new feature "Add search" --dry-run
```

Check **Branch**, **Base** and **Directory**. The preview uses local Git data. The real run can fetch a newer base. To start from a specific local branch instead, add `--base main` to both commands, substituting your branch name.

```sh
worktree new feature "Add search"
git worktree list
```

You should see your original checkout and a second one on `feature/add-search`. If the original is `projects/shop`, the new directory is `projects/shop-worktrees/feature/add-search`. Worktree opens the new directory in your editor when available. Add `--no-open` to skip that step.

## Work in the right directory

Opening an editor leaves your terminal where it was. To work in the new checkout, open a second terminal in the original repository. If you run Worktree from source, use the absolute launcher path in this new terminal.

```sh
worktree_path=$(worktree open feature/add-search --print-path) && cd "$worktree_path"
git status
```

With [shell integration](commands/shell-init.md), you can also run `worktree cd feature/add-search` and return with `worktree cd -`.

Check that Git shows `feature/add-search` before editing or [committing](commands/commit.md). To reopen the directory in your editor, run `worktree open feature/add-search`.

## Clean up the example

Return to your original terminal. Save anything you want to keep first. Removal deletes the whole worktree directory, including ignored files. Keeping a branch preserves commits only.

```sh
worktree remove feature/add-search --keep-branch --dry-run
```

If the preview shows the expected folder, remove it and keep the branch.

```sh
worktree remove feature/add-search --keep-branch
```

Review the selection and confirm. Use `worktree add feature/add-search` to check out that branch again. Omitting `--keep-branch` also requests deletion of the local branch.

## Make it yours

Run [`worktree setup`](commands/setup.md) to choose which preferences to share across projects. Review the base branch, directory, optional ticket prefix and suggested commands. Select **Just me** for a personal file or **My team** to prepare a file you can commit. Review the JSON before saving.

### Keyboard controls

Use ↑ and ↓ to navigate, Space to toggle checkboxes, and Enter to confirm. The › marker shows focus even with `NO_COLOR`. Press Tab or → to insert a suggestion in an empty field. Escape goes back when a previous step is available. Ctrl+C interrupts the operation.

Search keeps your selections, including any hidden by the filter. In `sync -i` and `open --multiple`, **Review selection** clears the filter so you can check everything before proceeding. Removal always shows the selected worktrees for review.

[Common workflows](workflows.md) · [All commands](../README.md#commands) · [Troubleshooting](troubleshooting.md)
