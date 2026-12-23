# `worktree open` specification

[User guide](../commands/open.md) · Introduced in **v0.8.0** · [Roadmap](../roadmap.md) · [Configuration](../configuration.md#configuration-keys) · [Existing branches and PRs](add.md) · [New branches](new.md) · [Removal](remove.md)

Open one or more existing checkouts in an editor. Run from any checkout or subdirectory of the current repository. Ordinary opening works offline and leaves branches, revisions, indexes and working files untouched. Only an explicit choice to [create a missing worktree](#missing-targets) starts the separate `add` workflow.

[Usage](#1-usage-and-target-selection) · [Picker and history](#2-discovery-picker-and-activity-history) · [Editors](#3-editors-and-windows) · [Paths](#4-terminal-navigation-and-path-output) · [PRs and recovery](#5-pr-reviews-missing-targets-and-recovery) · [Options and output](#6-options-terminal-output-and-automation) · [Acceptance checks](#acceptance-checks) · [Future scope](#future-scope)

## 1. Usage and target selection

```text
worktree open [options] [targets...]
worktree open --main [options]
worktree open --pr <number> [options]
```

```sh
# Choose one worktree or select several
worktree open
worktree open -m

# Open by ticket, exact branch or full local ref
worktree open 1234
worktree open ACME-1234
worktree open feature/ACME-1234-add-search
worktree open refs/heads/ACME-1234

# Open the main, current or previously accessed checkout
worktree open --main
worktree open .
worktree open -

# Open a local review
worktree open -p 456
worktree open https://github.com/acme/shop/pull/456

# Open several worktrees in order
worktree open 1234 5678
worktree open main feature/ACME-1234-add-search
```

### Resolve targets

| Input                                   | Resolution                                                                                                                                     |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| No arguments                            | Show the searchable single picker, even when only one checkout is available.                                                                   |
| `-m`, `--multiple`                      | Show the searchable multiselect.                                                                                                               |
| `feature/ACME-1234-add-search`          | Match an exact, case-sensitive local branch checked out in this repository.                                                                    |
| `refs/heads/ACME-1234`                  | Require that exact local branch. Bypass identifier expansion.                                                                                  |
| `1234`                                  | Expand with `ticketPrefix`. If absent, ask for a complete ID or explain how to supply one unattended.                                          |
| `acme-1234`                             | Match the complete ticket ID case-insensitively, including a branch named just `ACME-1234`.                                                    |
| `no-ticket` or `no-jira`                | Match the configured `noTicketLabel`. If absent, offer the picker or require an exact name.                                                    |
| `--main`                                | Select the main checkout even when its branch is named `develop` or its HEAD is detached. A positional `main` selects the branch named `main`. |
| `.`                                     | Open the root of the invoking checkout, even when called from a subdirectory or the editor's terminal.                                         |
| `-`                                     | Resolve the [previous worktree](#previous-worktree) in this repository.                                                                        |
| `-p 456`, `--pr 456` or a GitHub PR URL | Resolve the [recorded review](#opening-a-pr-review) locally. A bare number remains a ticket.                                                   |
| Several arguments                       | Resolve each independently, deduplicate by registration and keep the first occurrence of each checkout.                                        |

Use the [shared identifier rules](remove.md#resolve-targets). For example, `ACME-1234` matches `fix/ACME-1234-login` and excludes `fix/ACME-12345-login`. Do not infer a ticketless branch from the absence of an identifier. Existing branches are independent of `branchTypes`.

For a unique, available target, proceed directly to the applicable editor and PR checks. Restrict ambiguous matches to a single selection for each argument. Never open every match implicitly. Without prompts, list the matching full refs and require an unambiguous target. Fuzzy matching applies only inside a picker.

```text
◇  2 worktrees match ACME-1234
│
◆  Which worktree would you like to open?
│  ● feature/ACME-1234-add-search
│  ○ fix/ACME-1234-search-pagination
└  ↑/↓ to navigate · Enter to open
```

## 2. Discovery, picker and activity history

Read the current repository's registrations with `git worktree list --porcelain -z`. Include the main checkout, the invoking worktree and linked worktrees created by any tool, including those outside `worktreeDirectory`. Resolve registered paths directly. Never discover worktrees by scanning directories, directory names or history files.

Reject bare repositories and locations outside a working tree. Never search another project or fall back to a globally recent checkout.

### Interactive picker

```text
┌  Open worktree · shop
│
◆  Which worktree would you like to open?
│  Search  _
│
│  ● feature/ACME-1234-add-search          12m ago
│  ○ pr/456                       Review   1h ago
│  ○ fix/ACME-5678-login          Changes  3h ago
│  ○ chore/update-dependencies             2d ago
│  ○ main                         Main
│  ○ feature/ACME-9012-filters    Current
│  – fix/old-login                Missing
└  ↑/↓ to navigate · Enter to open
```

Order the unfiltered list as follows.

1. Available linked worktrees, excluding the current checkout, by most recent activity first. Use the latest of the recorded creation time, last successful editor launch and HEAD commit's committer timestamp. Break ties alphabetically by branch name or displayed directory.
2. The main checkout, if different from the current checkout.
3. The current checkout, once, even when it is also the main checkout.
4. Missing, inaccessible or invalid registrations, disabled with a reason.

Use muted, right-aligned relative times. Hide times first on narrow screens. Leave unknown times blank and sort them after known timestamps within the same group. Identify detached checkouts by directory and short commit ID. Show **Changes** for staged, unstaged or untracked work, **Review** for registered PRs, **Conflict**, **Rebase**, **Locked**, **Main**, **Current** and **Missing** where applicable. Keep important warnings visible when several states apply.

- Search branch names, ticket IDs, PR numbers and directory paths with case-insensitive fuzzy matching. Rank exact matches first, then relevance, then recent activity. Keep unavailable entries disabled. Clearing the search restores the original order.
- Use ↑ and ↓ to move and Enter to open a single selection. Collapse the picker after selection. An ordinary checkout needs no second confirmation.
- Show a clear empty result when the filter has no matches. If all registrations are unavailable, explain why and give [recovery guidance](#worktree-states). Escape from the picker or Ctrl+C interrupts the operation.
- In multiple selection, show the count and names of worktrees hidden by search. Ask before including hidden selections. Default to **Review selection**, which clears the filter and keeps the selection. Escape from that confirmation also returns to the picker.

```text
┌  Open worktrees · shop
│
◆  Which worktrees would you like to open?
│  Search  _
│
│  ◼ feature/ACME-1234-add-search          12m ago
│  ◼ pr/456                       Review   1h ago
│  ◻ fix/ACME-5678-login          Changes  3h ago
│  ◻ main                         Main
│
│  2 selected
└  ↑/↓ to navigate · Space to select · Enter to open
```

Start the multiselect with nothing checked. Preserve selections, their order and the total count across filters. Require at least one selection. Removing and reselecting an item moves it to the end. Never interpret an empty selection as a request to open everything.

### Local activity history

Store a small history file per repository under `~/.local/state/worktree/`. Keep history outside the working tree, project settings and shared Git configuration. Use the same repository identity across linked checkouts. Distinguish separate clones, including a fresh clone at a previously used path.

| Event                                                                    | History change                                                                                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `new` or `add` creates a verified worktree                               | Record creation once, even if later setup is incomplete.                                                     |
| `open`, `new` or `add` successfully launches an editor                   | Record access for that registration. For a batch, preserve successful launch order even when timestamps tie. |
| `remove` successfully removes a checkout                                 | Discard its history entry, including with `--keep-branch`. Preserve entries for surviving checkouts.         |
| Dry run, path lookup, picker browsing, cancelled action or failed launch | No access record. Preserve earlier successful events.                                                        |

Store only the registration identity and the times and ordering needed for this feature. Match entries against live registrations before use. A replacement checkout at a reused path must not inherit stale history. Write updates atomically and preserve independent updates from concurrent invocations. History grants no permission to open a directory or bypass a PR warning.

With no recorded activity, use local commit times for sorting. An unreadable, corrupt or unwritable history file produces a non-blocking warning. Do not fail a successful launch or removal. Avoid creating a history file just to read it. Never scan file modification times for activity.

### Previous worktree

`worktree open -` looks up the most recent recorded access or creation other than the invoking checkout. Walk backwards over missing, inaccessible, invalid, replaced, foreign or unregistered entries. A recent commit can affect picker order but cannot establish a previous visit. Keep normal PR approval rules for the resolved target.

For example, from the checkout for ticket 5678, if the last two launches were 1234 followed by 5678, `worktree open -` opens 1234. Launching the editor leaves the terminal in 5678.

```text
▲  No previous worktree found for this project.
│
◆  Would you like to select a worktree?
│  ● Select a worktree
│  ○ Cancel
└
```

With no usable previous entry, offer the single picker interactively. Without prompts, report the missing history and stop. Never guess from the base branch or silently open the main checkout.

## 3. Editors and windows

Resolve one editor for the entire invocation. Use the invoking checkout's configuration, including its personal fallback where applicable. A selected worktree cannot override the editor or window preference. Explicit opening works even when `openInEditor` is `false`.

```sh
worktree open 1234 -e zed
worktree open 1234 --editor code --new-window
worktree open . --reuse-window
worktree open --main --new-window
worktree open -m -e cursor
```

### Editor selection

Follow the [existing editor detection order](new.md#choose-and-launch-the-editor). Support `auto`, `zed`, `code` (VS Code), `cursor`, `webstorm` and `windsurf`.

1. Apply `--editor`, the invoking project's `editor`, the global preference or `auto`, in that order.
2. With `auto`, prefer the editor hosting the terminal, then the configured `fallbackEditor`, then usable `VISUAL` and `EDITOR` commands.
3. If an explicitly named editor is unavailable, stop before any launch or creation and list available editors. For an unavailable saved preference, warn and fall back to automatic detection.
4. If detection still fails and supported alternatives are installed, offer a one-time choice in a terminal. List only installed editors. Use the selection for the entire batch and leave saved preferences unchanged.

```text
▲  Cursor is unavailable.
│
◆  Which editor would you like to use?
│  ● Zed
│  ○ VS Code
│  ○ Show directory
│  ○ Cancel
└
```

**Show directory** displays the resolved path and a copyable, shell-quoted `cd` command for each selected worktree. Finish without launching or recording access. If no launcher is available and the requested open cannot be completed, give the same navigation guidance and report failure.

### Window behavior

| Situation                                     | Action                                                                                                                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One target, `editorWindow: "default"`         | Let the editor choose the window.                                                                                                                                                         |
| One target, `"existing"` or `--reuse-window`  | Request reuse of an existing window.                                                                                                                                                      |
| One target, `"new"` or `--new-window`         | Request a new window.                                                                                                                                                                     |
| Several distinct targets                      | Request a new window per directory, overriding the saved preference. Reject explicit `--reuse-window`.                                                                                    |
| Unsupported window action for a single target | Warn and use the editor's default behavior.                                                                                                                                               |
| Separate windows unavailable for a batch      | Explain that later launches could replace earlier ones. Offer **Use editor's default** or **Cancel** before launching anything. Without prompts, stop and suggest individual invocations. |

Explicit window flags override the saved preference. Determine the window policy after deduplication. Reevaluate it if the selection changes. Pass each absolute directory as a separate launcher argument, preserving spaces and quotes. Launch sequentially in selection order.

Let the editor handle existing windows and focus. Never close windows, inspect editor sessions, override workspace trust or promise that a new process or window was created. Count a successful launcher result as an open. Record each success independently.

## 4. Terminal navigation and path output

Opening a directory leaves the parent shell's working directory unchanged. Use `--print-path` to resolve a single existing checkout for scripts.

```sh
worktree open 1234 --print-path
worktree open --main --print-path
worktree open - --print-path
worktree open -p 456 --print-path
```

```text
/Users/alex/projects/shop-worktrees/feature/ACME-1234-add-search
```

- Require exactly one explicit, unambiguous target. Resolve it with the same registration and directory checks as a normal open. Return the checkout root even from a nested directory.
- Write one absolute path followed by a newline to stdout. Never abbreviate, quote or decorate that value. Reject paths that cannot be represented safely as one line.
- Keep stdout empty on failure. Send errors, warnings and verbose diagnostics to stderr. Skip prompts, editor detection, editor launch, PR launch approval, history writes and creation offers.
- Allow `--dry-run --print-path` with the same output. A missing worktree cannot produce a path. Unlike a creation preview, this lookup never synthesizes a destination.

```sh
# Change directory only after a successful lookup
worktree_path=$(worktree open 1234 --print-path) && cd "$worktree_path"

# Inspect another worktree without leaving the current one
worktree_path=$(worktree open 1234 --print-path) && git -C "$worktree_path" status

# Open the directory in Finder on macOS
worktree_path=$(worktree open 1234 --print-path) && open "$worktree_path"
```

Keep resolution independent of launching so a future shell function can reuse it. [`worktree cd` and shell integration](#future-scope) are deferred until after v1. No shell configuration, alias or PATH changes are part of v0.8.0.

## 5. PR reviews, missing targets and recovery

### Opening a PR review

```sh
worktree open --pr 456
worktree open -p 456
worktree open pr/456
worktree open https://github.com/acme/shop/pull/456/files
```

For a review on `pr/456`, all four forms select the same local checkout. Use the current local revision. To refresh it, run `worktree add --pr 456` from another checkout. Opening never fetches, contacts GitHub, checks the PR's current state, advances the recorded head or installs dependencies.

Git moves local review metadata when you rename a branch. Use the new branch name, PR number or URL to open that checkout. Forks and unverified revisions still require confirmation. If the new name identifies a different PR, stop and report the conflict.

Reuse [GitHub URL normalization](add.md#github-pull-requests) and [review identity](add.md#review-identity). Require a positive decimal PR number. Match the repository and number locally. Reject unrelated URLs before any creation offer. For a PR selector, never silently use an unrelated branch named `pr/456`. An exact branch selector can still open an ordinary branch with that name.

### Source verification and approval

Extend the repository-local review metadata written by `add` to record whether the source was verified as belonging to the base repository, tied to the exact reviewed head. Distinguish a known fork from an unknown source when the evidence is available. Keep this information out of project preferences and activity history.

Record verification only when the Git and GitHub identities and revisions agree. On a new revision, replace or invalidate old verification before it could apply to the new head. Preserve metadata when keeping the branch and clean it up with the branch on removal. An interrupted write must never make an unverified revision appear verified.

| Local evidence                                                                  | Opening policy                                                                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Verified same-repository source, matching repository, registration and revision | Open normally.                                                                                    |
| Known external source                                                           | Explain the external origin and request explicit confirmation.                                    |
| Unknown source, missing verification from v0.7.0 or a changed revision          | Explain that the source of the current revision cannot be verified locally. Require confirmation. |
| Conflicting PR identity or mismatched registration                              | Stop that PR request. Explain what needs inspection.                                              |

```text
▲  This pull request comes from an external repository.
│  Opening it may allow editor extensions to run its code.
│
◆  Open PR #456 in Zed?
│  ● Cancel
│  ○ Open in Zed
└
```

Apply the same checks after every selection route, including an exact ref, the picker, `.`, `-` and a batch. Keep the warning when a review is identifiable but its verification is missing. Bind approval to the selected checkout, revision and editor for this invocation only. A changed target invalidates the decision. Never persist approval or change editor workspace trust. A dry run reports the pending decision. A path lookup launches nothing and needs no launch approval.

### Missing targets

Distinguish a missing checkout from a broken registration. Offer creation only for a single, interactive request with no existing registration for the requested checkout. Use local branches and cached remote-tracking refs to discover candidates. Resolve ambiguity before proposing creation.

```text
┌  Open worktree · shop
│
◇  No worktree exists for ACME-1234.
│
│  Branch  feature/ACME-1234-add-search
│  Source  origin
│
◆  Would you like to create a worktree for this branch?
│  ● Create and open
│  ○ Cancel
└
```

For a valid PR selector with no matching local review, show the matched base repository. Avoid claiming that GitHub has confirmed the PR exists.

```text
┌  Open worktree · shop
│
◇  No local review exists for PR #456.
│
│  Repository  acme/shop
│
◆  Would you like to create a review worktree?
│  ● Create and open
│  ○ Cancel
└
```

Only **Create and open** transfers control to [`worktree add`](add.md). Pass the resolved branch or PR identity, remote and requested editor and window choices. Avoid repeating target selection. Keep the normal fetch policy, tracking checks, revision checks, setup decisions and PR protections. Obtain any required external-source acknowledgement before launching. Creating a review grants no blanket approval for setup commands. Coordinate the two commands so the editor opens once and history records one creation and one successful launch.

Keep the exact ref confirmed in the prompt. For example, confirming `feature/search` from `origin` creates a local `feature/search` tracking `origin/feature/search`, even if `my-local` also tracks that remote branch. Leave `my-local` and its commits untouched. Stop if the confirmed ref disappears or the intended local branch name becomes occupied.

Never delegate during a preview, path lookup, batch or unattended invocation. A declined offer leaves Git unchanged. If creation succeeds but setup or opening fails, preserve the resulting worktree and show its location and recovery guidance.

When no matching local or cached branch exists, offer another selection. Never start [`worktree new`](new.md) automatically.

```text
▲  No worktree or branch found for ACME-9999.
│
│  Create a new branch with worktree new.
│  Check remote branches with worktree add ACME-9999.
│
◆  How would you like to continue?
│  ● Select another worktree
│  ○ Cancel
└
```

### Worktree states

| State                                        | Behavior                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| Clean, staged, unstaged or untracked changes | Open normally. Preserve all files and staging.                                 |
| Conflicts, merge or rebase in progress       | Indicate the state and allow opening for manual recovery.                      |
| Locked                                       | Show the lock status and allow opening. Leave the lock intact.                 |
| Detached HEAD                                | Allow opening by registration. Display the directory and abbreviated revision. |
| Main or current checkout                     | Allow opening, including when both identify the same checkout.                 |
| Missing directory or stale registration      | Disable the entry. Show the expected directory and inspection commands.        |
| Inaccessible directory                       | Explain the permission issue. Leave permissions unchanged.                     |
| Replaced directory or invalid registration   | Refuse to open it. Direct the user to inspect Git's registrations.             |

Check the canonical directory, checkout root, shared Git directory and registration identity before opening. Recheck the target immediately before each launch, including its revision and any required approval. Never launch into a substituted directory, unlock, prune, repair or recreate a stale registration automatically.

```text
▲  The worktree directory no longer exists.
│
│  Branch     feature/ACME-1234-add-search
│  Directory  ../shop-worktrees/feature/ACME-1234-add-search
│
◇  Inspect stale registrations
│  git worktree list
│  git worktree prune --dry-run
└
```

### Multiple targets and partial failures

Resolve and validate every target, deduplicate it, settle window behavior and collect all required approvals before the first launch. With unavailable targets in an interactive batch, show both groups and the reason for each failure.

```text
┌  Open worktrees · shop
│
◇  Ready to open
│  ✓ feature/ACME-1234-add-search
│  ✓ fix/ACME-5678-login
│
▲  Unavailable
│  ACME-9012    No matching worktree
│
◆  How would you like to continue?
│  ● Open 2 available worktrees
│  ○ Edit selection
│  ○ Cancel
└
```

Offer the available subset only when at least one target is eligible. **Edit selection** restores eligible selections in the multiselect. Revalidate the revised set. Cancelling before launch opens nothing. Without prompts, any unresolved target or outstanding approval stops the whole batch before launch.

After launching begins, continue with independent targets if one launch fails or a target changes. Report each affected checkout and give a quoted navigation command when its directory is safe. Ctrl+C stops further launches. Leave previously opened windows alone.

## 6. Options, terminal output and automation

### Help and validation

Show grouped options and examples with `worktree open --help`, even outside a Git repository.

```text
Usage: worktree open [options] [targets...]

Open existing worktrees in your editor.
Omit the target to choose a worktree. Use . for the current checkout or - for the previous one.

Selection
  -m, --multiple         Select several worktrees interactively
  -p, --pr <number>      Open a local GitHub pull request review
      --main             Open the main checkout

Editor
  -e, --editor <editor>  Choose an editor for this invocation
      --new-window       Request a new editor window
      --reuse-window     Request an existing editor window

Output
  -n, --dry-run          Preview what would open
  -v, --verbose          Show paths, revisions and editor details
      --print-path       Print one absolute directory path and exit
  -h, --help             Show help

Examples
  worktree open 1234 -e code --new-window
  worktree open 1234 5678
  worktree open -p 456
  worktree open - --print-path
```

Allow options before or after targets and grouped short switches such as `-nv` and `-mnv`. Preserve a lone `-` as a target. Report conflicting inputs together and suggest `worktree open --help`.

- Choose only one of `--main`, `--pr` and `--multiple`. Each excludes positional targets. Use positional PR URLs to include reviews in a batch.
- Reject `--new-window` with `--reuse-window`. Reject `--reuse-window` for several distinct checkouts after resolving duplicates.
- Require one explicit selector for `--print-path`. Reject multiple arguments even if they identify the same checkout. Reject `--multiple`, `--editor` and window flags in path mode. Allow `--verbose` and `--dry-run`.

There is no command alias, extra setup question or new configuration key. Read `ticketPrefix`, `noTicketLabel`, `editor`, `fallbackEditor` and `editorWindow` from the invoking configuration. Opening existing checkouts ignores `openInEditor`, `worktreeDirectory`, `branchTypes`, `baseBranch`, `fetchBeforeCreate`, `postCreateCommands` and `postSyncCommands`.

Omit `--open`, `--no-open`, `--interactive`, `--choose-editor`, `--all`, `--yes`, `--force`, `--fetch`, `--update`, `--no-setup` and `--cd`. No flag bypasses approval.

### Opening and reporting results

Keep a direct success to one line, without a header, spinner or timing. Use the PR number for a recognized review.

```text
✓  Opened feature/ACME-1234-add-search in Zed
```

```text
✓  Opened PR #456 in Zed
```

After interactive selection, collapse the picker and show the result in the same session. For a batch, list results in selection order and finish with the count. Include a reason and a safe next step for each failure.

```text
┌  Open worktrees · shop
│
│  ✓ feature/ACME-1234-add-search
│  ✓ PR #456
│  ✗ fix/ACME-5678-login · Zed exited with code 1
│    cd '../shop-worktrees/fix/ACME-5678-login'
└  Opened 2 of 3 worktrees in Zed
```

With `--verbose`, include absolute directories, local revisions and status, the editor and how it was selected, the requested and effective window actions and elapsed time. Include the PR URL and local verification status for reviews. Never print credentials.

For ordinary output, display complete paths relative to the invocation directory with at most one `../`, then use `~/` inside the home directory or absolute paths elsewhere. Wrap long values and escape control characters. Quote paths for the shell in recovery commands. Respect `NO_COLOR` and keep status and selection legible without color.

Keep exact lookups fast. Inspect the selected checkout without collecting full status for every registration. For a large picker, load details progressively without moving the highlighted row or losing selections. Reuse editor discovery and window capability results within one invocation.

### Dry runs and automation

```sh
worktree open . --new-window --dry-run
worktree open -mnv
worktree open -nv 1234 https://github.com/acme/shop/pull/456
```

Preview the resolved targets, directories, editor, window actions and any pending approvals. Show the total for a batch. A preview may use a picker in a terminal. Label its final action **Enter to preview**. Report known blockers and leave approval decisions for the actual open.

When window controls are unavailable, show the editor's default for one checkout. For a batch, explain that using the default requires confirmation. When checking window support requires running the editor CLI, mark support as unverified and defer the check until launch.

```text
◇  Dry run · 2 worktrees
│  Editor     Zed
│  Window     Request separate windows · support unverified until launch
│
│  feature/ACME-1234-add-search
│  ../shop-worktrees/feature/ACME-1234-add-search
│
│  PR #456 · External source, confirmation required
│  ../shop-worktrees/pr/456
└  No worktrees opened
```

Use only local information. Prevent network access, including lazy Git object downloads. Never launch an editor, change Git state, create files, record history, save approvals or run setup during a preview. [Path mode](#4-terminal-navigation-and-path-output) takes precedence over preview formatting.

Without an interactive terminal, use plain text without prompts, animations or cursor controls. Require explicit, unambiguous targets. Check the entire request before opening anything. A real launch requiring a decision must stop with actionable guidance. A valid preview can report pending approvals unattended. Send diagnostics to stderr and keep child output out of path results.

### Exit codes

| Code  | Result                                                                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | All selected checkouts opened, valid preview, successful path lookup, explicit **Show directory** choice or help.                        |
| `1`   | Cancelled, unavailable or ambiguous target, required decision unavailable, blocked operation or no requested launch succeeded.           |
| `2`   | Invalid arguments, malformed PR URL or invalid configuration.                                                                            |
| `3`   | Partial result. Some targets opened and others failed or were skipped, or delegated creation succeeded with incomplete setup or opening. |
| `130` | Interrupted with Escape or Ctrl+C. Report completed actions and stop.                                                                    |

An editor failure fails a single `open` because launching is its primary action. After **Open available worktrees**, count skipped targets against the original request. After **Edit selection**, use the revised selection as the request. History warnings alone preserve success.

## Acceptance checks

Run the same cases against the project launcher and compiled CLI using disposable repositories, an isolated home and state directory, a pseudoterminal and stand-in editor commands. Capture launcher arguments, invocation order, stdout, stderr and exit status. Block unexpected network access and detect any unexpected setup execution.

| Area       | Verify                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection  | Exact refs, whole IDs, missing prefixes, custom labels, PR URLs, ambiguous matches, positional `main` versus `--main`, nested `.`, previous checkout and ordered deduplication.                                                 |
| Picker     | One or many choices, activity ties, main and current ordering, disabled rows, fuzzy search, cleared filters, retained checks, keyboard controls, narrow terminals and delayed status results.                                   |
| History    | Creation, successful launches, failed launches, removal with and without branch deletion, stale entries, path reuse, separate clones, concurrent writes and missing or corrupt history. A commit alone never qualifies for `-`. |
| Editors    | Explicit, configured and detected editors, unavailable commands, one-time alternatives, disabled automatic opening, both window overrides, unsupported windows, batch defaults and paths with quotes or spaces.                 |
| Reviews    | Local-only resolution, same-repository head, known fork, legacy metadata, wrong repository, ordinary `pr/456` branch, changed head before launch and approval through every selection route.                                    |
| Recovery   | Dirty, conflicted, rebasing, locked, detached, external, stale, inaccessible and substituted directories. Preserve files, index, locks and registrations.                                                                       |
| Creation   | Explicit handoff for a cached branch or PR, preserved setup safeguards, one launch, cancellation, failed setup and no handoff for previews, path lookups, batches or unattended requests.                                       |
| Automation | Help outside Git, grouped and conflicting flags, plain output, empty stdout on failed lookup, no side effects in previews, batch approval before launch, partial failures, interruptions and all exit codes.                    |

## Future scope

Plan `worktree cd` and optional `worktree shell-init` integration for Zsh and Bash after v1. Reuse single-target resolution and the picker. A shell function can change the parent shell's directory after successful resolution, keep prompts separate from the path and record successful navigation. If integration is missing, show initialization guidance and a copyable `cd` command. Leave shell startup files, aliases and PATH under the user's control.

Defer shell autocompletion and Fish support. Keep PR refresh in the [`sync` roadmap](add.md#future-scope) and setup replay in `worktree run`.
