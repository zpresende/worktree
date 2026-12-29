# worktree shell-init

An executable runs in its own process. To let [worktree cd](cd.md) change your current directory, load a function in your shell.

Run `worktree shell-init` for instructions. Run the matching line below to try it in the current session. To enable it in future sessions, add that line to the indicated file.

**Zsh** · `~/.zshrc`

```sh
eval "$(worktree shell-init zsh)"
```

**Bash** · `~/.bashrc` or the file that loads your interactive Bash settings

```sh
eval "$(worktree shell-init bash)"
```

For a standalone executable or source launcher outside your `PATH`, supply its absolute path in the initialization line. Replace the example path and shell with your own.

```sh
eval "$("/absolute/path/to/worktree" shell-init zsh)"
```

Only evaluate initialization code from a trusted Worktree installation. After loading it, use `worktree cd` from any checkout. The function forwards other commands to that same executable. Reloading preserves the previous worktree in this session. Native `cd` keeps working as usual.

Worktree leaves your startup files, aliases and `PATH` alone. To disable the integration, remove the line you added and start a fresh terminal.

[Installation](../installation.md) · [Troubleshooting](../troubleshooting.md)
