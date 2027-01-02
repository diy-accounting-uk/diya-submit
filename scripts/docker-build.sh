#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
# Copyright (C) 2006-2026 DIY Accounting Limited

# scripts/docker-build.sh
#
# Builds the Lambda image. With DIYA_FRAUD_PREVENTION_HEADERS=true the build takes the closed package, and the
# token that reads it is a build secret, which no layer and no build argument holds. An image with the package
# never goes to a build cache or an artifact that others can read, so no caller adds --cache-to.
#
# usage: scripts/docker-build.sh <options of docker buildx build, without -f and the context>

set -euo pipefail

switch="${DIYA_FRAUD_PREVENTION_HEADERS:-false}"
secret_directory=$(mktemp -d)
trap 'rm -rf "$secret_directory"' EXIT
secret=()
if [ "$switch" = "true" ]; then
  node scripts/closed-install.mjs --npmrc "$secret_directory/npmrc"
  secret=(--secret "id=closed-package-npmrc,src=$secret_directory/npmrc")
fi
docker buildx build --build-arg "DIYA_FRAUD_PREVENTION_HEADERS=$switch" ${secret[@]+"${secret[@]}"} "$@" -f Dockerfile .
