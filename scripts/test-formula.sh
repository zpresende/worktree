#!/bin/bash
# This test installs a temporary tap and formula only on a fresh hosted runner.
set -euo pipefail
if [[ ${GITHUB_ACTIONS:-} != true || ${HOSTED_RUNNER:-} != github-hosted ]]; then
  echo 'Run this test in the hosted release workflow.' >&2
  exit 1
fi

stage=$(mktemp -d "$RUNNER_TEMP/worktree-tap.XXXXXXXX")
mkdir "$stage/Formula"
# Keep the release digests and substitute only the download location.
sed -E "s|https://github.com/zpresende/worktree/releases/download/v[0-9.]+/|file://$PWD/dist/release/|g" \
  dist/worktree.rb > "$stage/Formula/worktree.rb"
git -C "$stage" init -q -b main
git -C "$stage" add Formula/worktree.rb
git -C "$stage" -c user.name=Test -c user.email=test@example.com commit -qm 'Test Worktree formula'

pkg=zpresende/worktree-ci/worktree
brew tap zpresende/worktree-ci "$stage"
brew install "$pkg"
brew test "$pkg"
sh scripts/smoke.sh "$(brew --prefix "$pkg")/bin/worktree"
brew uninstall "$pkg"
brew untap zpresende/worktree-ci
