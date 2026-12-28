#!/bin/bash
# SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
# Copyright (C) 2006-2026 DIY Accounting Limited

# Prints the live work of every DIY Accounting checkout: uncommitted files, commits not on origin,
# worktrees, open pull requests, workflow runs that have not ended, and the state of the handover
# file. A quiet repository gets one line. A read that fails prints UNKNOWN, never quiet. Read-only.
#
#   .claude/skills/compact-ready/gather.sh
#
# Bash 3.2 (macOS): no associative arrays, no mapfile.

set -u

submit=$(cd "$(dirname "$0")/../../.." && pwd)
workspace=$(dirname "$submit")
private="$workspace/diya-private"
handover="$private/sessions/HANDOVER_SUBMIT.md"
repos="submit spreadsheets private www root ledger"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

bounded() { perl -e 'alarm shift; exec @ARGV' "$@"; }

worktrees() { # repository folder -> one line for each worktree with its branch, tip and what is not safe
  git -C "$1" worktree list --porcelain | awk '/^worktree /{print substr($0, 10)}' | while read -r tree; do
    branch=$(git -C "$tree" rev-parse --abbrev-ref HEAD 2>/dev/null) || continue
    dirty=$(git -C "$tree" status --short | wc -l | tr -d ' ')
    ahead=""
    if [ "$branch" != HEAD ]; then
      if git -C "$tree" show-ref --verify -q "refs/remotes/origin/$branch"; then
        count=$(git -C "$tree" rev-list --count "origin/$branch..HEAD")
        [ "$count" = 0 ] || ahead=", $count commits not on origin"
      else
        ahead=", branch not on origin"
      fi
    fi
    if [ "$dirty" = 0 ] && [ -z "$ahead" ]; then
      [ "$branch" = main ] && continue
      [ "$branch" = HEAD ] && git -C "$tree" merge-base --is-ancestor HEAD origin/main && continue
    fi
    echo "- worktree $tree: $branch at $(git -C "$tree" rev-parse --short=9 HEAD), $dirty uncommitted$ahead"
    [ "$dirty" = 0 ] || git -C "$tree" status --short | head -10 | sed 's/^/    /'
  done
}

read_repo() { # short name
  dir="$workspace/$1.diyaccounting.co.uk"
  slug="diy-accounting-uk/$1.diyaccounting.co.uk"
  [ -d "$dir" ] || { echo "- UNKNOWN: no checkout at $dir"; return; }
  worktrees "$dir"
  bounded 20 gh pr list -R "$slug" --state open --json number,headRefName,mergeStateStatus \
    --jq '.[]|"- pull request #\(.number) \(.headRefName): \(.mergeStateStatus)"' 2>/dev/null || echo "- UNKNOWN: the pull requests were not read"
  bounded 20 gh run list -R "$slug" --limit 30 --json workflowName,status,headBranch,databaseId,createdAt \
    --jq '.[]|select(.status!="completed")|"- run \(.databaseId) \(.workflowName) on \(.headBranch): \(.status) since \(.createdAt)"' 2>/dev/null || echo "- UNKNOWN: the runs were not read"
}

for repo in $repos; do read_repo "$repo" >"$out/$repo" 2>&1 & done
wait

quiet=""
for repo in $repos; do
  if [ -s "$out/$repo" ]; then echo "## $repo"; cat "$out/$repo"; else quiet="$quiet $repo"; fi
done
[ -z "$quiet" ] || echo "Quiet:$quiet"

echo "## Handover file"
if [ ! -f "$handover" ]; then
  echo "- none at $handover"
else
  minutes=$((($(date +%s) - $(stat -f %m "$handover" 2>/dev/null || stat -c %Y "$handover")) / 60))
  state="committed and pushed"
  [ -z "$(git -C "$private" status --short -- "$handover")" ] || state="NOT COMMITTED"
  if [ "$state" != "NOT COMMITTED" ] && [ -n "$(git -C "$private" log --oneline origin/main..HEAD -- "$handover")" ]; then state="NOT PUSHED"; fi
  echo "- $handover: changed $minutes minutes ago, $state"
fi
