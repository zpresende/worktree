# worktree commit

Run `worktree commit` in the checkout containing your changes. Worktree suggests a description from the branch name. Accept it with Tab or Right Arrow, or type your own. Review the message and selected files before committing. A complete command goes straight to the commit when no decisions remain.

## Select files

On `feature/ACME-123-add-search`, these examples use the subject `feat(ACME-123): Add search`. Choose one based on the changes you want to include.

| Command                                     | Result                                                           |
| ------------------------------------------- | ---------------------------------------------------------------- |
| `worktree commit "Add search"`              | Commit the staged changes.                                       |
| `worktree commit -a "Add search" --dry-run` | Preview the selection and message without staging or committing. |
| `worktree commit -a "Add search"`           | Include changes throughout this checkout.                        |
| `worktree commit --interactive`             | Review the files and message interactively.                      |

- By default, commit only staged changes. If nothing is staged, choose files interactively or stage them first. Use `--staged` to require existing staging.
- **`-a, --all` includes new unignored files** alongside tracked edits and deletions throughout this checkout. Partially staged files require a decision before including their remaining edits. Use `--dry-run` to preview the selection.
- Dry runs skip external Git filters. If a filter applies, the preview warns that file contents may differ when you commit.

## Change the message or amend a commit

- Override the inferred type with a positional type as in `worktree commit fix "Handle empty results"`. Use `--scope search` for a scope, `--ticket ACME-456` for a different ticket or `--no-ticket` to omit the identifier.
- Use `--amend` to review the last commit. Run `worktree commit --amend --no-edit` to keep its message and include staged changes. Worktree checks cached remote references and asks before rewriting published or uncertain history. It never amends the base branch or pushes automatically.

Run `worktree commit --help` for all options.

[All commands](../../README.md#commands) · [Technical specification](../specifications/commit.md)
