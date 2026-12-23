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
