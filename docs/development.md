# Development and verification

Start with the [source checkout](installation.md#run-from-source). Before pushing, run the checks and both test suites from the Worktree repository.

```sh
bun run check
bun test
bun run test:compiled
```

`bun run check` runs Oxlint, Oxfmt and TypeScript's type checker without changing files. Use `bun run lint:fix` for automatic lint fixes and `bun run format` to apply formatting.

The documentation tests check local links, configuration examples and documented commands against CLI help. Run them separately with `bun test ./tests/docs.test.ts`.

The integration tests drive the CLI through a Bun pseudoterminal with a temporary home directory, disposable Git repositories and a stand-in editor. `test:compiled` builds the executable and runs the same suite against it.

Run `bun run test:platform` to include a native smoke test of all ten commands. The first build downloads the pinned Bun runtime archive from npm, verifies its SHA-512 digest and caches it under `dist/.runtimes`. Builds require `tar` and, on macOS, the Xcode command line tools.

Run `bun run build:release` on macOS to build and verify all four targets. Follow the [compatibility checklist](compatibility.md) to test each binary on its target platform before distribution.

Every branch push and pull request runs the Linux ARM64, x64 and Git 2.45.0 checks. The weekly CI run also covers Apple Silicon and Intel macOS. To check a branch on both Macs before merging, select **Actions → CI → Run workflow**.

Select **Actions → Release → Run workflow** to rehearse packaging, native tests and Homebrew installation without publishing. See the [release guide](compatibility.md#github-actions) for tag checks, [updating the tap locally](compatibility.md#update-the-tap-locally) and [runner outages](compatibility.md#manual-release-during-a-runner-outage).

## Command specifications

The [command guides](../README.md#commands) explain everyday usage. The technical specifications document Git operations, edge cases and acceptance checks.

[New](specifications/new.md) · [Add](specifications/add.md) · [Open](specifications/open.md) · [Terminal navigation](specifications/cd.md) · [Sync](specifications/sync.md) · [Commit](specifications/commit.md) · [Remove](specifications/remove.md)

## Versioning

Starting with v1.0.0, breaking changes increment the major version, backward-compatible features increment the minor version and backward-compatible fixes increment the patch version. Each release has an annotated Git tag such as `v1.0.0` and an entry in the [changelog](../CHANGELOG.md).
