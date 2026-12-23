# `worktree sync` specification

[User guide](../commands/sync.md) · Introduced in **v0.5.0** · [Roadmap](../roadmap.md) · [Configuration reference](../configuration.md#configuration-keys) · [Worktree creation](new.md) · [Worktree removal](remove.md)

Bring the current branch up to date with its project's base branch. Select other worktrees by branch or ticket, choose them interactively or update eligible linked worktrees in one run. Keep every checkout on its own branch. Never push automatically.

[Selection](#1-targets-and-selection) · [Base and fetch](#2-base-branches-and-fetching) · [Safety](#3-strategies-and-safety-checks) · [Conflicts](#4-conflict-resolution-and-recovery) · [Dependencies](#5-dependencies-and-post-sync-commands) · [Options and output](#6-configuration-options-and-terminal-experience) · [Acceptance checks](#acceptance-checks) · [Future scope](#future-scope)

## Usage

```text
worktree sync [options] [targets...]
```

```sh
worktree sync
worktree sync 1234
worktree sync ACME-1234
worktree sync feature/ACME-1234-add-search
worktree sync 1234 5678 --rebase
worktree sync --base upstream/main
worktree sync -i
worktree sync --all --dry-run
worktree sync -anv
```

A normal single-worktree sync needs no questions. Show a prompt only when the user requests selection or a decision is needed. There is no command alias. Setup is optional.

## 1. Targets and selection

Run from the main checkout, a linked worktree or any subdirectory of either. Reject a location outside a working tree, a bare repository or a repository without a starting commit. Read Git's registered worktrees using `git worktree list --porcelain -z`. Use each target's actual directory and Git metadata, even when the path contains spaces. Never change the caller's shell directory.

| Input                          | Selection                                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| No arguments                   | Sync only the checkout containing the current directory, including the main checkout.                                  |
| `feature/ACME-1234-add-search` | Match an exact, case-sensitive local branch checked out in a registered worktree.                                      |
| `refs/heads/ACME-1234`         | Match only the named local branch, bypassing ticket interpretation.                                                    |
| `1234`                         | Expand the invoking project's `ticketPrefix`. If missing, ask for a full ID or show how to supply one without prompts. |
| `acme-1234`                    | Match the whole ticket ID case-insensitively. A full ID can use a different prefix.                                    |
| Several arguments              | Resolve every target first. Preserve selection order and process each registration once.                               |
| `-i` or `--interactive`        | Open a searchable multiselect. Preselect the current worktree if eligible.                                             |
| `-a` or `--all`                | Include linked worktrees except registered PR reviews. Exclude the main checkout.                                      |

**PR reviews.** Keep [registered reviews](add.md#review-identity) pinned to the reviewed revision. Exclude them from `--all` without treating the exclusion as a failure. Disable them in the picker. For a direct request or a sync from inside a review, explain how to refresh it using `worktree add --pr <number>` from another checkout. A branch named `pr/456` without review metadata remains eligible for normal sync.

Reuse the [removal command's ticket matching](remove.md#resolve-targets), including configured ticketless labels. Match `ACME-123` independently of `ACME-1234`. Include a branch named `ACME-123` alongside branches such as `fix/ACME-123-login`. When several registrations match, offer a multiselect restricted to those matches. Without prompts, list the matching full refs and require an unambiguous selection. Use fuzzy matching only inside the picker.

Resolve missing or ambiguous explicit targets before fetching or updating anything. Never create a checkout for a branch. Once the selection is complete, a safety failure in one worktree leaves independent targets eligible. Use Git registrations across the repository, including worktrees outside `worktreeDirectory`. Sync never removes directories.

```text
┌  Sync worktrees · shop
│
◆  Which worktrees would you like to sync?
│  ◼ feature/ACME-1234-add-search       Current
│  ◻ feature/ACME-5678-add-filters
│  ◻ fix/ACME-9012-fix-login           Uncommitted changes
│  ◻ chore/update-dependencies
│
│  1 selected
│  ↑/↓ to navigate · Space to select · Enter to confirm
```

Disable known unsafe entries and show the reason. Space toggles eligible entries. Show the count and names of selected worktrees hidden by search. Enter asks for confirmation if any are hidden, with **Review selection** selected. Enter or Escape there clears the search and keeps the selected worktrees. If no eligible entries remain, explain why. Never expand an empty selection to all worktrees.

## 2. Base branches and fetching

### Choose the base for each worktree

Read each target's own project configuration using the [existing resolution rules](../../src/config/resolve.ts). A linked worktree can inherit the main checkout's untracked personal file when it has no project file of its own and no tracked file is missing. Never import another branch's tracked settings as a fallback.

| Priority | Source                                                | Example                |
| -------- | ----------------------------------------------------- | ---------------------- |
| 1        | `--base <branch>` for every target in this invocation | `--base upstream/main` |
| 2        | Target's project `baseBranch`                         | `origin/release`       |
| 3        | Automatic detection                                   | `origin/main`          |

For automatic selection, fetch `origin` when allowed, then check the target of `origin/HEAD`, `origin/develop`, `origin/main` and `origin/master` in that order. Use the first available branch. Never fall back to the main checkout's current branch or detached commit. A local-only repository can use an explicit or configured local branch.

```text
■  Could not determine the base branch.

   Specify one with --base or set baseBranch in .worktree.json.
```

Resolve local and remote-tracking branches by exact ref. If a name is ambiguous, show the matching full refs. Reject a missing or invalid requested base without substituting a different one. A feature branch's upstream is relevant to publication checks. It does not determine the sync base.

### Fetch and pin the plan

1. Validate arguments and configuration, resolve targets and check their local state. Identify the remotes each eligible target needs.
2. Fetch each required remote once for the entire invocation. A local `main` uses its local tip even when it tracks `origin/main`. A remote base such as `upstream/main` fetches `upstream`. Ignore `fetchBeforeCreate`.
3. With `--no-fetch`, use cached refs and warn that they may be stale. A dry run always stays local. On fetch failure, block affected targets and continue independent ones. Suggest `--no-fetch` only when a usable cached base exists. Never silently use stale data after a failed fetch.
4. Before updating any branch, record every target's original branch, commit and resolved base commit. Use the same commit for every occurrence of a base ref throughout the run. Updating a local base earlier in the batch must not change later plans.
5. Compute incoming commits relative to the target, review any proposed history rewrites and process targets sequentially. Run each operation in the target directory. Recheck the target before modifying it.

For example, `worktree sync --all` can sync two worktrees with `origin/develop` and a third with `origin/release` after one fetch. Adding `--base origin/main` changes all three plans for this invocation only.

## 3. Strategies and safety checks

### Decide how to update the branch

Use the explicit strategy flag, then the project's `syncStrategy`, then the global preference, then `merge`. Apply base branch protection regardless of the configured preference.

| Relationship to the pinned base                     | Action                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Same commit or base already contained in the target | Report **Already up to date**. Preserve local commits. Skip installs and post-sync commands. |
| Target strictly behind                              | Fast-forward to the pinned commit without a merge commit or history rewrite.                 |
| Diverged with `merge`                               | Merge the base, accepting the standard merge message without launching an editor.            |
| Diverged with `rebase`                              | Replay the target's commits onto the base after the publication checks below.                |
| Diverged with `ff-only`                             | Stop and explain that a fast-forward is impossible.                                          |
| Unrelated histories                                 | Stop. Never combine unrelated histories automatically.                                       |

### Protect the base branch

When the target is the local counterpart of its remote base, such as `develop` with `origin/develop`, only fast-forward updates are allowed. A configured merge or rebase preference yields to this protection. Reject an explicit `--merge` or `--rebase` for that target and suggest `--ff-only`. A branch ahead of its remote keeps its unpublished commits. A diverged base requires manual review. Selecting the target's own local ref as the base is a no-op.

### Check the worktree

Inspect each worktree's own state before fetching and immediately before updating. Confirm its registration, path, branch and original commit still match the plan. If the target changed, skip it and explain how to retry. Check these conditions independently of the caller's working tree.

| Condition                                                               | Handling                                                                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Staged changes, modified or deleted tracked files, unresolved conflicts | Block. List affected paths and suggest committing, stashing or resolving the conflicts.                                |
| Untracked or ignored files                                              | Allow only when the operation will preserve them. Block potential overwrites, including file and directory collisions. |
| Merge, rebase, cherry-pick, revert or bisect in progress                | Block. Identify the operation and give the applicable Git recovery instructions.                                       |
| Detached HEAD, locked registration or missing worktree                  | Block and identify the reason. Never unlock, prune or recreate automatically.                                          |

Check for hidden index entries with `git ls-files -v`. Stop on `assume-unchanged` or `skip-worktree`. Treat nested repositories as protected directories when checking incoming files, including intermediate paths during a rebase. Apply the same checks to previews and checkout updates.

Do not let Git preferences enable automatic stashing, update other branches during a rebase or override the requested strategy. Never discard changes, reset a branch, switch to another branch or abort an existing operation. A Git operation can leave the affected checkout in conflict for manual recovery.

### Rebase published commits

Assess the commits that would actually be rewritten. Check the upstream and available remote-tracking refs for published commits. If the upstream contains changes absent from the local branch, stop the proposed rebase and ask the user to reconcile it first. Do not silently flatten local merge commits. If the rebase cannot preserve their topology safely, offer a merge or stop.

Unpublished commits can be replayed without confirmation. Treat incomplete publication information conservatively and disclose cached information. Before updating any worktree in a batch, collect the required decisions for each affected branch.

```text
▲  feature/ACME-1234-add-search contains published commits.
│  Rebasing will rewrite their history and may require a force push.
│
◆  How would you like to proceed?
│  ● Merge instead
│  ○ Continue with rebase
│  ○ Cancel
```

**Merge instead** changes only that target's plan. **Cancel** stops the run before branch updates. Without a terminal, require `--rebase --allow-published-rebase` to authorize rewriting published commits. This authorization applies only to the selected targets in this invocation. It cannot bypass any other safety check, authorize commands or push changes.

## 4. Conflict resolution and recovery

After a Git failure, check the affected checkout for a pending merge or rebase even if its branch tip has not moved and no files conflict. A commit hook can reject a merge after Git has staged the result. Preserve the staged changes, report the Git error and return `3` for the pending operation. Show the checkout, `git status` and the applicable continue and abort commands. Offer to open an editor only for unresolved files.

If Git stopped before starting an operation, show the diagnostic without suggesting a continuation. A failure before any checkout changes returns `1`. Never run a continuation command solely because Git returned a non-zero status.

### Resolve lockfile-only conflicts

Automatic resolution defaults to enabled. Apply it only when **every** conflict is an eligible lockfile and the package manager, workspace root and regeneration procedure are unambiguous. Recognize `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` and `bun.lock` for automatic repair. Other installation triggers such as `bun.lockb` and `npm-shrinkwrap.json` do not qualify for repair.

1. Inspect the complete conflict set before touching any file. Leave all conflicts for manual resolution if a manifest, source file, unsupported lockfile, deletion, rename or unsupported workspace layout is involved.
2. Identify the manager and show the exact regeneration commands. Require [command approval](#command-approval) before invoking project tools. If the manager is missing or approval is unavailable, leave the conflicts for the user. Never install a package manager automatically.
3. Save the original conflict contents and unmerged index entries for each lockfile. Start with the base side's lockfile and regenerate it against the combined dependency declarations. During a rebase use the state onto which the current commit is being replayed, including earlier resolved commits. Never reset every replay step to the original base's lockfile.
4. Prefer lockfile-only regeneration. Verify success, preserved dependency changes and the absence of unrelated edits. Stage only the repaired lockfiles. If safe regeneration or verification fails, stop and show the affected paths and any changes made. Never stage unrelated files.
5. Continue the merge or rebase without opening a commit-message editor. A rebase may pause more than once. Reclassify every new conflict set. Stop on an unchanged failed step or a Git error. Never loop indefinitely or skip a commit automatically.

If repair fails or is interrupted before staging, restore the original conflict contents for every affected lockfile whose unmerged index entries still match. Leave unrelated edits and the index alone. Warn about any file that cannot be restored safely. After a successful repair, preserve the staged result even if the subsequent commit fails.

A successful repair can still require dependency installation after Git finishes. `--no-install` does not disable lockfile repair. Use `--no-resolve-lockfiles` to leave lockfile conflicts to the user.

### Guide manual recovery

Keep Git's operation in progress. Name the branch, list every conflicted file and explain how to stage the user's resolutions. For another checkout, print a copyable, shell-quoted `cd` command before recovery commands.

```text
▲  Merge conflicts in feature/ACME-5678-add-filters
│
│  package.json
│  pnpm-lock.yaml
│  src/filters.ts
│
│  cd '../shop-worktrees/feature/ACME-5678-add-filters'
│  Resolve the conflicts and stage the resolved files.
│
│  Continue the merge
│  git merge --continue
│
│  Abort the merge
│  git merge --abort
│
└  Sync paused until conflicts are resolved.
```

For a rebase, show `git rebase --continue` and `git rebase --abort` instead. List pending dependency checks and any known commands the user will need to run manually. A later `worktree sync` can verify the branch is up to date. It does not resume skipped steps after a manual resolution.

When an editor is available, offer **Open the worktree in Zed to resolve the conflicts?** with **Yes** selected and **No** available. Use the actual editor name and respect editor detection, fallback and window preferences. Skip the prompt with `--no-open`, without a terminal or when no editor is available. For multiple targets, finish independent updates first, then offer a single multiselect of conflicted worktrees to open. Opening an editor never marks a conflict resolved.

## 5. Dependencies and post-sync commands

### Decide what to run

Only run post-sync steps after a successful change to the branch tip. Compare the recorded pre-sync commit with the final commit, including the result of automatic conflict resolution. Check added, modified, renamed and deleted files in the project and its supported workspaces. Use the resulting checkout's configuration and files when deciding what to execute. The Git strategy and base remain pinned for this run.

| Changed files                                                                                        | Action when installation is enabled                                              |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `package.json`, including workspace manifests                                                        | Install at the owning package manager root.                                      |
| `pnpm-lock.yaml`, `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `bun.lock` or `bun.lockb` | Install once per affected root, even if several manifests and lockfiles changed. |
| `.nvmrc`                                                                                             | Use the resulting Node environment and reinstall dependencies where applicable.  |
| Other files only                                                                                     | Skip automatic installation. Still run configured post-sync commands.            |

Use the [setup detection rules](../../src/utils/detect.ts). Prefer a supported `packageManager` declaration, then an unambiguous lockfile. If a manager or workspace root cannot be identified safely, explain the skip. Never guess between competing lockfiles or treat an arbitrary nested manifest as a workspace. A project with no supported package manager can rely entirely on custom commands.

| Manager | Installation                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------------- |
| npm     | `npm ci` with a supported lockfile, otherwise `npm install` when npm is declared.                              |
| pnpm    | `pnpm install` with frozen lockfile mode when supported and a lockfile exists.                                 |
| Yarn    | `yarn install` with the immutable or frozen option appropriate to the detected version when a lockfile exists. |
| Bun     | `bun install` with frozen lockfile mode when supported and a lockfile exists.                                  |

Show the exact command, including any flags, before approval. An inconsistent lockfile is an installation failure. Never retry by silently relaxing lockfile checks. Keep dependency installation separate from conflict repair.

### Execute in order

1. Build the command list per target after Git completes. Show any changed commands for fresh approval. Revalidate changed project settings before use. If invalid, preserve the successful Git update, skip commands and identify the file and key.
2. If commands need to run and the project has an `.nvmrc`, initialize NVM and run `nvm use` first. Use the synchronized version file. Reuse the [creation command's NVM handling](new.md#after-creation). If the version is missing, offer to install and use it, use the current version or skip installation. Never install Node without explicit approval.
3. Install dependencies if enabled and the comparison calls for it. Run once per affected workspace root. Skip automatic installation with `--no-install`.
4. Run `postSyncCommands` in order from the target root unless `--no-commands` was supplied. Preserve the selected Node environment and shell state between commands in that worktree. Isolate different worktrees. Never replay `postCreateCommands` as part of sync.

An explicit `--no-install` still allows custom commands. An explicit `--no-commands` still allows dependency installation. Neither flag authorizes lockfile regeneration. To skip all three kinds of project commands, combine both flags with `--no-resolve-lockfiles`.

### Command approval

Reuse the [approval model for worktree creation](new.md#before-creation) with separate trust for sync. Scope local approvals to the repository, purpose and exact ordered commands, including arguments. Keep approvals outside shared configuration. Creation approval does not grant sync approval. Reordering, adding or changing commands requires a new decision. An approval covers command text only. Package scripts and project code can change independently.

```text
◆  Allow these commands to run after syncing?
│
│  nvm use
│  pnpm install --frozen-lockfile
│  pnpm run generate
│
│  ○ Allow for this sync
│  ○ Always allow for this project
│  ● Skip commands
│  ○ Cancel
```

Recheck the worktree registration, branch, revision and applicable commands after approval. If any change during the prompt, stop before executing the commands or saving trust. Preserve completed Git changes and explain what needs manual review.

Explain that installing dependencies may execute project code. Request approval at the point the exact list is known, including for automatic repair during conflicts. Group identical requests for the same repository and purpose within one run. Explain the scope before prompting. **Allow for this sync** lasts only for this invocation. Default to **Skip commands**. **Skip commands** deliberately omits the displayed steps. Skipping conflict repair leaves the conflict unresolved. **Cancel** stops remaining work and reports any Git changes already made.

### Handle failures

Hide routine subprocess output unless `--verbose` is active. On failure, show the command and its output. Offer **Retry failed command**, **Skip failed command** or **Stop remaining commands**. Default to stopping. Before offering a retry, warn that repeating the failed step can repeat side effects. Preserve completed steps. Skip dependent commands by default when installation fails.

A successful retry clears the failure. Skipping a failed step, missing a required executable or leaving required commands unapproved makes setup incomplete. Keep the updated branch and provide the directory and outstanding steps. Continue independent targets. Never roll back a successful Git update because a later command failed.

```text
└  Branch synced · Dependency installation incomplete
```

## 6. Configuration, options and terminal experience

### Configuration

Add four optional settings. Existing files use the defaults without a migration. An explicit CLI choice takes precedence over project settings, global preferences and built-in defaults, in that order. Validate configuration before fetching. Never edit preferences or launch setup during sync.

| Key                         | Scope              | Default   | Accepted values                                             |
| --------------------------- | ------------------ | --------- | ----------------------------------------------------------- |
| `syncStrategy`              | Global and project | `"merge"` | `"merge"`, `"rebase"` or `"ff-only"`                        |
| `autoResolveLockfiles`      | Global and project | `true`    | Boolean                                                     |
| `installDependenciesOnSync` | Global and project | `true`    | Boolean                                                     |
| `postSyncCommands`          | Project only       | `[]`      | Ordered list of shell commands, as for `postCreateCommands` |

In this example, the project uses rebase and runs code generation after each update. Its `.worktree.json` keeps one-time setup commands separate.

```json
{
  "baseBranch": "origin/develop",
  "worktreeDirectory": "../{repo}-worktrees",
  "ticketPrefix": "ACME",
  "syncStrategy": "rebase",
  "postCreateCommands": ["nvm use", "pnpm install", "pnpm run setup"],
  "postSyncCommands": ["pnpm run generate"]
}
```

For projects that manage dependencies themselves, set `installDependenciesOnSync` to `false` and supply commands such as `["uv sync"]` or `["make install", "make generate"]` in `postSyncCommands`.

Keep these settings editable in JSON without new wizard questions. After the creation command checklist, when setup detects a supported manager and installation is enabled, show **Worktree will also install dependencies after syncing when dependency files change.** Users can choose **Save and open** to customize the file.

In `worktree config` keep **Editor** and **Branch naming**. Group shared settings under **Worktrees**, creation settings under **Worktree creation** and new settings under **Synchronization**. Show effective values and sources. Count commands without printing their contents. Omit project-only settings with `--global`.

```text
◇  Worktrees
│  baseBranch                  origin/develop          Project
│  worktreeDirectory           ../{repo}-worktrees     Project
│
◇  Worktree creation
│  fetchBeforeCreate           true                    Default
│  postCreateCommands          3 commands              Project
│
◇  Synchronization
│  syncStrategy                rebase                  Project
│  autoResolveLockfiles        true                    Default
│  installDependenciesOnSync   true                    Default
│  postSyncCommands            1 command               Project
```

### Command reference

Group help by selection, synchronization, conflict resolution, post-sync and output. Include examples for current, targeted, interactive and bulk synchronization.

| Option                                           | Effect for this invocation                                             |
| ------------------------------------------------ | ---------------------------------------------------------------------- |
| `-a, --all`                                      | Exclude the main checkout and registered PR reviews.                   |
| `-i, --interactive`                              | Select worktrees in a terminal.                                        |
| `-b, --base <branch>`                            | Use one local or remote-tracking base for all selected targets.        |
| `-m, --merge`                                    | Fast-forward when possible and merge divergent branches.               |
| `-r, --rebase`                                   | Replay divergent local commits onto the base.                          |
| `--ff-only`                                      | Permit only fast-forward updates.                                      |
| `--no-fetch`                                     | Use locally cached remote references.                                  |
| `--allow-published-rebase`                       | Authorize rewriting published commits with explicit `--rebase`.        |
| `--resolve-lockfiles` / `--no-resolve-lockfiles` | Enable or disable automatic lockfile repair.                           |
| `--install` / `--no-install`                     | Enable or disable automatic installation when needed.                  |
| `--no-commands`                                  | Skip custom post-sync commands.                                        |
| `--no-open`                                      | Suppress the editor prompt on conflicts.                               |
| `-n, --dry-run`                                  | Preview with local information only.                                   |
| `-v, --verbose`                                  | Show absolute paths, base commits, Git diagnostics and command output. |
| `-h, --help`                                     | Show usage, options and examples.                                      |

Accept grouped short flags such as `-ir`, `-ar` and `-anv`. Check grouped flags and repeated options before any fetch or update. Reject the following combinations.

- Any combination of `--all`, `--interactive` and positional targets.
- More than one of `--merge`, `--rebase` and `--ff-only`.
- `--install` with `--no-install` or `--resolve-lockfiles` with `--no-resolve-lockfiles`.
- `--allow-published-rebase` without explicit `--rebase`, even when rebase is configured.

There is no general `--yes` or `--force`. Unknown options must fail before any work begins.

### Progress and results

Follow the [terminal conventions for creation](new.md#6-terminal-experience). Name the repository in the heading. Use **Sync worktree** for one target and **Sync worktrees** for selection or a batch. Omit irrelevant steps. Wrap long names and paths without truncation. Use short paths by default and absolute paths with `--verbose`. Quote paths and branch names in copyable shell commands.

```text
┌  Sync worktree · shop
│
◇  Fetching origin
│
◇  feature/ACME-1234-add-search
│  Merged 12 commits from origin/develop
│
◇  Dependencies updated
│  pnpm install --frozen-lockfile
│
└  Worktree synced successfully.
```

For a no-op, end with **Already up to date with origin/develop.** Distinguish fast-forward, merge and rebase results. For a batch, show one result per worktree, then totals and recovery guidance. Count each worktree once. A blocked target is skipped. A paused Git operation, failed update or incomplete post-sync step needs attention.

```text
┌  Sync worktrees · shop
│
◇  Fetching origin
│
◇  feature/ACME-1234-add-search
│  Merged 12 commits · Dependencies updated
│
◇  feature/ACME-5678-add-filters
│  Rebased onto origin/develop
│
◇  fix/ACME-9012-fix-login
│  Already up to date
│
▲  chore/update-dependencies
│  Skipped · Uncommitted changes
│
▲  feature/ACME-3456-add-export
│  Merge conflicts in 2 files
│
└  2 synced · 1 up to date · 1 skipped · 1 needs attention
```

After a successful update, suggest a push only when there are commits to publish and the destination and remote state support the advice. Show `git push` for a verified regular upstream or `git push -u origin <branch>` for a new branch with a known, available destination. After rewriting published history, advise reviewing the changes and suggest `git push --force-with-lease` only when safe for that upstream. Omit uncertain guidance, including when cached information is insufficient. In bulk mode, reserve per-target push advice for `--verbose`. Never push.

### Dry run

```text
┌  Sync worktree · shop
│
◇  Dry run · No changes will be made
│
│  Branch          feature/ACME-1234-add-search
│  Base            origin/develop
│  Strategy        Merge
│  Fetch planned   origin
│  Incoming        12 commits
│  Dependencies    Changes detected
│  Post-sync       1 command
│
◇  Estimated commands
│  nvm use
│  pnpm install --frozen-lockfile
│  pnpm run generate
│
└  Preview based on cached remote references.
```

Show the plan per target, including blockers, pending approvals and any uncertainty about missing or stale refs. A picker may collect targets. Do not fetch, change files or refs, execute commands, request or persist trust, or open editors. The incoming count uses the cached base. When only the incoming side changed `.worktree.json`, preview post-sync steps using that revision, including file deletion and personal fallback. If both sides changed the file, warn that the estimate uses current settings. Read the resulting checkout again before requesting approval. Dependency changes and commands are estimates until Git produces the final checkout. Never promise a conflict-free result.

### Automation and exits

Without a terminal, use plain text without spinners or prompts. Accept the current checkout, explicit targets or `--all`. Reject `--interactive`. Send warnings and errors to standard error. Block ambiguous targets and unauthorized history rewrites before updates. Never launch an editor or run unapproved commands. If a later step needs a decision, leave that target recoverable, report the exact next action and continue independent worktrees.

| Code  | Meaning                                                                                                                           |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | All targets synced or already current, a valid preview, or an empty bulk scope. Deliberately disabled steps are successful skips. |
| `1`   | Blocked, cancelled or failed before any worktree changes. A fetch alone does not count as a checkout change.                      |
| `2`   | Invalid arguments, contradictory flags or invalid configuration detected before execution.                                        |
| `3`   | Partial progress, an unresolved Git operation started by sync or incomplete post-sync steps after an update.                      |
| `130` | Interrupted with Ctrl+C, including after partial progress. Stop scheduling work and report what changed.                          |

A requested worktree blocked by safety checks makes a real run unsuccessful even if other targets are current. Use `3` if worktree changes were made and any requested work remains incomplete. Interruption takes precedence. Preserve completed changes and never claim that nothing changed after partial progress.

## Acceptance checks

For implementation, exercise both the explicit project launcher and compiled CLI in disposable Git repositories with isolated home directories, local remotes and stand-in package managers and editors. Keep the existing scripts untouched. Verify Git state, executed commands and filesystem effects alongside terminal output.

| Area              | Scenarios to verify                                                                                                                                                                                                                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection         | Current checkout from nested directories, main checkout, external linked paths, spaces, exact refs, whole IDs, ticket collisions, missing prefix, deduplication, picker defaults and disabled entries. No partial execution on unresolved arguments.                                                        |
| Bulk              | Exclude main and PR reviews from `--all`. Include linked worktrees outside the configured directory. Mix clean, dirty, locked, conflicted and up-to-date targets. Confirm sequential execution, accurate totals and per-target recovery.                                                                    |
| Fetch and base    | Per-target project files, personal fallback, explicit override, detection order, local-only base, missing and ambiguous refs, failed fetch with and without cache, several remotes and one fetch per remote. Update a local base earlier in a batch and verify later targets still use its recorded commit. |
| Git safety        | Ahead, equal, behind, diverged and unrelated histories. Exercise all strategies and protected base rules. Cover detached, missing, locked and busy worktrees, staged and unstaged edits, untracked and ignored collisions, and a branch or checkout changed after review.                                   |
| Publication       | Unpublished commits, a published rewrite with each prompt choice, missing upstream commits, local merge commits, explicit unattended approval and a protected base. Verify no remote branches are changed.                                                                                                  |
| Conflict handling | Each supported lockfile, mixed conflicts, rename and deletion, missing tool, failed regeneration, unrelated edits and repeated rebase conflicts. Verify earlier replayed changes survive, only intended paths are staged and failures leave actionable recovery instructions.                               |
| Commands          | No-op, source-only and dependency updates, workspace changes, manager ambiguity, Node selection, lockfile consistency, separate skip flags, changed command lists, approval isolation, failures, retries and interruption. Never repeat creation commands.                                                  |
| Output            | Defaults and overrides in `worktree config`, setup information, short flags and contradictions, narrow terminals, `NO_COLOR`, editor prompts, quoted paths, automation and every exit code.                                                                                                                 |
| Preview           | Compare refs, index, working files and trust records before and after dry runs. Verify no remote, editor, package manager or project command was invoked.                                                                                                                                                   |

## Future scope

Defer `worktree sync --continue` and `--abort` until the CLI can identify operations it started and track outstanding steps across invocations. Use native Git recovery in v0.5.0. Also defer automatic stashing, parallel synchronization and automatic support for additional package managers.
