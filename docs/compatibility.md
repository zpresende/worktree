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
2. Place the matching release artifact in `dist/` on a machine without Bun and run `sh scripts/smoke.sh --release`. To test a downloaded executable elsewhere, pass its path instead of `--release`. The smoke test uses only local Git transport and a temporary home and repository. It checks all ten commands, including a real fetch, fast-forward, commit, removal, checkout and round trip between directories in Bash.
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

After updating the public tap, verify installation using the [Homebrew instructions](installation.md#homebrew). Worktree never needs a shell alias or a link in `~/.local/bin`.

## GitHub Actions

| Trigger                                                 | Checks                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Branch push or pull request                             | Linux x64 and ARM64, plus Linux x64 with checksum-pinned Git 2.45.0           |
| Tuesday at 04:23 UTC or **Actions → CI → Run workflow** | All Linux checks plus Apple Silicon and Intel macOS                           |
| **Actions → Release → Run workflow** or a release tag   | All five platform checks, four native archive tests and Homebrew installation |

[CI](../.github/workflows/ci.yml) cancels superseded runs for the same event and ref. A branch push cannot cancel a manual Mac check. The [release workflow](../.github/workflows/release.yml) runs its Linux checks first and requests each Mac once. Tag releases are serialized.

### Release permissions

Restrict creation, modification and deletion of `v*` tags to trusted maintainers. Only the release publication job requests `contents: write`. The [macOS retry workflow](../.github/workflows/retry-macos.yml) uses `checks: read` and `actions: write` to inspect annotations and request one retry. It never checks out code or downloads artifacts. GitHub Actions never writes to the shared tap. The maintainer who [updates the tap locally](#update-the-tap-locally) needs push access to `zpresende/homebrew-tap`. No GitHub App or tap credentials are needed in Actions.

### Dry run

Select **Actions → Release → Run workflow** and choose a branch with a matching package version and changelog entry. A manual run against a tag also validates the tag. Manual runs stop after the native tests. They cannot publish a release or produce the separate formula artifact for the tap.

The Apple Silicon job runs the full suite, builds all four archives, tests its native archive and verifies the generated formula using local downloads before uploading the build. Linux and Intel macOS test their native archives before any Bun setup. The same Intel job then runs the full suite. Inspect the run's `worktree-release-*` artifact for the archives, checksums, release notes and formula. Validate macOS 13 and real desktop editors separately from the hosted matrix.

### Publish a stable release

1. Set the version in `package.json` and move the release notes into the newest linked version section in `CHANGELOG.md`. Follow the existing heading format and include at least one bullet. Merge the changes into `main` and run the rehearsal.
2. Confirm you are on the tested commit with a clean working tree. Create the annotated tag from the package version. **Pushing this tag publishes the release** once validation succeeds.

   ```sh
   tag=$(bun -e 'console.log("v" + (await Bun.file("package.json").json()).version)') &&
     git tag -a "$tag" -m "Worktree $tag" &&
     git push origin "refs/tags/$tag"
   ```

3. Wait for **Verify published downloads and prepare the Homebrew formula** to succeed. The workflow rechecks the tag before publishing, downloads the published assets and compares them byte for byte with the tested build. It verifies the checksums and formula version, then saves the tested `worktree.rb` as a separate Actions artifact for 30 days.

### Update the tap locally

Open the successful **Release** run for the pushed tag. Its summary links to the verified formula and provides a `gh run download` command with the exact run ID and artifact name. Run that command in a fresh directory. It creates a folder such as `homebrew-v1.0.0`. Use the formula from this run even if you have a local build of the same version. Rebuilding can change the checksums.

From the same directory, prepare a clean checkout of the shared tap. Set `tag` to the published tag, including the leading `v`, if you opened a new shell.

```sh
test -n "$tag" && test -f "homebrew-$tag/worktree.rb" &&
  gh repo clone zpresende/homebrew-tap tap -- --branch main --single-branch &&
  test ! -L tap/Formula && test ! -L tap/Formula/worktree.rb &&
  cp "homebrew-$tag/worktree.rb" tap/Formula/worktree.rb &&
  git -C tap add -- Formula/worktree.rb &&
  git -C tap diff --cached -- Formula/worktree.rb
```

Check the version, all four download URLs and their SHA-256 values against the published `checksums.txt`. If the tap already contains the identical formula, you're done. Stop if the existing version is newer, the same version has different contents or any unrelated files would be included. Leave the Codex Router formula untouched.

Check the author with `git -C tap var GIT_AUTHOR_IDENT`. A fresh clone uses your default Git identity unless you configure it locally. Once the author and diff look right, publish the formula.

```sh
git -C tap commit -m "Publish Worktree $tag" -- Formula/worktree.rb &&
  git -C tap push origin HEAD:main
```

### Recovery

The retry workflow acts only on a failed first attempt where every unsuccessful, non-skipped job was a Mac that never received a runner, executed zero steps and has GitHub's runner acquisition error. It retries the affected job or jobs and their dependents once. A capacity warning alone is insufficient. Test failures, execution timeouts, manual cancellations and later attempts require review. Check the original run before requesting another attempt.

If download verification or formula upload fails after publication, correct the cause and choose **Re-run failed jobs** on the original release run while its build artifact is available (up to 30 days). Use the successful attempt's summary. Never move a published tag to retry verification.

### Manual release during a runner outage

Use this procedure only when a maintainer approves manual publication for a specific tag after confirming a runner shortage. Stop for any failing test, incomplete native coverage, mismatched digest or existing release or draft.

1. Let the single retry finish or cancel the pending release and confirm it has stopped. Check for a queued retry and cancel it too. Set `tag` to the intended version including the leading `v`. Confirm the remote annotated tag resolves to the intended commit on `main`. Keep the tag in place.
2. Keep the notes, formula and archives from one build together. Choose one source.

   - **Existing build.** Select a trusted Release run for that exact commit. Verify the run ID, commit, artifact ID and SHA-256 digest on GitHub. Download its `worktree-release-*` ZIP, verify the ZIP against that digest and extract it into an empty directory.
   - **Local build.** If packaging never started, use a clean, disposable Mac checkout at the verified tag. Run `bun install --frozen-lockfile --ignore-scripts`, [package and verify the release](#package-and-verify-a-release) and run `bun scripts/release-notes.ts "$tag" > dist/notes.md`. Use `dist/` as the build directory. This new build needs fresh native archive and Homebrew tests.

3. Check all four archive hashes against `release/checksums.txt`. Compare `notes.md` with `bun scripts/release-notes.ts "$tag"` from the tagged checkout. Check the formula version, URLs and hashes. Confirm the full platform suites passed for the commit and the four native tests passed for these exact archives. For missing checks, use a clean checkout on each affected architecture, install the locked dependencies, run `bun run test:platform`, copy the build into `dist/` and run `sh scripts/smoke.sh --archive`. Complete any missing [Homebrew tests](#verify-the-homebrew-formula) in a disposable prefix. Record the results.
4. From the build directory, create a draft. Inspect its five asset names, sizes and SHA-256 digests against the local files, including the checksum file itself.

   ```sh
   repo=zpresende/worktree
   gh release create "$tag" --repo "$repo" --verify-tag --draft \
     --title "Worktree $tag" --notes-file notes.md release/checksums.txt release/worktree-*.gz
   gh release view "$tag" --repo "$repo" --json assets,isDraft,tagName
   shasum -a 256 release/checksums.txt release/worktree-*.gz
   ```

5. After verifying the draft and rechecking the remote tag, publish and verify the downloads.

   ```sh
   gh release edit "$tag" --repo "$repo" --draft=false --latest &&
     gh release download "$tag" --repo "$repo" --dir published &&
     diff -qr release published &&
     (cd published && shasum -a 256 -c checksums.txt)
   ```

6. Only after every comparison passes, [update the tap locally](#update-the-tap-locally) using the build's `worktree.rb` in place of the separate formula artifact. Record the release URL and tap commit. Do not rerun the publishing workflow after a manual release.

If the tap push is rejected, repeat the local review from a fresh clone of the latest tap. Keep the verified formula and the GitHub release intact. Never force-push the shared tap.
