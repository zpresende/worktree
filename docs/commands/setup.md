# worktree setup

Create configuration files interactively. You can skip setup entirely and use the built-in defaults.

```sh
worktree setup
```

Run this in your repository. For global preferences only, run `worktree setup --global` from any directory.

Worktree shows [shell integration instructions](shell-init.md) after global setup if you still need to enable `worktree cd`. Setup leaves your startup files alone.

## Choose where to save preferences

On first setup, **All projects** creates global preferences and a separate project configuration. Choose **This project only** to keep everything in the project.

If global preferences already exist, reuse them or override just the settings you want to change. Choose your editor and branch types, then confirm the base branch, directory and optional ticket prefix. Review the suggested setup commands. Uncheck any you don't want. Saving the list does not run it.

- **Just me** keeps the project file in the main checkout and adds a local Git exclusion. This has no effect on files already tracked.
- **My team** writes the file in the current checkout. Review and commit it yourself to share it.

Neither option edits `.gitignore` or stages files.

## Review and save

Review the JSON for each file before saving. Press Enter to **Save**, choose **Save and open** to open the saved files in your editor, or choose **Cancel** to leave everything unchanged. Press Ctrl+C at any step before saving to cancel. When saving both files, one confirmation covers both. If a save fails, setup rolls back the files it created.

Run the same command again to open an existing file without replacing it. Add `--no-open` to hide **Save and open** and skip opening existing files.

See the [configuration reference](../configuration.md) for editor detection, sharing, and settings you can edit by hand.

Run `worktree setup --help` for all options.

[All commands](../../README.md#commands) · [Inspect settings](config.md)
