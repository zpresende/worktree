worktree() {
  local _wt_cli=__CLI__ _wt_shell=__SHELL__
  if [ "$_wt_shell" = zsh ]; then emulate -L zsh; fi
  case ${1-} in
    cd) ;;
    setup|shell-init) WORKTREE_SHELL="$_wt_shell" command "$_wt_cli" "$@"; return $? ;;
    *) command "$_wt_cli" "$@"; return $? ;;
  esac

  # Keep stdout attached to the caller for prompts, help, previews and --print-path.
  # Only an approved move writes a destination to descriptor 3.
  local _wt_plan _wt_token _wt_dest _wt_origin _wt_result
  {
    _wt_plan=$(WORKTREE_CD_PLAN=1 WORKTREE_CD_HISTORY="${_worktree_history-}" \
      command "$_wt_cli" "$@" 3>&1 1>&4 4>&-) || return $?
  } 4>&1
  if [ "$_wt_plan" = stay ]; then return 0; fi
  # The token holds two 64-character IDs and a verbosity flag. The final
  # marker keeps command substitution from stripping newlines in a path.
  _wt_token=${_wt_plan%%:*}
  _wt_dest=${_wt_plan#*:}
  _wt_dest=${_wt_dest%:end}
  case $_wt_token in *[!0-9a-f]*|'') _wt_dest='' ;; esac
  case $_wt_dest in *[[:cntrl:]]*) _wt_dest='' ;; esac
  if [ "${#_wt_token}" != 129 ] || [ "${_wt_dest#/}" = "$_wt_dest" ] ||
    [ "$_wt_plan" != "${_wt_token}:${_wt_dest}:end" ]; then
    printf '%s\n' 'Invalid Worktree destination. Run worktree cd again.' >&2
    return 1
  fi
  _wt_origin=$(builtin pwd -P) || return 1
  if builtin cd -- "$_wt_dest" &&
    _wt_result=$(WORKTREE_CD_CONFIRM="$_wt_token" WORKTREE_CD_ORIGIN="$_wt_origin" \
      WORKTREE_CD_HISTORY="${_worktree_history-}" \
      command "$_wt_cli" cd); then
    _worktree_history=$_wt_result
    # Bash exports assignments under set -a. Keep this shell's visits private.
    if [ "$_wt_shell" = bash ]; then builtin export -n _worktree_history; fi
    return 0
  fi
  if [ "$(builtin pwd -P)" != "$_wt_origin" ]; then
    builtin cd -- "$_wt_origin" && [ "$(builtin pwd -P)" = "$_wt_origin" ] ||
      printf '%s\n' 'Could not restore the original directory.' >&2
  fi
  printf '%s\n' 'Could not enter the selected worktree. Run worktree cd again.' >&2
  return 1
}
