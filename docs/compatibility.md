# Release compatibility

## Build the binaries

Use macOS with the Xcode command line tools, `tar`, Git 2.45 or later and Bun 1.4.3. From a clean checkout of the intended release commit, run the following commands.

```sh
bun install --frozen-lockfile
bun run build:release
```

The build pins the compiler version and the SHA-512 digest of each official Bun runtime. When upgrading Bun, update `packageManager`, the build version and all four archive digests together. A cached archive is verified again on every build. Remove a damaged archive from `dist/.runtimes` before retrying.

| Target      | Binary under `dist/`    | Release build checks                            |
| ----------- | ----------------------- | ----------------------------------------------- |
| macOS ARM64 | `worktree-darwin-arm64` | ARM64, macOS 13.0 deployment target, signature  |
| macOS Intel | `worktree-darwin-x64`   | x86_64, macOS 13.0 deployment target, signature |
| Linux ARM64 | `worktree-linux-arm64`  | AArch64, ELF64, glibc loader                    |
| Linux x64   | `worktree-linux-x64`    | x86_64, ELF64, glibc loader                     |

The build signs both macOS binaries locally with an ad hoc signature and verifies each with `codesign --verify --strict`. Public distribution through Gatekeeper requires a separate Developer ID signing and notarization step. Repeat verification on the final downloadable binaries. Alpine Linux with musl and Windows are outside this matrix.

## Verify each target natively

1. On each target, run `bun run test:platform` from the same commit with locked dependencies. It runs the static checks, the source suite, the locally compiled suite and a smoke test. Include Git 2.45 and a current Git version. Cover the oldest targeted macOS release, Apple Bash 3.2 and Linux Bash 5.
2. Place the matching release artifact in `dist/` on a machine without Bun and run `sh scripts/smoke.sh --release`. To test a downloaded executable elsewhere, pass its path instead of `--release`. The smoke test uses only local Git transport and a temporary home and repository. It checks all eight commands, including a real fetch, fast-forward, commit, removal and checkout.
3. Include a case-sensitive filesystem and a case-insensitive filesystem. Run the tests on a headless Linux machine and verify a real editor launch on each desktop platform. Confirm that `--print-path` works from both Bash and Zsh.
4. Record the commit, OS version, architecture, filesystem, Git version and results for each artifact. Keep any target without a native run marked unverified. A successful cross-build only establishes the binary format and deployment metadata.

## Package and verify a release

`bun run build:release` packages the four verified executables in `dist/release/` and writes `checksums.txt` alongside them. Each SHA-256 digest covers the compressed file. The build also generates `dist/worktree.rb` for the separate [Homebrew tap](https://github.com/zpresende/homebrew-tap). Both the CLI and the formula use the version in `package.json`.

```sh
(
  set -e
  cd dist/release
  shasum -a 256 -c checksums.txt
  for archive in worktree-*.gz; do
    gzip -dc "$archive" | cmp - "../${archive%.gz}"
  done
)
```

For a stable release, confirm that the tag is `v` followed by the package version. Upload only the four archives and the checksum file to that GitHub release. Keep the formula from the same build. Rebuilding or recompressing an archive can change its digest.

After the published downloads pass checksum verification, update `Formula/worktree.rb` in the tap with the generated file. Leave other formulae intact. Never point the public tap at a draft or an unpublished tag.

## Verify the Homebrew formula

Before publication, use a disposable Homebrew prefix with a separate home, cache and tap checkout. In the temporary formula only, replace the GitHub download directory with a local `file://` directory containing the four archives. Keep the digests unchanged.

- Install the previous version, then switch the temporary tap to the candidate. Confirm that `brew outdated worktree` reports the update.
- Run `brew fetch --all-platforms --formula zpresende/tap/worktree` to validate all four downloads and their checksums. Run the native checks separately on each target.
- Run `brew upgrade worktree` and `brew test zpresende/tap/worktree`. Check the installed version and run `sh scripts/smoke.sh "$(brew --prefix)/bin/worktree"`.
- Run `brew uninstall worktree`. Verify that the command disappears and existing branches, worktrees, configuration files and command approvals remain intact.
- Test a fresh installation with `brew install zpresende/tap/worktree`. Verify that setup is optional and Git 2.45 or later is available for repository commands. Bun and Node.js are unnecessary on the target machine.

After v1.0.0 ships, the same install, upgrade and uninstall commands will work against the public tap. Worktree never needs a shell alias or a link in `~/.local/bin`.
