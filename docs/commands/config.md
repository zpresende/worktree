# worktree config

Run `worktree config` from anywhere inside a checkout, including a linked worktree.

For example, a project can define a ticket prefix while inheriting your global branch types.

```text
◇  Branch naming
│  branchTypes         feature, fix, chore, maintenance  Global
│  ticketPrefix        ACME                              Project
│  noTicketLabel       Not set                           Default
│  maxSlugLength       50                                Default
```

The report starts with the configuration files it found. If there are none, it shows which setup command to run and still lists every available setting.

Each row shows the effective value and its source. **Project** overrides **Global**. **Detected** means Git supplied the base branch because the project didn't specify one. **Default** marks built-in settings. For example, `auto (Zed)` shows the editor detected for this terminal, while the source describes where the `auto` preference came from.

A missing ticketless label appears as **Not set**. Setting `maxCommitSubjectLength` to `null` displays **Disabled**. The report shows the number of post-creation and post-sync commands. It never runs those commands, opens an editor, fetches branches or writes configuration files.

Use `worktree config --global` to see just the global preferences and their defaults. Outside a Git repository, `worktree config` shows global preferences alongside the project defaults. Inside a repository it resolves a missing base branch using the same local Git references as setup.

Run `worktree config --help` for all options.

[All commands](../../README.md#commands) · [Configuration keys](../configuration.md#configuration-keys)
