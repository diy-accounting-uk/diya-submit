#!/bin/bash
# SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
# Copyright (C) 2006-2026 DIY Accounting Limited
#
# The setup script of the claude.ai/code cloud environment "DIY Accounting Submit", which holds the
# diya-submit-cloud-<codename> work repositories (../diya-private/engineering/submit/archive/PLAN_CLOUD_COLLABORATION.md). It is pasted into the
# environment's "Setup script" box; this copy is the record. The same script serves an environment that
# holds diya-spreadsheets-cloud-<codename> work repositories: each section runs for the checkouts it names.
# The environment also sets:
#   BASH_DEFAULT_TIMEOUT_MS=3600000
#   BASH_MAX_TIMEOUT_MS=3600000
#   JAVA_HOME=/opt/jdk25
#   VITEST_MAX_WORKERS=4        (CP1: vitest.config.js reads it; default 50%)
#   PW_BROWSER_WORKERS=2        (CP1: the browser-tests project reads it; default 1)
#   PW_VIDEO=off and PW_TRACE=off (CP1: the browser-tests project drops video and trace)
#   MAVEN_ARGS=-Dmaven.resolver.transport=wagon (Maven's native transport does not trust the VM's proxy certificate)
# Network access: Full.
set -euo pipefail
# Node 24 (package.json engines); /opt/node22/bin precedes /usr/local/bin on PATH
# Node 24.24.0; the sha256 is the one in the release's own signed SHASUMS256.txt
if ! /usr/local/bin/node --version 2>/dev/null | grep -q '^v24'; then
curl -fsSL -o /tmp/node24.tar.xz https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz
echo "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17  /tmp/node24.tar.xz" | sha256sum -c -
tar -xJf /tmp/node24.tar.xz -C /usr/local --strip-components=1
rm -f /tmp/node24.tar.xz
fi
if [ -d /opt/node22/bin ]; then ln -sf /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx /opt/node22/bin/; fi
# JDK 25 (pom.xml target); JAVA_HOME=/opt/jdk25 is set in the environment variables
# Temurin 25.0.5.1+2; the link and the sha256 are the ones Adoptium's API gives for the release
# (https://api.adoptium.net/v3/assets/latest/25/hotspot)
if [ ! -x /opt/jdk25/bin/java ]; then
curl -fsSL -o /tmp/jdk25.tar.gz "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jdk_x64_linux_hotspot_25.0.5.1_2.tar.gz"
echo "760f91b22c3efc9bd1b64ff950598231be82928cc807e30691a0e7a2995a62c0  /tmp/jdk25.tar.gz" | sha256sum -c -
mkdir -p /opt/jdk25
tar -xzf /tmp/jdk25.tar.gz -C /opt/jdk25 --strip-components=1
rm -f /tmp/jdk25.tar.gz
ln -sf /opt/jdk25/bin/* /usr/local/bin/
fi
# age v1.3.2 (the collaborate skill decrypts the AWS credentials handoff with it); the sha256 is the
# one GitHub records for the release asset, and cloud-credentials.yml pins the same release
if ! /usr/local/bin/age --version 2>/dev/null | grep -qx 'v1.3.2'; then
curl -fsSL -o /tmp/age.tar.gz https://github.com/FiloSottile/age/releases/download/v1.3.2/age-v1.3.2-linux-amd64.tar.gz
echo "cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10  /tmp/age.tar.gz" | sha256sum -c -
tar -xzf /tmp/age.tar.gz -C /tmp
install -m 0755 /tmp/age/age /tmp/age/age-keygen /usr/local/bin/
rm -rf /tmp/age /tmp/age.tar.gz
fi
# AWS CLI v2 (scripts/proxy-secrets.sh) and ssh-keygen (the collaborate skill's handoff key);
# the VM image has neither. AWS signs the CLI and publishes no hash: the sha256 is of the 2.44.8 archive
# whose signature is good for the AWS CLI Team key on
# https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html
if ! command -v aws >/dev/null 2>&1; then
curl -fsSL -o /tmp/awscliv2.zip https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.44.8.zip
echo "26bcf80dd4a42ea441b4d0e6a993bc517814e4aa2af56d9b943996148cbeae32  /tmp/awscliv2.zip" | sha256sum -c -
(cd /tmp && unzip -q -o awscliv2.zip && ./aws/install --update)
rm -rf /tmp/aws /tmp/awscliv2.zip
fi
if ! command -v ssh-keygen >/dev/null 2>&1; then
apt-get update -qq && apt-get install -y -qq openssh-client
fi
node --version
java -version
age --version
aws --version
# Maven Central answers a VM's shared address with 429 ("exceeded rate limits"), so Maven reads Google's mirror of it.
# Some dependencies name the same repository as maven-central in their own POM.
mkdir -p "$HOME/.m2"
cat >"$HOME/.m2/settings.xml" <<'XML'
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">
  <mirrors>
    <mirror>
      <id>google-maven-central</id>
      <mirrorOf>central,maven-central</mirrorOf>
      <url>https://maven-central.storage-download.googleapis.com/maven2</url>
    </mirror>
  </mirrors>
</settings>
XML
# Dependencies and the Playwright browser, in each work repository checkout (the script starts in
# /home/user, one level above the checkout). The VM has no AWS credentials yet, so the closed package stays out;
# the collaborate skill says how a worker installs it later.
export DIYA_FRAUD_PREVENTION_HEADERS=false
for d in diya-submit-cloud-*/; do
if [ -f "$d/package-lock.json" ]; then
(cd "$d" && npm ci && (cd mcp && npm ci) && npx playwright install --with-deps chromium chromium-headless-shell)
fi
done
# The Java build's dependencies, so that a gate downloads none. A failure here leaves the gate to fetch them.
for d in diya-submit-cloud-*/ diya-spreadsheets-cloud-*/; do
if [ -f "$d/pom.xml" ]; then
(cd "$d" && ./mvnw -q -C dependency:go-offline) || echo "Maven's dependencies are not complete in $d"
fi
done
# A diya-spreadsheets-cloud-<codename> checkout: the npm test router's calc tier recalculates the workbooks
# with LibreOffice (without it the verdict is PARTIAL), and its browser tier needs the Playwright
# Chromium and its headless shell, at the build the checkout's Playwright names (the VM image holds an
# older build in /opt/pw-browsers). Neither is installed for a submit checkout alone.
for d in diya-spreadsheets-cloud-*/; do
if [ -f "$d/package-lock.json" ]; then
if ! command -v soffice >/dev/null 2>&1; then
apt-get update -qq && apt-get install -y -qq --no-install-recommends libreoffice-calc
fi
soffice --version
(cd "$d" && npm ci && npx playwright install --with-deps chromium chromium-headless-shell)
fi
done
