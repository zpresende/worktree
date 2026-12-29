#!/bin/sh
# Run a native binary by absolute path in a disposable repository. No Bun needed.
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/worktree-smoke.XXXXXXXX")
scratch=$(cd "$scratch" && pwd -P)
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
case ${1:-} in
  "") cli="$root/dist/worktree" ;;
  --release|--archive)
    case $(uname -sm) in
      "Darwin arm64") target=darwin-arm64 ;;
      "Darwin x86_64") target=darwin-x64 ;;
      "Linux aarch64"|"Linux arm64") target=linux-arm64 ;;
      "Linux x86_64") target=linux-x64 ;;
      *) echo "Unsupported platform: $(uname -sm)" >&2; exit 1 ;;
    esac
    if [ "$1" = --archive ]; then
      cli="$scratch/worktree"
      gzip -dc "$root/dist/release/worktree-$target.gz" > "$cli"
      chmod 755 "$cli"
      case "$target" in darwin-*) codesign --verify --strict "$cli" ;; esac
      expected=$(sed -n 's/^  version "\(.*\)"$/\1/p' "$root/dist/worktree.rb")
      test -n "$expected" && test "$("$cli" --version)" = "$expected" || {
        echo "Unexpected release version for $target" >&2
        exit 1
      }
    else
      cli="$root/dist/worktree-$target"
    fi
    ;;
  /*) cli=$1 ;;
  *) cli="$PWD/$1" ;;
esac
test -x "$cli" || { echo "Missing executable: $cli" >&2; exit 1; }
mkdir "$scratch/home" "$scratch/Málaga's shop"
cd "$scratch/Málaga's shop"
# Ignore the invoking checkout, editor, Git settings and credentials.
env -i HOME="$scratch/home" PATH="$PATH" LANG=C GIT_CONFIG_NOSYSTEM=1 \
  GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.com \
  GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.com \
  GIT_ALLOW_PROTOCOL=file /bin/sh -eu -s "$cli" <<'STEPS'
cli=$1
uname -sm
git --version
"$cli" --version
git init -qb main
echo '{"openInEditor":false,"baseBranch":"main"}' > .worktree.json
git add .worktree.json
git commit -qm initial
"$cli" config
"$cli" setup --no-open
git init -q --bare -b main "$HOME/origin"
git remote add origin "$HOME/origin"
git push -q origin main
# Exercise fetch --porcelain, including an already up-to-date remote ref.
tree=$("$cli" new feature "Add search" --base origin/main --fetch --print-path)
test -d "$tree"
test "$("$cli" open feature/add-search --print-path)" = "$tree"
test "$("$cli" cd feature/add-search --print-path)" = "$tree"
/bin/bash --noprofile --norc -eu -c '
  start=$PWD
  init=$("$1" shell-init bash)
  eval "$init"
  declare -F worktree >/dev/null
  worktree cd feature/add-search
  test "$PWD" = "$2"
  worktree cd -
  test "$PWD" = "$start"
' smoke "$cli" "$tree"
echo incoming > incoming
git add incoming
git commit -qm incoming
"$cli" sync feature/add-search --no-open
test -f "$tree/incoming"
(cd "$tree" && echo change > change && "$cli" commit -a "Add search")
test "$(git -C "$tree" log -1 --format=%s)" = "feat: Add search"
"$cli" remove -ky feature/add-search
test ! -e "$tree"
"$cli" add feature/add-search --no-open --no-fetch
test -f "$tree/change"
"$cli" remove -ky feature/add-search
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
echo "Smoke test passed for $cli"
STEPS
