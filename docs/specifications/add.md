# `worktree add` specification

[User guide](../commands/add.md) · Introduced in **v0.7.0** · [Roadmap](../roadmap.md) · [Configuration](../configuration.md#configuration-keys) · [New branches](new.md) · [Removal](remove.md)

Check out an existing branch in a separate directory or review a GitHub pull request sent by a colleague. Keep the invoking checkout on its current branch with its index and working files intact. Setup is optional.

[Usage](#1-usage-and-selection) · [Git](#2-fetching-and-branch-resolution) · [Directories and PRs](#3-directories-and-review-worktrees) · [Setup](#4-setup-and-command-approval) · [Editors](#5-opening-the-worktree) · [Options and output](#6-options-and-terminal-experience) · [PR removal](#removing-a-pr-review) · [Changes to new](#changes-to-worktree-new) · [Acceptance checks](#acceptance-checks)

## 1. Usage and selection

```text
worktree add [target] [options]
worktree add --pr <number> [options]
```

```sh
# Choose an existing branch
worktree add
worktree add feature/ACME-123-add-search
worktree add origin/feature/ACME-123-add-search
worktree add --remote upstream feature/ACME-123-add-search

# A full ID works anywhere. A number uses the configured prefix.
worktree add ACME-123
worktree add 123

# Review a pull request by URL, then revisit it by number
worktree add https://github.com/acme/shop/pull/456
worktree add -p 456

# From a different checkout, remove the local review
worktree remove --pr 456
```

Run from the main checkout, a linked worktree or a subdirectory of either. Reject bare repositories and locations outside a working tree. Each invocation handles one target in this repository. Use [`worktree new`](new.md) to start a new branch. Existing names bypass branch generation, `branchTypes`, slug limits and duplicate-ticket checks.

### Branch picker

With no target, show a searchable single selection. With `--remote`, limit the results to that remote and corresponding tracking branches. Show available branches first, sorted by most recent commit, then by name to break ties. Show occupied branches at the bottom with their locations and disable selection. Exclude symbolic refs such as `origin/HEAD`.

```text
┌  Add worktree · shop
│
◆  Which branch would you like to check out?
│  Search  _
│  ● feature/ACME-123-add-search     Local · tracks origin
│  ○ fix/ACME-234-login              Remote · origin
│  ○ experiment                      Local
│  – main                            Current checkout
│  – chore/update-dependencies       ../shop-worktrees/chore/update-dependencies
└  ↑/↓ to navigate · Enter to select
```

Escape from checkout review returns to the branch picker when one was used. Rebuild the plan for the new selection without fetching again. Use fuzzy matching only while searching the picker. Combine a local branch and its actual upstream into one entry. Keep distinct remote sources visible. If all matches are occupied, print their locations and explain how to open one by name. Escape or Ctrl+C interrupts selection.

### Explicit targets

| Input                                | Resolution                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `feature/ACME-123-add-search`        | Prefer an exact, case-sensitive local branch. Otherwise look for that branch on the eligible remotes.         |
| `origin/feature/ACME-123-add-search` | Select the branch on the named remote. If the spelling also identifies a distinct local branch, disambiguate. |
| `refs/heads/ACME-123`                | Require that exact local branch. Bypass ticket expansion.                                                     |
| `refs/remotes/origin/feature/search` | Require that exact remote-tracking branch.                                                                    |
| `123`                                | Expand with `ticketPrefix`. If missing, ask for a complete ID or explain how to supply one unattended.        |
| `acme-123`                           | Match the complete identifier case-insensitively, including a branch named just `ACME-123`.                   |
| `no-ticket` or `no-jira`             | Match the configured `noTicketLabel`. If absent, offer the picker or require an exact name.                   |
| `--pr 456` or a GitHub PR URL        | Resolve the PR in a matching repository and use an isolated review branch.                                    |

Follow [ticket matching](remove.md#resolve-targets) for identifier boundaries. `ACME-123` matches `fix/ACME-123-login` and excludes `fix/ACME-1234-login`. A bare number always selects a ticket. Never infer a PR from a number or a ticketless branch from a missing identifier.

- For multiple matches, restrict the single selection to those matches. For duplicate remote names, highlight `origin` if present and require an explicit choice. Without prompts, list the full alternatives and stop.
- If nothing matches, identify the requested target and suggest `worktree new <type> …` when appropriate. Never guess a type, create a branch from the current HEAD or interpret arbitrary Git revision expressions.
- A unique occupied branch follows [the existing worktree rules](#existing-worktrees). Use full refs to disambiguate names that resemble other targets.

### GitHub pull requests

Accept HTTPS links to `/<owner>/<repo>/pull/<number>` on GitHub.com and GitHub Enterprise, including the `/files`, `/commits` and `/checks` views. Ignore a trailing slash, query string and fragment. Normalize the link to the PR overview for display and storage. Require a positive decimal PR number. Reject unrelated pages, malformed links and embedded credentials.

Match the host, owner and repository against configured fetch remotes, supporting HTTPS, SSH and scp-style Git URLs with an optional `.git` suffix. Use the first fetch URL returned by `git remote get-url`, including Git's `insteadOf` rewrites. Additional URLs and push URLs cannot establish a match. Check the same identity on retries, before checkout and during review cleanup. A link identifies the **base repository** even for a fork PR. Resolve `-p` from the eligible GitHub remotes. When the repository or remote is ambiguous, ask or require `--remote`. An explicit remote must agree with the URL. Stop on a mismatch before contacting any host. Never clone a repository, add a remote or fetch a user-supplied URL.

When fetching is enabled and an authenticated GitHub CLI is available, use `gh pr view` for the title, author, state, draft status, base and head branches, source repository and head commit. Use the matched host and repository. Without metadata, continue through Git and mark the source unverified. Do not require GitHub CLI installation or login.

## 2. Fetching and branch resolution

### Fetch policy

Use `fetchBeforeCreate` (default `true`) with per-invocation `--fetch` and `--no-fetch` overrides. Resolve the target from refreshed data when fetching. A fetch can change cached refs even if the user later cancels. Never prune, push or change remote configuration.

| Request                                     | What to refresh                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Picker, ticket or unqualified remote search | Eligible remotes once each. Respect `--remote`.                                                                                |
| Exact local branch                          | No remote required for local-only work. Refresh its upstream when comparing versions.                                          |
| Named remote branch                         | Only the selected remote.                                                                                                      |
| PR number or URL                            | Only the selected repository's `refs/pull/<number>/head`. Use the contributor's head commit, never the synthetic merge commit. |
| Existing ordinary checkout                  | Use its registration directly when the target is already clear.                                                                |
| `--no-fetch` or disabled fetching           | Use only local refs and objects. Label cached information and explain that it may be stale.                                    |
| `--dry-run`                                 | Local preview only. Show what a real run would fetch.                                                                          |

On fetch failure, offer **Cancel** by default, **Use cached branches** when the requested data is available, and **Retry**. Identify the failed remote and any stale results. Without prompts, stop and suggest `--no-fetch` only when usable cached data exists. A cached PR needs a known head for that repository and number and the corresponding local commit. Never substitute an arbitrary branch named `pr/456` or an unrelated `FETCH_HEAD`.

### Local and remote branches

Preserve existing local branch names, commits and tracking configuration. If only a remote branch exists, create a local branch with the same name after stripping the remote prefix and set its upstream to that exact remote branch. A remote request may reuse a local branch already tracking that source. If the intended name is occupied by a branch tracking another source or lacking an upstream, explain the conflict. Offer the local branch explicitly or cancel. Never silently change what the branch tracks.

Before creating a tracking branch, verify that the remote's configured fetch rules map the selected branch to its expected remote-tracking ref. A one-time fetch may have cached a branch that a single-branch clone cannot track. Reject missing, excluded or conflicting mappings during planning and recheck before creation. Leave the local branch list, worktree registrations and remote configuration unchanged on rejection.

Compare the local tip and the selected upstream using commit ancestry before checking out an available branch.

| Local state              | Decision                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| Local only or up to date | Check out the existing local tip.                                                                         |
| Behind                   | Ask before a fast-forward. `--update` permits it and `--no-update` keeps the local version.               |
| Ahead                    | Keep local commits and report the unpublished work.                                                       |
| Diverged                 | Explain both sides. Offer the local version, an isolated review when a PR is identified, or cancellation. |
| Upstream gone            | Explain the missing upstream and offer the local version. Keep its tracking settings.                     |
| Unknown ancestry         | Explain why comparison failed. Require an explicit decision to use the local version.                     |

```text
◇  feature/ACME-123-add-search is 3 commits behind origin.
│
◆  Which version would you like to check out?
│  ● Update to the latest remote commit
│  ○ Keep the local version
│  ○ Cancel
└
```

Without prompts, require an explicit choice whenever a decision remains. `--no-fetch --update` permits a fast-forward to the cached commit. `--update` never authorizes a merge, rebase, reset or branch replacement. If the requested update cannot fast-forward, explain why and leave the branch unchanged. Never move an ordinary branch checked out in another worktree.

### Pin the PR revision

Show the PR number and available context. Mark drafts and allow review. For a known closed or merged PR, warn and ask before proceeding if the head is still available. Stop if Git cannot resolve the requested head. Missing metadata alone uses the [unverified source rules](#forks-and-unverified-sources).

Pin the full Git object ID for checkout. When GitHub supplies a head ID, compare it with the Git result. If the PR moved, refresh the plan and repeat any affected approvals or stop. Never run approved commands against a different revision. Use an isolated `pr/<number>` branch without an upstream for **every** PR, including same-repository PRs. The contributor's development branch can remain checked out elsewhere.

## 3. Directories and review worktrees

### Destination and safety

Resolve `worktreeDirectory` from the main checkout, even when invoked inside a linked checkout. Expand a leading `~/` against the user's home directory and reject symlinked parents and paths inside `.git`. Replace `{repo}` with the main directory name and append the exact local branch name, preserving case and slash-separated components.

| Target in `shop`                        | Default destination from the main checkout      |
| --------------------------------------- | ----------------------------------------------- |
| `feature/ACME-123-add-search`           | `../shop-worktrees/feature/ACME-123-add-search` |
| `origin/fix/login`                      | `../shop-worktrees/fix/login`                   |
| `https://github.com/acme/shop/pull/456` | `../shop-worktrees/pr/456`                      |

1. Read all Git registrations in this repository, including locations outside the configured directory. Resolve an existing checkout before testing a new destination. A directory name alone proves no association.
2. Apply the [creation safety checks](new.md#3-conflicts). Block occupied paths, including empty directories, symlinks, invalid parents, unsafe paths into Git metadata, conflicting refs and locked or stale registrations. For stale entries suggest `git worktree list` and `git worktree prune --dry-run`. Never force, prune, unlock, reuse a stray directory or append a numeric suffix.
3. Before mutation, recheck the selected branch, expected tip, upstream, registration, destination and approved revision. Abort or repeat review if any relevant state changed. Protect against a concurrent branch move or new checkout. Verify the resulting registration, branch, tip and tracking settings before setup.
4. If creation fails, remove only empty directories created by this invocation. Report any remaining branch or partial checkout. Never delete existing files, reset a branch or silently roll back a successful Git operation. Preserve an established checkout through subsequent failures.

### Review identity

Record the matched repository, PR number, remote and last successfully checked-out PR head in repository-local Git configuration under the review branch. For example, a review of PR #456 might have these settings.

```ini
[branch "pr/456"]
    worktreePrNumber = 456
    worktreePrRemote = origin
    worktreePrUrl = https://github.com/acme/shop/pull/456
    worktreePrHead = 0123456789abcdef0123456789abcdef01234567
```

Store the full object ID in the repository's object format. These are local review records, separate from user preferences and Git upstream settings. Never put them in the tracked project configuration. Record the PR number before creating a new review branch. Incomplete records block opening, synchronization and removal until the identity is resolved. Write the head after verified checkout or update, before optional setup. If a hook fails after Git attaches the expected branch and commit, preserve the identity as unverified. The next editor launch requires confirmation and normal sync still excludes the review. If recording fails, preserve the checkout, report incomplete setup and identify the metadata that needs attention.

Starting in v1.1.0, `worktreePrCheckout` stores the checkout's registration ID alongside the review. This lets `cd` and `open` check review provenance while HEAD is detached. Refresh the ID when recreating a checkout for a retained review branch. A matching commit alone cannot grant automatic entry or editor access.

The `add`, `cd`, `open` and `remove` commands accept a single `--pr` option, including its `-p` spelling. Reject repeated selectors with exit code `2` before fetching or changing a checkout. Resolve PR numbers and URLs through the saved branch settings, which Git moves on rename. Reuse the registered path and current branch name for updates. Reject conflicting records and verify the saved remote against its current fetch URL.

An existing `pr/456` must have matching, consistent metadata before the CLI can treat it as that PR. Block ambiguous ownership, a different repository with the same PR number, a changed remote pointing elsewhere or an unrelated branch occupying the name. Never infer ownership from a path or branch prefix. Preserve review protections when accessing a recorded review by branch name.

### Existing worktrees

An ordinary branch already checked out elsewhere goes directly to [opening the existing checkout](#5-opening-the-worktree). Never create a duplicate, update it or rerun setup. If the branch is in the invoking checkout, report the current location and finish successfully without reopening it.

For a matching PR, compare the registered checkout, recorded head and requested revision. Repeating `worktree add -p 456` from another checkout can refresh that review. If invoked inside the review itself, report its location and explain where to run the update. Never update or reopen the invoking checkout.

| State                                                                  | Action                                                                                                                                                   |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current PR head                                                        | Offer to open the existing review. Skip all setup.                                                                                                       |
| Clean, still at the recorded head, newer PR head is a descendant       | Offer a fast-forward in the review worktree. Confirm the revision before updating.                                                                       |
| Local changes, local commits, conflicts, operation in progress or lock | Preserve the checkout and report the blocker. Never stash, discard or move local work.                                                                   |
| Rewritten or diverged PR history                                       | Explain the mismatch and retain the existing review. Never reset to the new head.                                                                        |
| Review branch preserved with `remove --keep-branch`                    | Verify its identity and local tip before attaching it again. Apply the same update safeguards. A newly created directory is eligible for creation setup. |

```text
◇  Review worktree · PR #456
│  Directory  ../shop-worktrees/pr/456
│  Revision   a61f337 → b45e202 · 2 new commits
│
◆  How would you like to continue?
│  ● Update and open in Zed
│  ○ Open without updating
│  ○ Exit
└
```

This example assumes a verified same-repository PR and an enabled editor. Use **Update** and **Exit** when opening is disabled. Respect `--update` and `--no-update` independently of opening. Require explicit permission before moving the review. Recheck cleanliness, lock, identity and both commits immediately before updating. Never advance the recorded head when the user keeps the old revision.

## 4. Setup and command approval

### Where settings come from

No additional configuration keys or setup questions are required. Apply CLI overrides, invoking project settings, global preferences and built-in defaults in that order. Use the invoking project for selection, directory, fetch and editor preferences. A PR cannot choose its own destination or editor.

For a new directory, inspect the tracked `.worktree.json` at the exact selected commit before checkout. Use that file's ordered `postCreateCommands`, defaulting to `[]` when the key is absent. Only when the file itself is absent can the main checkout's untracked personal settings supply commands. Never inherit a different branch's shared command list. Validate the selected settings and identify the source of any error. Never execute commands to discover the plan.

### New worktrees

Default to **Skip commands** for new approvals and **Skip installation** for updates. Display the exact commands in execution order and complete approval before creating a branch, creating a worktree or moving a tip. Empty lists and `--no-setup` skip command approval. The editor decision can still apply.

| Source                                     | Approval                                                                                                                         |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary branch, previously approved list  | Share [creation trust](new.md#before-creation) with `new` for the same repository and identical ordered commands.                |
| Ordinary branch, first use or changed list | Offer **Run once**, **Always trust these commands for this project**, **Choose commands…**, **Skip commands** and **Cancel**.    |
| Verified same-repository PR                | Require fresh approval for this revision. Default to **Skip commands**. Offer **Run once**, **Choose commands…** and **Cancel**. |
| Fork or unknown source                     | Combine command and editor choices in one screen. Start with optional actions unchecked.                                         |

Treat a PR as internal only when its source repository is verified against the matched base repository. An unchanged install command can execute code changed by the PR. Never reuse or persist command approvals for PRs, including remembered project commands and dependency installs.

**Choose commands…** opens a multiselect for this invocation. Start with all commands selected for ordinary and verified internal sources. Preserve order and allow an empty selection. A subset never creates, replaces or clears a saved approval. Show the choice during interactive review even when the ordinary list is already trusted. Never rewrite the project file. A deliberate skip counts as success.

### Forks and unverified sources

```text
◇  Review worktree · PR #456
│  Source    Contributor fork
│  Revision  b45e202
│
▲  Setup commands and editor extensions can run code from this pull request.
│
◆  Which actions would you like to allow?
│  ◻ nvm use
│  ◻ pnpm install
│  ◻ Open in Zed
└  Space to select · Enter to continue without any actions
```

Enter with nothing selected proceeds with the checkout alone. Update the hint when items are selected. Hide disabled actions. An explicit launch request counts as a choice to open, independent of command approval. Suppress automatic opening even if `openInEditor` is enabled. Never alter the editor's workspace trust. Use this same policy when reopening or refreshing an external review.

### Updating a review

Compare the old and proposed revisions before updating. Never rerun `postCreateCommands` or `postSyncCommands`. Mention changed setup instructions without running them. Reuse [sync dependency detection](sync.md#5-dependencies-and-post-sync-commands) for manifests, workspace files, lockfiles, package managers and Node version changes.

When relevant changes warrant it and `installDependenciesOnSync` permits it, offer the exact installation steps, such as `nvm use` and `pnpm install --frozen-lockfile`. Obtain fresh approval before updating and run the approved steps afterwards. Default to skipping them for external or unknown sources. An unchanged review never triggers installation.

- `--no-setup` skips all setup, including Node selection and automatic dependency installation.
- `--no-install` skips only automatic dependency installation on review updates. A configured creation command such as `pnpm install` still requires the ordinary setup decision.

### Execution and recovery

Run approved commands sequentially in one non-interactive Bash session starting in the target directory. Preserve its environment between steps. Initialize NVM for `nvm use` and read the selected checkout's `.nvmrc`. If Node is missing, offer to install and use the requested version, keep the current version or stop setup. Installation always requires explicit approval.

Default to stopping after a command fails. Warn before retrying because the previous attempt may already have changed files. Show the active command, position and elapsed time. Hide ordinary output unless verbose. On failure, show the command and captured output before offering **Retry failed command**, **Skip failed command** or **Stop setup**. Retry only the failed step and warn that partial side effects may repeat. Skip dependent steps after a failed prerequisite. Skipping a failed command or stopping leaves setup incomplete. Without prompts, stop at the first failure.

Always preserve the worktree and report its location and unfinished steps. After incomplete setup, offer to open only when permitted. Ctrl+C interrupts the running command, skips remaining work and suppresses editor launch.

## 5. Opening the worktree

Since v0.8.0, `add` records worktree creation and successful editor launches in [local activity history](open.md#local-activity-history). It also saves [PR source verification](open.md#source-verification-and-approval) so [`worktree open`](open.md) can check the local revision offline.

Follow the [editor preferences and detection order](new.md#choose-and-launch-the-editor) for ordinary branches and PRs. Honor `openInEditor`, `editor`, `fallbackEditor` and `editorWindow` from the invoking configuration. Apply the [fork and unknown-source restrictions](#forks-and-unverified-sources) last.

- Support `auto`, `zed`, `code`, `cursor`, `webstorm` and `windsurf`. Auto-detection checks the host editor, fallback editor, then usable `VISUAL` and `EDITOR` commands.
- Validate an explicitly selected editor before creation or update. If unavailable, stop and list available choices. For an unavailable saved preference, warn and fall back to detection.
- Map `default`, `existing` and `new` to the editor default, window reuse and a new window. Check launcher support. Warn and use the editor default when a window action is unavailable. PRs inherit the same window preference.
- `--editor`, `--new-window` and `--reuse-window` imply `--open`. Open the absolute directory after setup, passing the selected Node environment where supported. Skip opening during a dry run or interruption.
- For an existing ordinary checkout, offer **Open in Zed** or **Exit** when automatic opening is enabled. Substitute the resolved editor. An explicit open request launches it directly. With `--no-open`, disabled opening or no interactive choice, report the existing path and finish. For the invoking checkout, display `.` at its root and skip launch.
- A missing automatic launcher or a launch failure is a warning. Preserve the Git and setup result. When the editor stays closed, provide a shell-quoted `cd` command, except in path-only output. Never change the parent shell's directory.

## 6. Options and terminal experience

### Options

| Option                            | Effect                                                                   |
| --------------------------------- | ------------------------------------------------------------------------ |
| `-i`, `--interactive`             | Always show a review before proceeding, even with a complete target.     |
| `-r`, `--remote <name>`           | Restrict selection to one configured remote.                             |
| `-p`, `--pr <number>`             | Review a GitHub pull request by number.                                  |
| `--fetch` / `--no-fetch`          | Refresh the required remote data or use cached data only.                |
| `-u`, `--update` / `--no-update`  | Allow a safe fast-forward or keep the local revision.                    |
| `--no-setup`                      | Skip all setup steps.                                                    |
| `--no-install`                    | Skip automatic dependency installation when refreshing a review.         |
| `--open` / `--no-open`            | Request or suppress opening in the editor.                               |
| `-e`, `--editor <editor>`         | Select an editor and request opening.                                    |
| `--new-window` / `--reuse-window` | Request opening in a new or existing editor window.                      |
| `-n`, `--dry-run`                 | Preview using local information only.                                    |
| `-v`, `--verbose`                 | Show absolute paths, detailed Git output and command output.             |
| `--print-path`                    | Disable prompts and reserve stdout for the absolute path.                |
| `-h`, `--help`                    | Show usage, grouped options and examples without requiring a repository. |

Support grouped short switches such as `-nv` and `-iu`. There is no alias for `add`. Omit `--all`, `--yes`, `--force` and `--review`. A PR target already selects review mode.

Reject multiple targets, a positional target with `--pr`, contradictory remote selections, opposing fetch, update, open or window flags, `--no-open` with an implied open request, and `--interactive` with `--print-path`. Validate arguments before fetching or writing. Identify the conflicting inputs and suggest `worktree add --help`.

### Review and progress

Ask only for outstanding decisions. Show a review after guided selection or with `--interactive`. A complete direct invocation can skip the summary prompt. Never bypass source, update or command approvals. Show the selected revision, local branch, source, directory and applicable setup and editor actions before confirming. Avoid asking twice for the same decision.

```text
┌  Add worktree · shop
│
◇  Fetched origin                                    0.6s
◇  Checked out feature/ACME-123-add-search            0.2s
│
◇  Setup
│  ✓ nvm use                                         0.3s
│  ✓ pnpm install                                    4.1s
│
◇  Opened in Zed                                     0.2s
│
◇  Worktree ready
│  Branch     feature/ACME-123-add-search
│  Tracks     origin/feature/ACME-123-add-search
│  Directory  ../shop-worktrees/feature/ACME-123-add-search
└  Completed in 5.4s
```

```text
┌  Review worktree · shop
│
◇  PR #456 · Add search filters
│  Author     @alex
│  Source     acme/shop · feature/search-filters → main
│  Revision   b45e202
│  Branch     pr/456
│  Directory  ../shop-worktrees/pr/456
│
◇  Created review worktree                           0.2s
└  cd '../shop-worktrees/pr/456'
```

Omit irrelevant sections. Display complete paths relative to the invocation directory with at most one `../`, then use `~/` inside the home directory or absolute paths elsewhere. Wrap long values without truncation. Escape control characters in branch names, paths, command previews and GitHub text. Respect `NO_COLOR` and use plain output without spinners outside a terminal.

### Dry runs and automation

A dry run shows the proposed action, source, local branch, revision when known, destination, fetch policy, tracking, commands, pending approvals and editor plan. Use only locally available objects. No fetch, GitHub calls, lazy object downloads, Git writes, trust changes, directory creation, setup commands or editor launch. A valid PR URL can produce a partial preview with **Revision pending fetch**. State which checks remain. Report known blockers even during a preview.

Without an interactive terminal, require an unambiguous target and enough flags to settle all decisions. Stop before mutation when approval is required. Suggest `--update` or `--no-update` for a pending fast-forward and `--no-setup` for unapproved commands. A PR requiring fresh command approval must skip those steps unattended. Keep external reviews closed unless explicitly opened.

```sh
worktree add -nv origin/feature/ACME-123-add-search
worktree add -p 456 --no-setup --no-open
path=$(worktree add 123 --no-setup --print-path) && cd "$path"
```

With `--print-path`, apply unattended rules even in a terminal. Suppress automatic opening unless explicitly requested. On success print exactly one absolute path followed by a newline, including for existing worktrees. A successful dry run prints the planned path. Keep prompts, progress and child output off stdout. Send diagnostics to stderr and leave stdout empty on failure.

| Code  | Result                                                                                                                      |
| ----- | --------------------------------------------------------------------------------------------------------------------------- |
| `0`   | Checkout ready, existing checkout located, deliberate setup skip or valid preview. Editor warnings alone preserve success.  |
| `1`   | Cancelled, target missing or ambiguous, fetch failed, required decision unavailable or operation blocked before completion. |
| `2`   | Invalid arguments, malformed PR URL or invalid configuration.                                                               |
| `3`   | Partial result, including a created or updated checkout with incomplete setup or review metadata.                           |
| `130` | Interrupted. Preserve any completed checkout and report its location.                                                       |

## Removing a PR review

Use [`worktree remove` or `worktree rm`](remove.md) from another checkout. All removal decisions use local data. Never fetch, call GitHub, close a PR, delete a remote branch or change the contributor's checkout.

```sh
worktree remove pr/456
worktree remove --pr 456
worktree rm -p 456 --keep-branch
worktree remove https://github.com/acme/shop/pull/456/files --dry-run
worktree remove --all --dry-run
```

### Selection and cleanup

- Label matching registrations in the picker and removal review, for example `pr/456  ·  GitHub PR #456`. Use the recorded identity for `-p, --pr <number>` and URL matching. A URL must match the recorded repository and number. Never fall back to an ordinary branch if a PR selector fails. An exact branch name still works through normal removal. Bare numbers retain ticket semantics.
- Treat `--pr` as one explicit target. Reject combining it with positional targets or `--all`. A positional PR URL participates in normal multi-target resolution, deduplication and confirmation rules.
- Include registered reviews under `worktreeDirectory/pr/` in `--all` for this repository. Ordinary picker and explicit selection can reach registered reviews outside that root. Never remove an arbitrary folder just because it is under `pr/`.
- Protect the main and invoking checkouts, locked or unsafe registrations, pending operations, ignored files and uncommitted changes under the [existing safety rules](remove.md#2-safety-checks). Recheck the recorded identity and head alongside the worktree state before deletion.
- Remove the selected checkout, registration, local review branch and its local branch settings by default. Remove the empty `pr/` parent only after its last entry is gone and only inside the configured root. Keep the root and sibling reviews. With `--keep-branch`, retain the branch, commits and review metadata for a later checkout.

### Distinguish reviewed commits from local work

A PR head fetched through a pull request ref can be absent from every remote-tracking branch. Using only ordinary publication checks can incorrectly flag the contributor's commits as unpublished and skip a clean review in bulk removal.

| Verified state                                           | Removal decision                                                                                                              |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Review tip equals the recorded PR head                   | Count the reviewed history as accounted for. Allow ordinary confirmation and bulk eligibility even without an upstream.       |
| Review tip descends from the recorded head               | Check commits beyond the recorded head against the normal retained base and cached remote refs. Protect any unpublished work. |
| History diverged or the branch has no PR metadata at all | Grant no review exemption. Apply normal history checks and preserve the branch when safety cannot be established.             |

The recorded head describes what was reviewed locally. It makes no claim about the PR's current state on GitHub. Never advance it on a local commit. Never exempt unrelated history or override base-branch protection. Show additional unpublished commits for individual review. Skip such branches in bulk unless keeping them. Neither `--force` nor `--yes` approves loss of unpublished commits.

## Changes to `worktree new`

The [creation reference](new.md) includes these changes in v0.7.0.

- Replace `--no-commands` with `--no-setup` for creation. Keep `worktree sync --no-commands` unchanged.
- Add `-e`, `-n` and `-v` for `--editor`, `--dry-run` and `--verbose`.
- Share the **Choose commands…** multiselect and ordinary repository approval rules with `add`. Preserve the existing branch creation and naming behavior.
- Make `--print-path` suppress automatic opening unless explicitly requested. Keep the same single-path stdout contract as `add`.

## Acceptance checks

Run the source launcher and compiled binary by explicit path in disposable repositories. Isolate the home directory and use local Git remotes, simulated GitHub responses, a stand-in editor and recorded command invocations. Verify the invoking checkout's branch, index and files remain intact.

| Area             | Required coverage                                                                                                                                                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection        | Picker order, search, disabled entries, tracking pairs, duplicate remote names, full refs, whole ticket IDs, custom labels, missing targets and ambiguity without prompts.                                                        |
| Branches         | Local-only, remote-only, different upstream, deleted upstream, ahead, behind, diverged, explicit and refused fast-forwards, failed fetch recovery and cached data. Check tracking settings and no remote writes.                  |
| PR identity      | Same repository, fork, enterprise host, URL variants, SSH and HTTPS remotes, wrong repository, ambiguous remotes, draft, closed, missing metadata, missing head, revision race and unrelated `pr/456` branch.                     |
| Directories      | Main and linked subdirectories, external registrations, current checkout, occupied or unsafe paths, locked and stale entries, concurrent changes and failed creation.                                                             |
| Repeated reviews | Unchanged, clean update, keep old revision, changed dependencies, dirty files, local commits, force-push, kept branch and incomplete metadata. Verify no automatic reset or setup replay.                                         |
| Approval         | Target revision settings, personal fallback, explicit empty list, changed order, shared creation trust, one-time subsets, external actions initially unchecked, no persisted PR approval and no execution after revision changes. |
| Recovery         | Missing Node, retry, skip, stop, interruption, failed install and launch failure. Check preserved checkouts, timings, recovery guidance and exit status.                                                                          |
| Editors and CLI  | Editor precedence, window support, existing worktrees, explicit launch, grouped flags, conflicts, plain output, narrow terminals, special characters, stderr and path-only output for both commands.                              |
| Dry run          | Compare refs, Git config, registrations, files, index and trust before and after. Verify no network, GitHub, setup or editor invocation, including an uncached PR.                                                                |
| Removal          | Number, URL, exact name, picker and bulk. Include a PR head absent from remote-tracking refs, local-only commits, dirty and ignored files, wrong identity, preserved metadata, sibling directories and empty parent cleanup.      |

## Future scope

Regular [`worktree sync`](sync.md) excludes registered PR reviews. Repeat `worktree add --pr <number>` from another checkout to review an updated PR. Support for PR refresh through `sync` is planned separately.

Keep `worktree run` for rerunning setup. Defer other hosting providers, batch creation and automatic recovery from rewritten PR history.
