// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/marketingPictures.browser.test.js
// The wait of scripts/build-marketing-site.mjs for what a script puts on a pictured page after it loads.

import { test, expect } from "@playwright/test";

import { waitForContent } from "../../scripts/build-marketing-site.mjs";

const PAGE = "https://submit.example.test/form.html";
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="28"><rect width="48" height="28" fill="green"/></svg>';
const EXAMPLE = { what: "the example spreadsheet", selector: "#example" };

/** Opens a page whose script adds a lazy image, far below the screen, after addedMs; the image's file answers after answeredMs. */
async function openPageWithLateImage(page, { addedMs = 0, answeredMs = 0, status = 200 }) {
  await page.route("https://submit.example.test/**", async (route) => {
    if (route.request().url() === PAGE) {
      const script = `setTimeout(() => document.body.insertAdjacentHTML("beforeend", '<img id="example" loading="lazy" alt="Example" src="example.svg" width="48" height="28">'), ${addedMs})`;
      await route.fulfill({ contentType: "text/html", body: `<body><div style="height:9000px"></div><script>${script}</script></body>` });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, answeredMs));
    await route.fulfill({ status, contentType: "image/svg+xml", body: status === 200 ? PICTURE : "" });
  });
  await page.goto(PAGE, { waitUntil: "domcontentloaded" });
}

test.describe("the wait for a pictured page's late content", () => {
  test("ends when the image that a script added has loaded", async ({ page }) => {
    await openPageWithLateImage(page, { addedMs: 700, answeredMs: 700 });
    await waitForContent(page, [EXAMPLE]);
    expect(await page.locator("#example").evaluate((image) => image.complete && image.naturalWidth)).toBe(48);
  });

  test("fails with the name of an element that does not show", async ({ page }) => {
    await openPageWithLateImage(page, { addedMs: 60000 });
    await expect(waitForContent(page, [EXAMPLE], { timeoutMs: 300 })).rejects.toThrow(
      `${PAGE}: the example spreadsheet (#example) was not visible after 300 ms`,
    );
  });

  test("fails with the name of an image whose file does not load", async ({ page }) => {
    await openPageWithLateImage(page, { status: 404 });
    await expect(waitForContent(page, [EXAMPLE], { timeoutMs: 1000 })).rejects.toThrow(
      "the example spreadsheet (#example) was not loaded after 1000 ms",
    );
  });

  test("waits for a message to go", async ({ page }) => {
    await page.setContent(
      '<p id="toast" class="is-visible">Loaded</p><script>setTimeout(() => (document.getElementById("toast").className = ""), 700)</script>',
    );
    const messageGone = { what: "the end of the message", selector: "#toast.is-visible", state: "hidden" };
    await expect(waitForContent(page, [messageGone], { timeoutMs: 200 })).rejects.toThrow("the end of the message (#toast.is-visible)");
    await waitForContent(page, [messageGone]);
    await expect(page.locator("#toast")).not.toHaveClass(/is-visible/);
  });
});
