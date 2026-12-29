# worktree cd

Change your terminal's directory to an existing checkout in this repository. Enable [shell integration](shell-init.md) once in Bash or Zsh. Previews and path lookups also work directly from the executable.

Run `worktree cd` to browse. Type to filter by branch, ticket, PR or path. The preview follows the highlighted checkout. Use ↑ and ↓ to move, Enter to select and Esc to cancel. Recent checkouts appear first, followed by the main and current checkouts. Unavailable entries are disabled.

| Task                                                       | Command                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Enter a branch's checkout                                  | `worktree cd feature/ACME-123-add-search`                                     |
| Find a ticket                                              | `worktree cd ACME-123`                                                        |
| Use the configured ticket prefix                           | `worktree cd 123`                                                             |
| Match the configured ticketless label                      | `worktree cd no-ticket` or `worktree cd no-jira`                              |
| Select the literal branch named 123                        | `worktree cd refs/heads/123`                                                  |
| Enter a local PR review                                    | `worktree cd --pr 456` or `worktree cd https://github.com/acme/shop/pull/456` |
| Return to this checkout's root                             | `worktree cd .`                                                               |
| Return to the main checkout, whatever its branch           | `worktree cd --main`                                                          |
| Go back to the directory you left in the previous checkout | `worktree cd -`                                                               |

## Moving between checkouts

From `shop/src/components`, run `worktree cd feature/add-search`. Run `worktree cd -` to return to `shop/src/components`. Another `worktree cd -` takes you back to the feature. If the subdirectory was deleted, you land at the verified checkout root.

Each shell remembers one previous checkout per repository. Only a successful move between checkouts updates it. Running `worktree cd .` in a subdirectory takes you to the current checkout's root and preserves this history. At the root it does nothing. The [open command](open.md) and its picker share recent activity across terminals.

## Preview and scripting

```sh
worktree cd --main --dry-run
worktree cd feature/add-search -nv
destination=$(worktree cd feature/add-search --print-path) && git -C "$destination" status
```

Use `-n` or `--dry-run` to preview, and `-v` or `--verbose` for absolute paths, revision and status. `--print-path` needs a single unambiguous selector and writes only the absolute path to stdout. Check the exit status before using it. The previous checkout shortcut always needs integration.

The command uses registered local worktrees and never fetches or creates one. For a missing branch or review, see [add](add.md) and [new](new.md). Entering a directory can trigger shell hooks. Worktree asks before entering a fork or a PR revision it cannot verify. Printing a path grants no approval.

[Shell integration](shell-init.md) · [Troubleshooting](../troubleshooting.md) · [Specification](../specifications/cd.md)
