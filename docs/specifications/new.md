# `worktree new` specification

[User guide](../commands/new.md) · Introduced in **v0.3.0** · [Roadmap](../roadmap.md) · [Configuration reference](../configuration.md#configuration-keys)

Create a new local branch and check it out in a separate directory. Keep the original checkout on its current branch with its index and working files intact. After creation, run approved setup commands and open the new directory in the selected editor.

[Usage](#usage) · [Branch names](#inputs-and-branch-names) · [Configuration](#1-configuration-and-defaults) · [Git](#2-git-operations-and-base-selection) · [Conflicts](#3-conflicts) · [Setup commands](#4-post-creation-commands-and-recovery) · [Options](#5-editor-integration-and-options) · [Terminal](#6-terminal-experience) · [Edge cases](#edge-cases) · [Acceptance checks](#acceptance-checks)

## Usage

```text
worktree new [options] [type] [ticket] [title]
```

```sh
worktree new
worktree new feature
worktree new feature 1234 "Add search"
worktree new fix ABC-42 "Fix login" --base origin/release --new-window
worktree new chore no-ticket "Update dependencies" --no-setup
worktree new feature 5678 "Add filters" --from-current --dry-run
```

The type and title are required before creation. A terminal can collect missing arguments. A complete invocation goes straight to execution unless a conflict or command approval requires a decision. Quote titles containing spaces.

## Inputs and branch names

### Deciding what to ask

| Arguments after `new`                                   | Interactive behavior                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| None                                                    | Select a type, enter or skip a ticket, then enter a title.                     |
| `feature`                                               | Enter or skip a ticket, then enter a title.                                    |
| `feature 1234`, `feature ABC-42` or `feature no-ticket` | Ask for the title once the ticket is resolved.                                 |
| `feature "Add search"`                                  | Ask for a ticket only if `ticketPrefix` is set. Otherwise proceed without one. |
| `feature 1234 "Add search"`                             | Expand the number using the project prefix.                                    |
| `feature ABC-42 "Add search"`                           | Use the supplied ID even when the project prefix differs.                      |
| `chore no-ticket "Update dependencies"`                 | Explicitly skip the ticket question. Accept `no-jira` as an alias.             |

- Validate the type against the effective `branchTypes`. List the available choices on error. Never infer `feature`.
- With two positional arguments, treat the second as a ticket if it is a number, full ID or ticketless keyword. Otherwise it is the title. To use a ticket-shaped title, write `worktree new chore no-ticket "ABC-42"`.
- A full ID consists of a letter followed by letters or digits, a hyphen and a number. Uppercase the ID. A number alone needs a configured prefix. If missing, request a full ID or explain how to supply one in non-interactive mode.
- Pressing Enter at the optional ticket prompt is equivalent to `no-ticket`. Both ticketless keywords use the configured `noTicketLabel`. Reject a label equal to the ticket prefix regardless of case, or one starting with a full ticket ID. Reject a label and slug combination that would look like a ticket ID. With a missing or null label, omit the identifier and separator entirely.

### Generating the name

Use `{type}/{ticket}-{slug}` when there is a ticket or label and `{type}/{slug}` otherwise. Keep the configured type and ticketless label as written. The slug is the normalized title.

1. Strip leading bracketed tags and a matching leading ticket ID, in either order. Match whole IDs case-insensitively. Preserve other IDs and ticket references inside the title.
2. Lowercase the title, remove diacritics, turn `&` into the word `and` and remove apostrophes.
3. Replace runs of other characters outside `a-z` and `0-9` with a single hyphen. Trim surrounding hyphens. Keep all words, including ones that repeat the type.
4. Limit only the slug to `maxSlugLength` characters. Cut at the last complete word that fits. If the first word alone exceeds the limit, truncate it directly. Reject an empty result.
5. Validate the complete branch name with Git before creating anything. Use the same name generator for previews, conflict checks and creation.

| Type          | Ticket input                   | Title                             | Expected branch                             |
| ------------- | ------------------------------ | --------------------------------- | ------------------------------------------- |
| `feature`     | `1234` with prefix `ACME`      | `ACME-1234 [FE] Add search`       | `feature/ACME-1234-add-search`              |
| `fix`         | `abc-42`                       | `[FE][B2B] Fix user's profile`    | `fix/ABC-42-fix-users-profile`              |
| `chore`       | `no-jira` with label `NO-JIRA` | `Update React & TypeScript`       | `chore/NO-JIRA-update-react-and-typescript` |
| `feature`     | Skipped, no label              | `Adicionar validação de endereço` | `feature/adicionar-validacao-de-endereco`   |
| `maintenance` | `no-ticket`, no label          | `Upgrade Node.js to v22.1.0`      | `maintenance/upgrade-node-js-to-v22-1-0`    |

## 1. Configuration and defaults

Setup is optional. Resolve each setting in order from command-line overrides, project settings, global preferences and built-in defaults. Reuse [configuration resolution](../../src/config/resolve.ts) and [validation](../../src/config/schema.ts). Overrides and edits apply only to this invocation.

- Use the current checkout's `.worktree.json`. From a linked worktree, fall back to a personal configuration in the main checkout when appropriate, following `worktree config`. Never borrow another branch's tracked configuration. Stop if the current checkout's tracked file is missing.
- Support either file alone, both files or neither. When both are absent, show a short `worktree setup` hint and continue. Never launch setup or create a configuration file implicitly.
- Use `feature`, `fix`, `chore` and `maintenance` as the built-in type list. A configured list replaces the inherited list. The default slug limit is 50. There is no built-in ticket prefix or ticketless label.
- Default to a detected base, directory `../{repo}-worktrees`, automatic editor selection, automatic opening and the editor's default window behavior.
- Default to zero commands. When the project suggests commands but none are configured, point to `worktree setup`. Never add or run detected commands implicitly.

**New setting for v0.3.0** — `fetchBeforeCreate` is a boolean, defaults to `true` and can be set globally or per project. Show it in `worktree config` with its source. Like `maxSlugLength`, it is edited in JSON without an extra wizard question. Version 0.2.0 does not recognize it.

## 2. Git operations and base selection

Run from the main checkout, a linked worktree or any subdirectory of either. Reject a location outside Git, a bare repository or a repository with no starting commit. A dirty checkout is valid. Detached HEAD is valid when the starting commit can be resolved.

### Resolve the starting commit

| Selection, in priority order      | Starting point                                                   | Fetch policy                            |
| --------------------------------- | ---------------------------------------------------------------- | --------------------------------------- |
| `--from-current` or `--base HEAD` | Current checkout's committed HEAD, including unpublished commits | Local only                              |
| `--base <branch>`                 | Named local or remote-tracking branch                            | Fetch its remote only for a remote base |
| `baseBranch`                      | Configured local or remote-tracking branch                       | Same as an explicit branch              |
| Automatic                         | Detect from the main checkout                                    | Fetch `origin` first when available     |

For automatic selection, try the target of `origin/HEAD`, then `origin/develop`, `origin/main`, `origin/master`, then the main checkout's current branch or detached commit. A repository without a remote can use a local base. An explicit `upstream/main` fetches `upstream`. A local `main` uses its local tip even if it tracks a remote.

`--fetch` and `--no-fetch` override `fetchBeforeCreate` for eligible remotes. Never fetch for a local base. With fetching disabled, use cached refs and indicate when the remote base may be stale. When fetching a remote base, require the exact remote-tracking ref and commit in the fetch report, including up-to-date refs. A deleted branch can still appear in the cache. On fetch failure, stop. Suggest `--no-fetch` only if a usable cached ref exists. If a selected base is missing or ambiguous, explain the problem and show alternatives. Never silently substitute another branch.

### Resolve the destination and create

Expand a leading `~/` against the user's home directory. Reject symlinked parents and paths inside `.git`. Expand `{repo}` using the main checkout's directory name. Resolve relative paths against the main checkout, then append the full branch name, including its type directory. For a main checkout at `/projects/shop`, the default destination for `feature/ACME-1234-add-search` is `/projects/shop-worktrees/feature/ACME-1234-add-search`, regardless of the invoking subdirectory.

Validate the destination and complete the checks in section 3 before creation. The Git operation is equivalent to the following example.

```sh
git worktree add --no-track -b feature/ACME-1234-add-search \
  /projects/shop-worktrees/feature/ACME-1234-add-search origin/main
```

Pass paths and refs as separate arguments. Never switch, pull, stash, reset or discard changes in the original checkout. Never push the branch or set it to track the base. Changes to shared Git refs during a fetch are expected. Uncommitted changes stay in their original checkout.

Check the final registration, branch and pinned commit before setup or editor launch. If a hook changes the checkout, stop. If Git left a branch or registration behind, preserve it, return `3` and explain what remains. Only suggest changing directories when the expected checkout exists.

## 3. Conflicts

In guided creation, check for collisions before asking the user to create the worktree. Preserve the draft and offer **Edit branch details** or **Cancel**. For an existing local branch, offer to check out its current tip through `add`. If already checked out, offer to open the verified worktree unless `--no-open` was supplied. Keep all normal setup and PR approvals. Escape returns to the previous question.

Check the requested branch and destination in this order. Ignore unrelated stale registrations. Use Git's worktree registrations and the available local and remote-tracking refs. Repeat relevant checks after a fetch or review edit. If Git detects a race during creation, report the actual state and preserve existing data.

| Condition                                             | Action                                                                                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The exact branch has a worktree on disk               | Stop and print its complete path. Leave it closed and skip setup.                                                                           |
| A matching registration points to a missing directory | Stop. Explain how to inspect it with `git worktree list` and `git worktree prune --dry-run`. Never prune, unlock or recreate automatically. |
| The destination is occupied or registered             | Stop even for an empty directory, file or symlink. Never overwrite or reuse it.                                                             |
| The exact local branch exists                         | Stop and identify it. Keep its commits intact.                                                                                              |
| The exact branch exists remotely                      | Stop and identify the matching remotes.                                                                                                     |
| A different branch references the same ticket         | List matches and ask whether to proceed. Default to **Cancel**.                                                                             |
| No conflicts                                          | Continue.                                                                                                                                   |

Compare whole ticket IDs. `ACME-123` does not match `ACME-1234`. Combine local and remote copies of the same branch and exclude ticketless labels. **Create another branch** or `--allow-duplicate-ticket` permits only the same-ticket case. An exact collision always blocks creation.

## 4. Post-creation commands and recovery

### Before creation

Read the ordered `postCreateCommands` array from the resolved project configuration. Show the exact commands before requesting trust. Complete approval **before creating a branch or worktree**. Run only the list the user reviewed.

| Situation                                                              | Decision                                                                                                                                                    |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty list or `--no-setup`                                             | Skip the trust prompt and execution.                                                                                                                        |
| Unchanged commands explicitly selected during personal setup           | Proceed without asking again.                                                                                                                               |
| Shared commands on first use or changed commands                       | Default to **Skip commands**. Offer **Run once**, **Always trust these commands for this project**, **Choose commands…**, **Skip commands** and **Cancel**. |
| Remembered approval for the same repository and identical ordered list | Proceed.                                                                                                                                                    |

Store approval fingerprints locally in `~/.config/worktree/trust/`, outside the shared configuration. Scope it to the repository and ordered list. Changes to command content, membership or order require fresh approval. A personal file alone is insufficient proof of prior approval. Approval covers the command text only. Package scripts and other code invoked by those commands can change independently.

### After creation

Run commands in order in one shell session starting in the new worktree. Preserve environment changes between commands. Support arbitrary shell commands and show progress for each one. Keep ordinary output hidden unless `--verbose` is active. Show the failing command's output before offering recovery.

For a configured `nvm use`, initialize NVM in that session and use the new checkout's `.nvmrc`. If the requested version is missing, offer to install and use that version, continue with the current version or stop setup. Installation requires explicit confirmation. Pass the selected Node environment to the editor launcher where supported.

| On failure               | Result                                                                          |
| ------------------------ | ------------------------------------------------------------------------------- |
| **Retry failed command** | Retry the same step. Keep completed work and continue on success.               |
| **Skip failed command**  | Mark setup incomplete and proceed to the next step.                             |
| **Stop setup**           | Mark remaining steps skipped and keep the worktree.                             |
| Ctrl+C                   | Interrupt the running command, skip remaining steps and suppress editor launch. |

Default to **Stop setup** and explain the risk of repeating changes before offering a retry. Wait for a decision before starting another command. Preserve the branch and worktree even if setup stops. Open the editor as configured after an incomplete interactive setup. Print the path and recovery guidance. Retrying a command can repeat side effects from a partially completed attempt.

## 5. Editor integration and options

### Command reference

| Option                            | Effect for this invocation                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `--base <branch>`                 | Override the configured or detected base.                                           |
| `--from-current`                  | Start at the invoking checkout's HEAD.                                              |
| `--fetch` / `--no-fetch`          | Enable or disable fetching an eligible remote.                                      |
| `--allow-duplicate-ticket`        | Bypass the same-ticket warning only.                                                |
| `--no-setup`                      | Skip all post-creation commands.                                                    |
| `-e`, `--editor <editor>`         | Select a supported editor and open the worktree.                                    |
| `--open` / `--no-open`            | Override `openInEditor`.                                                            |
| `--new-window` / `--reuse-window` | Request a new or existing editor window and imply `--open`.                         |
| `-n`, `--dry-run`                 | Preview the operation using local information only.                                 |
| `-v`, `--verbose`                 | Show absolute worktree paths, Git output and command output.                        |
| `--print-path`                    | Reserve standard output for the absolute worktree path.                             |
| `-h`, `--help`                    | Show usage, arguments, grouped options and examples without requiring a repository. |

Reject contradictory options before Git operations. Name both conflicting flags and suggest `worktree new --help`.

- `--base` with `--from-current`
- `--fetch` with `--no-fetch`
- `--open` with `--no-open`
- `--new-window` with `--reuse-window`
- `--no-open` with any of `--editor`, `--new-window` or `--reuse-window`

### Choose and launch the editor

Use the existing [editor detection logic](../../src/utils/editor.ts). Supported identifiers are `auto`, `zed`, `code` (VS Code), `cursor`, `webstorm` and `windsurf`.

1. Apply `--editor`, the project preference, the global preference or `auto`, in that order. If an explicitly requested editor is unavailable, stop before creation and list available editors. If a saved editor is unavailable, warn and fall back to detection.
2. With `auto`, prefer the editor hosting the terminal, then `fallbackEditor`, then usable `VISUAL` and `EDITOR` commands. If no suitable directory launcher is available, show the directory and skip opening.
3. Respect `openInEditor` unless overridden. Map `editorWindow` values `default`, `existing` and `new` to the editor's default behavior, window reuse and a new window. Verify flag support for the actual launcher. If unsupported, warn and use the editor's default.
4. Open the new directory after setup. A launch failure is a warning. Keep the worktree, provide a copyable navigation command and preserve the setup exit status.

## 6. Terminal experience

### Interactive flow

Use the same prompts and keyboard conventions as `worktree setup`. Ask only for missing information. When the ticket field is empty, preview the configured ticketless label if present. Show the expanded ID as the user types. Preview the full branch name as the title changes and explain any truncation.

```text
┌  New worktree · shop
│
◇  Which type of branch would you like to create?
│  feature
│
◇  Ticket number or ID (optional)
│  ACME-1234
│
◆  Branch title
│  [FE] Add search
│  → feature/ACME-1234-add-search
└  Enter to confirm
```

If the CLI collected missing inputs, show a review before creation. Keep all values visible, including the complete destination. Hide inapplicable sections.

```text
◇  Review your worktree
│
│  Branch     feature/ACME-1234-add-search
│  Base       origin/main
│  Directory  ../shop-worktrees/feature/ACME-1234-add-search
│  Editor     Zed
│  Window     Editor's default
│
│  Post-creation commands
│  1. nvm use
│  2. pnpm install
│
◆  Create this worktree?
│  ● Create
│  ○ Edit details
│  ○ Cancel
└
```

**Edit details** offers branch type, ticket, branch title, base branch and **Back to review**. Prefill existing answers. Recompute affected previews and revalidate edits without changing saved preferences. **Cancel** exits without creating the branch or worktree. A complete direct invocation skips this review. Trust and duplicate-ticket decisions still apply.

### Execution order and dry runs

1. Validate options, locate the repository, resolve settings, collect inputs and build a local plan. Check the destination, explicit editor selection and locally visible conflicts.
2. For `--dry-run`, display the branch, base, full destination, fetch policy and remote, editor, window and ordered commands. Report local conflicts and any pending approval. Use cached refs and explain if a remote base cannot be verified locally. End here. Never fetch, persist trust, create files or refs, execute setup commands or open an editor.
3. For a real run, complete any interactive review and command approval. Fetch when applicable, resolve the final base and recheck conflicts before creation. If detection selects a different branch from the one reviewed, show the change and request confirmation. A fetch can update remote-tracking refs even if creation subsequently stops.
4. Create the worktree, run approved commands, handle recovery, open the editor when appropriate and report the result.

### Progress and summary

```text
┌  New worktree · shop
│
◇  Fetched origin                                          0.8s
◇  Created branch and worktree                             0.2s
│
◇  Post-creation commands
│  ✓ nvm use                                               0.3s
│  ✓ pnpm install                                          6.4s
│
◇  Opened in Zed                                           0.2s
│
◇  Worktree ready
│  Branch     feature/ACME-1234-add-search
│  Base       origin/main
│  Directory  ../shop-worktrees/feature/ACME-1234-add-search
│
└  Completed in 7.9s
```

- Use blue for input and progress, muted text for completed steps and timings, green for success, yellow for warnings and red for failures. Pair colors with symbols and text. Respect `NO_COLOR`.
- Show a spinner, elapsed time and the active command's position in the list. Mark pending and skipped commands. Right-align durations when space permits. Avoid invented percentages.
- Hide irrelevant sections. A local base needs no fetch line. Omit empty command lists and disabled editor steps. Acknowledge explicit `--no-setup` and cached remote use with `--no-fetch`.
- Display destinations relative to the invocation directory when that requires at most one `../`. Otherwise use `~/` inside the home directory and absolute paths elsewhere. Both `--verbose` and `--print-path` use absolute destinations. Git and the editor always receive the absolute path.
- Wrap long paths and names without truncating them. When the editor stays closed, include a shell-quoted `cd` command the user can copy. Never change the parent shell's directory.
- For errors, identify the operation, cause and next action. Distinguish **No worktree was created**, **Worktree created with incomplete setup** and **Setup interrupted**. After creation, always make the preserved location available.

### Automation and exits

Without an interactive terminal, use plain text without spinners or prompts. Require enough input to proceed. When a prefix is configured, use `no-ticket` to explicitly skip a ticket. If approval or conflict resolution is needed, stop before creation and explain the relevant option. Stop on the first setup failure. Send errors and warnings to standard error.

With `--print-path`, require complete input and skip prompts. Suppress automatic editor launch unless explicitly requested. Keep progress and child-process output off standard output. A successful creation prints one absolute path followed by a newline. A script should check the exit code before changing directory.

```sh
worktree_path=$(worktree new feature 1234 "Add search" --no-open --print-path) && cd "$worktree_path"
```

| Exit code | Meaning                                                                                |
| --------- | -------------------------------------------------------------------------------------- |
| `0`       | Successful creation or valid dry run. An editor warning alone does not change success. |
| `1`       | Creation failed, including blocking Git conflicts.                                     |
| `2`       | Invalid arguments or configuration.                                                    |
| `3`       | Branch or checkout left by partial creation, or incomplete setup.                      |
| `130`     | Interrupted with Ctrl+C.                                                               |

Intentionally omitting commands before they start is a successful skip. Skipping a failed command or stopping after failure leaves setup incomplete. A successful retry clears that failure.

## Edge cases

| Case                                               | Behavior                                                                                                                           |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Explicit **Cancel** before creation                | Return `1` with a cancellation message and no path on stdout. Return `130` for Ctrl+C or Escape at the first prompt.               |
| `--print-path` and `--dry-run` together            | Print only the planned path. The directory is never created during a preview.                                                      |
| Invalid entries in a configuration file            | Stop creation with `2` and identify the file and key. Keep the tolerant behavior of `worktree config` for inspection.              |
| No record of a personal setup approval from v0.2.0 | Ask once before running those commands and offer to remember the decision.                                                         |
| Shell selection                                    | Run one Bash session without startup files. Commands read EOF from stdin. If a command exits the shell, setup stops with code `3`. |

## Acceptance checks

Exercise both the source launcher and compiled CLI in disposable repositories with isolated home directories, local Git remotes, fake editors and harmless setup scripts. Keep the installed scripts untouched.

| Area                     | Checks                                                                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inputs and configuration | All argument forms and naming examples above, missing prefixes, custom types, repeated tags, empty and truncated slugs, defaults, global only, project only and project overrides.                                                            |
| Git                      | Main and linked subdirectories, dirty and detached checkouts, unpublished commits, missing bases, no remote, multiple remotes, offline operation and fetch failures. Verify the starting commit, no upstream and unchanged original checkout. |
| Conflicts                | Each blocking case, complete ticket matching, deduplication, same-ticket override, stale registrations and destination races. Verify no overwrite or automatic cleanup.                                                                       |
| Commands                 | Approval before creation, changed command lists, separate repositories, skipped commands, persistent shell environment, missing Node versions, retry, skip, stop and interruption. Verify preserved worktrees and exit codes.                 |
| Editors and flags        | Option conflicts, explicit missing editor, IDE detection, fallback, window support, disabled opening and launch failure.                                                                                                                      |
| Terminal and automation  | Live previews, review edits, direct execution, narrow terminals, no color, non-interactive failures and paths with spaces or quotes. Verify stdout isolation and a dry run with no side effects.                                              |

## Related commands

The [v0.7.0 changes](add.md#changes-to-worktree-new) replace `--no-commands` with `--no-setup` for creation. **Choose commands…** lets you select a subset in the original order for a single run without changing saved preferences or trust.

Existing branches and GitHub pull requests belong to [`worktree add`](add.md). Since v0.8.0, `new` records worktree creation and successful editor launches in [local activity history](open.md#local-activity-history) for [`worktree open`](open.md). Rerunning setup belongs to `worktree run`. Custom branch patterns, shell integration and JSON output are deferred.
