# `worktree cd` and `worktree shell-init` specification

**v1.1.0** · [Roadmap](../roadmap.md) · [Open](open.md) · [Configuration](../configuration.md#configuration-keys)

Change the current shell's directory to one existing checkout in the current Git repository. The CLI finds and verifies the destination. An optional Zsh or Bash function changes directory in the invoking shell. Neither command switches branches, creates worktrees, fetches, launches editors or runs project setup.

[Targets](#1-usage-and-target-selection) · [Shell integration](#2-shell-integration-and-installation) · [Picker](#3-interactive-picker) · [History](#4-activity-and-navigation-history) · [Safety](#5-error-handling-and-safety) · [Options](#6-options-and-output) · [Acceptance checks](#acceptance-checks) · [Future scope](#future-scope)

## 1. Usage and target selection

```text
worktree cd [options] [target]
worktree cd --main [options]
worktree cd --pr <number> [options]
```

Run from the root or any subdirectory of a checkout. Reuse [single-target resolution from open](open.md#resolve-targets). Read the current repository's registrations with `git worktree list --porcelain -z`, including the main checkout and linked worktrees created by other tools or outside `worktreeDirectory`. Never scan neighboring directories or consult other projects.

| Example                                             | Destination                                                                                                             |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `worktree cd`                                       | Choose one checkout from the [picker](#3-interactive-picker).                                                           |
| `worktree cd .`                                     | Root of the checkout containing the current directory.                                                                  |
| `worktree cd --main`                                | Main checkout, even on another branch or a detached HEAD.                                                               |
| `worktree cd main`                                  | Checkout on the branch named `main`.                                                                                    |
| `worktree cd -`                                     | [Previous worktree](#4-activity-and-navigation-history) in this shell and repository, including the directory you left. |
| `worktree cd feature/ACME-123-add-search`           | Exact, case-sensitive branch match.                                                                                     |
| `worktree cd refs/heads/123`                        | Exact local branch named `123`, bypassing ticket expansion.                                                             |
| `worktree cd ACME-123`                              | Complete ticket ID, matched case-insensitively at identifier boundaries.                                                |
| `worktree cd 123`                                   | Ticket number expanded with `ticketPrefix`. A bare number always selects a ticket.                                      |
| `worktree cd no-ticket` or `worktree cd no-jira`    | Match the configured `noTicketLabel`.                                                                                   |
| `worktree cd -p 456` or `worktree cd --pr 456`      | Existing local review for PR #456.                                                                                      |
| `worktree cd https://github.com/acme/shop/pull/456` | Existing local review matching the repository and PR number.                                                            |

### Returning to the current root

Suppose `shop` is the main checkout and you're working inside a linked checkout.

```console
~/projects/shop-worktrees/feature/ACME-123-add-search/src/components
❯ worktree cd .
~/projects/shop-worktrees/feature/ACME-123-add-search
❯ worktree cd --main
~/projects/shop
```

`worktree cd .` stays on the same branch and in the same checkout. At the root it succeeds silently without invoking the shell's `cd` again. From a subdirectory it moves to the root. Both cases preserve the previous worktree and shared activity. Native `cd .` stays in the current directory.

### Matching rules

- An explicit unique target goes directly to verification and any required PR approval. A selector such as `ACME-123` must never match `ACME-1234`. Use full local refs to disambiguate branch names that resemble shortcuts.
- If no ticket prefix is configured, ask for a complete ID interactively. If no ticketless label is configured, offer the picker. Without prompts, explain how to supply a complete ID or exact branch.
- If several worktrees match, restrict the picker to those matches. Without prompts, fail and list the matching full refs. Never choose on the user's behalf. Fuzzy matching applies only inside the picker.
- A missing checkout never enters the creation flow used by `open`. A PR selector uses only recorded local reviews. A branch named `pr/456` alone does not establish a review.

## 2. Shell integration and installation

A standalone executable cannot change its parent shell's directory. Users opt in by loading one function in the shell where they want navigation.

| Command                      | Output                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `worktree shell-init`        | Human-readable installation instructions for the detected shell. If detection is uncertain, show both supported shells. |
| `worktree shell-init zsh`    | Zsh initialization code only.                                                                                           |
| `worktree shell-init bash`   | Bash initialization code only.                                                                                          |
| `worktree shell-init --help` | Usage, supported shells and examples.                                                                                   |

Initialization works outside Git, including when project settings are invalid. It must start quickly without reading repository files, scanning checkouts or making network requests. An unsupported explicit shell or extra argument returns `2` with a diagnostic on stderr and no initialization code.

### One-time setup

For Zsh, add this line to `~/.zshrc`.

```sh
eval "$(worktree shell-init zsh)"
```

For Bash, add this line to `~/.bashrc`. For a login shell, use the startup file that loads interactive Bash settings.

```sh
eval "$(worktree shell-init bash)"
```

Start a new shell or run the matching line in the current session. Follow the invoking shell when it differs from the login shell. Show both sets of instructions when the invoking shell cannot be identified. For a source checkout or standalone binary outside `PATH`, support invoking the launcher by absolute path. The function must still reach that executable after changing directories.

- Repeated initialization must preserve session history, avoid recursion and avoid duplicate registrations. No initialization step writes startup files, edits `PATH`, creates aliases or adds configuration keys. Leave native `cd` untouched.
- The function intercepts `worktree cd`. Delegate other commands to the executable, preserving arguments, input, output and exit status. Keep `worktree open` behavior intact.
- Only evaluate initialization code produced for the explicitly requested shell. Keep repository data, paths, prompts and diagnostics out of that code. Once shell completion is available, the same startup line enables it.
- After successful global setup, show the matching instructions if integration is missing. Do not add a question or claim that setup enabled it. Include both startup lines in the Homebrew formula's installation caveats and document them for standalone and source installations.

### Missing integration

When invoked directly, a navigation request must never claim that the terminal moved. Return `1` with initialization guidance. For a validated, unambiguous destination, include an absolute, shell-quoted command that the user can copy. Apply the same PR approval requirements before offering a command. Omit the command for unknown or unsafe targets. Never update history.

```text
▲  Shell integration is required to change directories.

   Add this line to ~/.zshrc and restart your terminal.

   eval "$(worktree shell-init zsh)"

   To navigate there now, run:

   cd -- '/Users/alex/projects/shop-worktrees/feature/ACME-123-add-search'
```

Help, previews and path output work without integration. The `-` shortcut always requires access to the current shell's navigation history, including in preview and path modes.

## 3. Interactive picker

Reuse the [open picker](open.md#interactive-picker) in single-selection mode. Show it even when only one checkout is available. The destination preview follows the highlighted row.

```text
┌  Change directory · shop
│
◆  Which worktree would you like to navigate to?
│  Search  _
│
│  ● feature/ACME-123-add-search            12m ago
│  ○ pr/456                       Review    1h ago
│  ○ fix/ACME-789-login           Changes   3h ago
│  ○ main                         Main
│  ○ feature/ACME-321-filters      Current
│  – fix/old-login                Missing
│
│  ~/projects/shop-worktrees/feature/ACME-123-add-search
│
└  ↑/↓ to navigate · Enter to select · Esc to cancel
```

1. Show available linked checkouts other than the current one, most recent first. Use the latest recorded creation, editor launch, successful navigation or HEAD commit time. Sort unknown times last within the group and break ties alphabetically.
2. Show the main checkout if different from the current one.
3. Show the current checkout once, including when it is also the main checkout. Selecting it from a subdirectory returns to its root.
4. Disable missing, inaccessible and invalid registrations. Display the reason and skip those rows during navigation.

Retain state badges, including changes, conflicts, rebase, locks and PR reviews. Identify detached checkouts by directory and short commit ID. Show `~` for the home directory in the preview. On narrow screens hide timestamps first, then shorten the middle of the displayed path to keep the destination recognizable. Never shorten the actual path.

| Input              | Behavior                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type               | Search branches, tickets, PR numbers and paths using case-insensitive fuzzy matching. Rank exact matches first, then relevance and recent activity. |
| ↑ / ↓              | Move between available matches and refresh the preview.                                                                                             |
| Backspace / Ctrl+U | Delete one character or clear the search. An empty query restores the original order.                                                               |
| Enter              | Accept one target. Recheck it and navigate without further prompts for ordinary checkouts. In a dry run, preview only.                              |
| Esc / Ctrl+C       | Interrupt and leave the directory and history untouched.                                                                                            |

For a query with no results show `No matching worktrees.`, clear the destination preview and keep filtering active. Enter cannot accept a stale result. If no registrations are available, explain how to inspect them. Collapse the picker after selection. Never offer multiple selection.

## 4. Activity and navigation history

|          | Shared activity                                                                           | Previous worktree                                                             |
| -------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Purpose  | Picker order and `worktree open -`                                                        | `worktree cd -`                                                               |
| Storage  | Existing [local history](open.md#local-activity-history) under `~/.local/state/worktree/` | Memory of this shell only, keyed by repository identity                       |
| Lifetime | Shared across terminals and restarts                                                      | Independent in each terminal, cleared when the shell exits                    |
| Contents | Registration identity and activity time                                                   | Identity of the checkout left and the exact directory the user left within it |

Before leaving, capture the current checkout and directory. Only after verifying a successful move to a different checkout, remember the origin in this shell and record the destination in shared activity. The first jump must work even when the shared history is empty. Never use a branch name or directory path alone to identify a registration.

```console
~/projects/shop/src/components
❯ worktree cd 123
~/projects/shop-worktrees/feature/ACME-123-add-search
❯ worktree cd -
~/projects/shop/src/components
❯ worktree cd -
~/projects/shop-worktrees/feature/ACME-123-add-search
```

- Repeated `-` toggles between checkouts, restoring the directory most recently left in each. Validate the stored registration on every use. A fresh clone or replacement at the same path cannot inherit the previous visit.
- If the original subdirectory was deleted, fall back to the verified root of that checkout. If the path now redirects outside it, enters another checkout or cannot be verified, stop. Never follow a replacement to an unintended destination.
- A successful move within the same checkout, including `cd .`, leaves both histories unchanged. If already at the destination, succeed without running directory hooks again.
- `new`, `add`, `open` and `remove` retain their shared activity behavior. They never alter the shell's previous worktree. Detect removed registrations the next time they are requested.
- Native shell navigation has its own `cd -` behavior. Do not track it with hooks. Another terminal, another project, editor launches and recent commits cannot change this shell's `worktree cd -` destination.
- Keep navigation history private to the shell even when automatic export (`set -a`) is enabled. A new child shell starts with empty history.
- Browsing, path lookup, previews, declined prompts, failed navigation and interruptions before entry leave both histories untouched. If shared history cannot be saved after a successful move, warn on stderr, retain the shell's previous worktree and return success.

With no previous worktree, report `No previous worktree in this terminal session.` For a stale registration, report `The previous worktree is no longer available.` In interactive navigation offer **Select a worktree** or **Cancel**. Without prompts return `1`. Never substitute a target from shared activity or fall back to the main checkout.

## 5. Error handling and safety

### Verify before entering

Reuse the registration, ownership and revision checks from [open](open.md). Require a live, accessible directory in the same repository. Allow dirty, conflicted, rebasing, locked and detached checkouts. Preserve working files, branches, indexes and configuration. Perform only local lookups, including for PRs. Disable lazy fetches and avoid external filters when inspecting status.

Revalidate after selection or approval and immediately before handing the destination to the shell. If the checkout, branch, revision or PR identity changed, stop and ask the user to retry. Check the directory actually entered before recording success. If a race or shell hook redirects navigation, attempt to restore the starting directory and report any failure to restore it. Never silently record the wrong destination.

### Pull request reviews

Check the selected checkout regardless of how the user found it, including shortcuts, history and picker choices. Follow [open's review provenance rules](open.md#opening-a-pr-review). Enter a verified revision from the same repository directly. For a fork or a revision whose source cannot be verified locally, show the reason and require fresh approval each time.

When HEAD is detached, use the [recorded checkout identity](add.md#review-identity) to retain review protections. A different revision requires confirmation. For older reviews without a registration ID, a matching recorded revision requires confirmation even if the original source was internal. Refuse ambiguous matches.

```text
▲  PR #456 comes from an external repository.

   Your shell may run commands automatically when entering this directory.

◆  Navigate to PR #456?
│  ● Cancel
│  ○ Navigate to worktree
└
```

Default to **Cancel**. Never persist approval, accept a bypass flag or proceed unattended when approval is required. Worktree does not run project commands, but entering a directory may trigger the user's existing shell hooks. A preview can show pending approval. Path lookup returns data only and cannot authorize a later move.

### Shell boundary

- Keep interactive input and picker output attached to the terminal, separate from the destination passed to the function. Capturing the path inside the wrapper must not disable interactive selection.
- Have the CLI distinguish a navigation request from help, a preview and public path output. Only a successful, approved navigation request may trigger the shell's built-in `cd`. Never use the unprompted public `--print-path` mode as an approval mechanism.
- Accept exactly one verified absolute destination. Reject empty, relative, multiline or control-character paths, malformed responses and failed lookups. Preserve spaces, Unicode, quotes, dollar signs, wildcards and other shell metacharacters literally.
- Call the shell's built-in `cd` with the destination as one quoted argument after `--`. Never evaluate path output as shell code. Never invoke `cd` with no argument on failure. Preserve the shell's standard directory behavior and return the operation's exit status.

### Recovery

| Condition                                      | Response                                                                                                                                           |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outside a working tree or in a bare repository | Ask the user to run the command inside a Git checkout.                                                                                             |
| No matching worktree                           | Name the selector and suggest `worktree cd` to browse. Suggest `worktree new` for a new branch or `worktree add` for an existing branch or review. |
| Missing registered directory                   | Show the missing path and suggest `git worktree prune --dry-run` for inspection. Never repair or prune automatically.                              |
| Permission denied or invalid registration      | Explain the problem, identify the path safely and suggest `git worktree list`.                                                                     |
| Checkout changed or shell could not enter it   | Report the failure, preserve the original directory where possible and suggest selecting again.                                                    |
| Ambiguous target without a terminal            | List exact branches or full refs and require a unique selector.                                                                                    |

### Invalid configuration

Warn when invalid settings limit shortcuts. Keep the picker, `.`, `-`, `--main` and exact local branches usable when their resolution is independent of the broken settings. Full ticket IDs and recorded PRs still require their usual validation. Never guess a prefix or ticketless label from unusable configuration. If required settings are invalid, return `2` and suggest an exact branch or full ref. Configuration recovery cannot relax checkout or trust checks.

## 6. Options and output

```text
Usage: worktree cd [options] [target]

Change the current terminal's directory to a worktree.

Arguments:
  target              Branch, ticket, PR URL, . or -

Target options:
  --main              Navigate to the main checkout
  -p, --pr <number>   Navigate to a local pull request review

Output options:
  -n, --dry-run       Preview the destination without navigating
  -v, --verbose       Show navigation details and absolute paths
  --print-path        Print only the absolute destination path

Options:
  -h, --help          Display help for command

Examples:
  worktree cd
  worktree cd feature/ACME-123-add-search
  worktree cd 123
  worktree cd --main
  worktree cd .
  worktree cd -
  worktree cd --pr 456

Shell integration:
  Run worktree shell-init for installation instructions.
```

Accept flags before or after a target. Reject multiple targets, conflicting selectors, repeated PR selectors and malformed PR URLs. Reject `--multiple`, `--yes`, `--force`, `--editor`, `--create` and unknown flags. Keep `--main` long-only. Help works outside Git.

### Output modes

**Normal navigation** is silent on success after any required interaction. No spinner, editor output or success banner. With `--verbose` show branch, absolute origin and destination, revision and status. Print `Directory changed.` only after a real move.

**Dry run** accepts the picker or one selector. Show the selected branch or detached identity, destination, status and any required approval. Never enter, ask for entry approval or update history. Combine with `--verbose` for absolute paths and details. A valid preview succeeds even when the real move would require integration or PR approval.

```console
❯ worktree cd --pr 456 --dry-run
┌  Change directory · shop
◇  Dry run · No changes will be made

Branch      pr/456
Directory   ~/projects/shop-worktrees/pr/456
Status      Clean
Review      #456
Source      Fork
Approval    Required
```

**Path output** requires one explicit, unambiguous selector. Print exactly one unquoted absolute path and a trailing newline to stdout. Return the actual destination, including a restored subdirectory for `-`. Never prompt, navigate or update history. Keep stdout empty on failure. Path output takes precedence over preview formatting, even with `--dry-run --verbose`.

```console
❯ worktree cd 123 --print-path
/Users/alex/projects/shop-worktrees/feature/ACME-123-add-search
```

In v1.1.0, a script can check lookup success before using the result.

```console
❯ destination=$(worktree cd 123 --print-path) && git -C "$destination" status
On branch feature/ACME-123-add-search
nothing to commit, working tree clean
```

Send warnings, errors and verbose diagnostics to stderr. Respect `NO_COLOR`, escape control characters in displayed values and avoid cursor controls outside interactive terminals. Without a terminal, require an explicit selector and fail if any decision remains.

### Exit codes

| Code  | Result                                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | Successful navigation, expected no-op, valid preview, path lookup, initialization output or help. A history warning after success preserves this status.   |
| `1`   | Declined confirmation, missing integration for navigation, missing or ambiguous target, unavailable history, blocked operation or failed directory change. |
| `2`   | Invalid arguments, unsupported explicit shell, missing selector in path or unattended mode, malformed PR URL or invalid required configuration.            |
| `130` | Interrupted with Escape or Ctrl+C.                                                                                                                         |

Navigation handles one destination. It has no batch or partial-success mode.

## Acceptance checks

Test in disposable repositories and isolated shells using explicit paths to the project launcher or compiled executable. Leave real shell startup files, aliases, `PATH` and installed scripts untouched.

| Area              | Verify                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Resolution        | Branches, refs, ticket boundaries, PR numbers and URLs, detached checkouts, multiple matches, external worktree directories and repository isolation. Distinguish `main` from `--main`.                |
| Current root      | From nested directories in both main and linked checkouts, `cd .` returns to the correct root. At the root it is a silent no-op. Both preserve `cd -`.                                                 |
| Shell integration | Exercise real Bash and Zsh sessions. Verify the invoking shell's directory, repeated initialization, executable delegation, missing integration guidance, global setup hints and installation caveats. |
| Picker            | Search, ordering, badges, narrow terminal, live preview, one result, no matches, disabled rows, cancellation and redirected output.                                                                    |
| History           | First jump, repeated toggling, independent tabs and clones, exact nested return, deleted subdirectory fallback, removed or replaced registrations and failed history writes.                           |
| Safety            | Literal special characters, invalid paths, symlink redirection, unsafe or empty shell responses, races, failed directory changes and PR approval through every selector.                               |
| Configuration     | Broken unrelated settings leave independent targets usable. Invalid required settings fail with actionable guidance.                                                                                   |
| Automation        | Check stdout, stderr, status codes, output flag combinations, no prompts in path mode and no directory or history changes during previews.                                                             |
| Regression        | Existing commands retain their behavior. Verify `open -` uses shared activity while `cd -` stays local to the shell. No editor launch, Git mutation or setup during navigation.                        |
| Distribution      | Verify source, standalone and Homebrew installs on macOS and Linux, ARM64 and x64. Cover installation, examples and troubleshooting in the user guides before release.                                 |

## Future scope

Plan shell completion separately for v1.2.0 using the same initialization line. Defer `worktree new --cd` and `worktree add --cd` to a later release. Those flags would control terminal navigation independently of editor launch. Fish support, new aliases, shell startup file editing and changes to existing commands' navigation defaults are outside this specification.
