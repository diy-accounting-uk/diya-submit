#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
# Copyright (C) 2006-2026 DIY Accounting Limited

# @capability OPS-228 Run a cdk deploy under the stall watchdog, with one more try
# - **Use when:** a workflow step runs `cdk deploy`, or a deploy must not hold a job until its limit when it hangs.
# - **Does:** cdk-deploy-watched.sh runs the command after `--` in its own process group, with stack-stall-watchdog.mjs beside it. When the watchdog stops the command, the script waits up to 15 minutes until CloudFormation lists no stack of the deploy in progress. Then it runs the command once more. It ends with the exit code of the last try. A command that fails by itself gets no second try.
# - **Run:** `../scripts/ci/cdk-deploy-watched.sh --stacks "<name> <name>" --regions "eu-west-2 us-east-1" -- npx cdk deploy <name> <name>`, from a folder that holds a cdk.json
# - **Entry:** `scripts/ci/cdk-deploy-watched.sh`
# - **Files:** scripts/ci/cdk-deploy-watched.sh, scripts/ci/deploy-stacks.mjs, scripts/ci/stack-stall-watchdog.mjs, app/unit-tests/scripts/cdkDeployWatched.test.js, app/unit-tests/workflowStepLimits.test.js
# - **Keywords:** cdk deploy, retry, second try, stall, hang, process group, stack in progress, settle
# - **Related:** OPS-148, OPS-08
# @end-capability

set -euo pipefail

usage() {
  echo 'Usage: cdk-deploy-watched.sh --stacks "<names>" --regions "<regions>" -- <cdk deploy command>' >&2
  exit 2
}

STACKS=""
REGIONS=""
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
  case "$1" in
    --stacks) STACKS="${2:-}" ;;
    --regions) REGIONS="${2:-}" ;;
    *) usage ;;
  esac
  shift 2 || usage
done
if [ "$#" -lt 2 ] || [ -z "$STACKS" ] || [ -z "$REGIONS" ]; then usage; fi
shift

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STALL_MARKER="${RUNNER_TEMP:?}/stack-stall-marker"
SETTLE_POLL_SECONDS=30
SETTLE_POLLS=30

# cdk also deploys the stacks that the named ones depend on, unless it has --exclusively.
DEPLOY_STACKS=(--stacks "$STACKS" --assembly "$(jq -er .output cdk.json)")
for ARGUMENT in "$@"; do
  if [ "$ARGUMENT" = "--exclusively" ]; then DEPLOY_STACKS=(--stacks "$STACKS"); fi
done

# The deploy runs in its own process group so the watchdog can stop all of it.
deploy() {
  rm -f "$STALL_MARKER"
  local started_at
  started_at=$(date +%s%3N)
  setsid "$@" &
  local cdk_pid=$!
  node "$SCRIPT_DIR/stack-stall-watchdog.mjs" "${DEPLOY_STACKS[@]}" \
    --regions "$REGIONS" --started-at "$started_at" --kill-group "$cdk_pid" --marker "$STALL_MARKER" &
  local watchdog_pid=$!
  local cdk_exit=0
  wait "$cdk_pid" || cdk_exit=$?
  kill "$watchdog_pid" 2>/dev/null || true
  wait "$watchdog_pid" 2>/dev/null || true
  # A stopped cdk can still exit 0.
  if [ -s "$STALL_MARKER" ] && [ "$cdk_exit" -eq 0 ]; then cdk_exit=1; fi
  return "$cdk_exit"
}

stacks_in_progress() {
  local region in_progress
  for region in $REGIONS; do
    in_progress=$(aws cloudformation list-stacks --region "$region" \
      --stack-status-filter CREATE_IN_PROGRESS ROLLBACK_IN_PROGRESS DELETE_IN_PROGRESS UPDATE_IN_PROGRESS \
        UPDATE_COMPLETE_CLEANUP_IN_PROGRESS UPDATE_ROLLBACK_IN_PROGRESS UPDATE_ROLLBACK_COMPLETE_CLEANUP_IN_PROGRESS \
      --query "StackSummaries[].StackName" --output text) || return 1
    tr '\t' '\n' <<< "$in_progress" | grep -xF -f <(printf '%s\n' "$1") | sed "s/\$/ ($region)/" || true
  done
}

# CloudFormation refuses a deploy of a stack that is still changing.
wait_until_settled() {
  local stacks changing poll
  stacks=$(node "$SCRIPT_DIR/deploy-stacks.mjs" "${DEPLOY_STACKS[@]}")
  for ((poll = 0; poll <= SETTLE_POLLS; poll++)); do
    changing=$(stacks_in_progress "$stacks")
    if [ -z "$changing" ]; then return; fi
    sleep "$SETTLE_POLL_SECONDS"
  done
  echo "::error::Still changing 15 minutes after the stopped deploy, so there is no second try: ${changing//$'\n'/, }"
  exit 1
}

DEPLOY_EXIT=0
deploy "$@" || DEPLOY_EXIT=$?
if [ -s "$STALL_MARKER" ]; then
  echo "::warning::cdk deploy stopped by the stall watchdog; one more try follows when its stacks have settled"
  wait_until_settled
  DEPLOY_EXIT=0
  deploy "$@" || DEPLOY_EXIT=$?
  if [ -s "$STALL_MARKER" ]; then
    echo "::error::cdk deploy stopped by the stall watchdog on its second try"
    cat "$STALL_MARKER"
  fi
fi
exit "$DEPLOY_EXIT"
