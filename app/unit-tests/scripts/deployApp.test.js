// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/deployApp.test.js

import { describe, test, expect } from "vitest";
import {
  webSyncCommands,
  siteCommitOf,
  parseEnvText,
  blankedSettings,
  blankedSettingsMessage,
  requireHeadersSwitch,
} from "../../../scripts/deploy-app.js";
import { VIDEO_LIST_CACHE_CONTROL } from "../../../scripts/lib/video/videoSiteFiles.mjs";

const LIVE = ["COGNITO_CLIENT_ID=abc123", "", "GOOGLE_DRIVE_CLIENT_ID=drive-client", "GOOGLE_DRIVE_PICKER_API_KEY=live-key-value", ""].join(
  "\n",
);

describe("siteCommitOf", () => {
  const gitSha = "a".repeat(40);
  const wholeApp = { skipDocker: false, skipLambdas: false, skipWeb: false };

  test("is the commit when the whole app goes out from a tree with no changes", () => {
    expect(siteCommitOf({ gitSha, treeChanges: "", flags: wholeApp })).toBe(gitSha);
  });

  test.each([" M web/public/index.html", "?? app/functions/new.js"])("is empty for a tree with a change: %s", (treeChanges) => {
    expect(siteCommitOf({ gitSha, treeChanges, flags: wholeApp })).toBe("");
  });

  test.each(["skipDocker", "skipLambdas", "skipWeb"])("is empty when a part keeps what an earlier deploy left: %s", (skipped) => {
    expect(siteCommitOf({ gitSha, treeChanges: "", flags: { ...wholeApp, [skipped]: true } })).toBe("");
  });
});

describe("requireHeadersSwitch", () => {
  test("stops a deployment whose functions all lack the switch", () => {
    const functions = [
      { name: "ci-x-app-hmrc-vat-return-post", headers: null },
      { name: "ci-x-app-bundle-get", headers: "false" },
    ];
    expect(() => requireHeadersSwitch(functions, "ci-x-app")).toThrow("Run the whole deploy.yml");
  });

  test("lets a deployment with the switch go on, and one with no function", () => {
    const functions = [
      { name: "ci-x-app-hmrc-vat-return-post", headers: "true" },
      { name: "ci-x-app-edge", headers: null },
    ];
    expect(() => requireHeadersSwitch(functions, "ci-x-app")).not.toThrow();
    expect(() => requireHeadersSwitch([], "ci-x-app")).not.toThrow();
  });
});

describe("parseEnvText", () => {
  test("reads each setting by name and skips blank lines and comments", () => {
    const settings = parseEnvText("# note\nA=1\n\nB=\nC=x=y\n");
    expect([...settings]).toEqual([
      ["A", "1"],
      ["B", ""],
      ["C", "x=y"],
    ]);
  });
});

describe("blankedSettings", () => {
  test("names a setting the live file holds and the new file leaves blank", () => {
    const next = "COGNITO_CLIENT_ID=abc123\nGOOGLE_DRIVE_CLIENT_ID=drive-client\nGOOGLE_DRIVE_PICKER_API_KEY=\n";
    expect(blankedSettings(next, LIVE)).toEqual(["GOOGLE_DRIVE_PICKER_API_KEY"]);
  });
  test("names a setting the live file holds and the new file drops", () => {
    const next = "COGNITO_CLIENT_ID=abc123\nGOOGLE_DRIVE_PICKER_API_KEY=k\n";
    expect(blankedSettings(next, LIVE)).toEqual(["GOOGLE_DRIVE_CLIENT_ID"]);
  });
  test("passes a new file that keeps every live setting, with other values", () => {
    const next = "COGNITO_CLIENT_ID=other\nGOOGLE_DRIVE_CLIENT_ID=drive-client\nGOOGLE_DRIVE_PICKER_API_KEY=another-key\nNEW_SETTING=\n";
    expect(blankedSettings(next, LIVE)).toEqual([]);
  });
  test("passes a setting that the live file holds blank too", () => {
    expect(blankedSettings("UET_TAG_ID=\n", "UET_TAG_ID=\n")).toEqual([]);
  });
});

describe("blankedSettingsMessage", () => {
  test("names the setting and the command that supplies the picker key, never the live value", () => {
    const message = blankedSettingsMessage(["GOOGLE_DRIVE_PICKER_API_KEY"], {
      environmentName: "prod",
      runArgs: ["--skip-docker", "--skip-lambdas"],
    });
    expect(message).toContain("GOOGLE_DRIVE_PICKER_API_KEY");
    expect(message).toContain(
      'GOOGLE_DRIVE_PICKER_API_KEY="$(gh variable get GOOGLE_DRIVE_PICKER_API_KEY -R diy-accounting-uk/diya-submit)" npm run deploy:app-prod -- --skip-docker --skip-lambdas',
    );
    expect(message).not.toContain("live-key-value");
  });
  test("names a setting without a known source and asks for it in the run's environment", () => {
    const message = blankedSettingsMessage(["GOOGLE_DRIVE_CLIENT_ID"], { environmentName: "ci" });
    expect(message).toContain("GOOGLE_DRIVE_CLIENT_ID");
    expect(message).toContain("Set GOOGLE_DRIVE_CLIENT_ID in this run's environment");
    expect(message).not.toContain("gh variable get");
  });
});

describe("webSyncCommands", () => {
  test("sends the web root without the two short-lived files, then each with its cache time", () => {
    const [sync, list, filings, ...others] = webSyncCommands("/tmp/web", "the-bucket");
    expect(sync).toMatch(
      /^aws s3 sync \/tmp\/web s3:\/\/the-bucket\/ .*--exclude "videos\/publish\.json" --exclude "diya-gl-filings\.json"/,
    );
    expect(list).toMatch(/^aws s3 cp \/tmp\/web\/videos\/publish\.json s3:\/\/the-bucket\/videos\/publish\.json /);
    expect(list).toContain(`--cache-control ${VIDEO_LIST_CACHE_CONTROL}`);
    expect(filings).toMatch(/^aws s3 cp \/tmp\/web\/diya-gl-filings\.json s3:\/\/the-bucket\/diya-gl-filings\.json /);
    expect(filings).toContain("--content-type application/json --cache-control max-age=300 ");
    expect(others).toEqual([]);
  });
});
