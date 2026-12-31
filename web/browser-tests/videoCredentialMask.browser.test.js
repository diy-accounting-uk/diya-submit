// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoCredentialMask.browser.test.js
// The recorder's mask, drawn by a browser: a picture of a sign-in page is the same whichever address is typed, so no
// picture of a recording tells the address.

import { test, expect } from "@playwright/test";
import { installCredentialFieldMask } from "../../scripts/lib/video/journey.js";

const APP = "http://localhost:3000";
const IDENTITY_PROVIDER = "http://identity.localhost:3000";
// Two made-up addresses of one length, with letters of other widths and heights.
const ADDRESSES = ["willow.mm@example.com", "till.jiji.f@example.org"].map((address) => address.padStart(24, "a"));

const signInPage = (address) => `<!doctype html><html lang="en"><body style="font: 24px Arial, sans-serif">
  <h1>Enter your email address</h1>
  <label for="email">Email address</label>
  <input id="email" name="email" type="email" spellcheck="false" autocomplete="email" style="font: inherit; width: 30em" />
  <p id="notice"></p>
  <button type="button" onclick="document.getElementById('notice').textContent = 'We sent a code to ' + '${address}'">Continue</button>
</body></html>`;

// The pictures of the page before, during and after the typing of an address, and once the page prints it back.
async function picturesOf(browser, address, origin, { masked }) {
  const page = await browser.newPage({ viewport: { width: 900, height: 400 } });
  if (masked) await installCredentialFieldMask(page, APP);
  await page.route(`${origin}/**`, (route) => route.fulfill({ contentType: "text/html", body: signInPage(address) }));
  await page.goto(`${origin}/enter-email`);
  const pictures = [];
  const take = async () => pictures.push((await page.screenshot()).toString("base64"));
  await take();
  await page.locator("#email").focus();
  for (const character of address) {
    await page.keyboard.type(character);
    await take();
  }
  await page.locator("button").click();
  await expect(page.locator("#notice")).toContainText(address);
  await take();
  await page.close();
  return pictures;
}

const sameAt = ([first, second]) => first.map((picture, index) => picture === second[index]);

test.describe("the recorder's credential mask", () => {
  test("gives the same pictures for any address on a sign-in page of another site", async ({ browser }) => {
    const pictures = [];
    for (const address of ADDRESSES) pictures.push(await picturesOf(browser, address, IDENTITY_PROVIDER, { masked: true }));
    expect(pictures[0]).toHaveLength(26);
    expect(sameAt(pictures)).toEqual(pictures[0].map(() => true));
  });

  test("the pictures differ without the mask, so the comparison can tell", async ({ browser }) => {
    const pictures = [];
    for (const address of ADDRESSES) pictures.push(await picturesOf(browser, address, IDENTITY_PROVIDER, { masked: false }));
    expect(sameAt(pictures).slice(-10)).toEqual(Array(10).fill(false));
  });

  test("leaves an address readable on the site's own pages", async ({ browser }) => {
    const plain = await picturesOf(browser, ADDRESSES[0], APP, { masked: false });
    const own = await picturesOf(browser, ADDRESSES[0], APP, { masked: true });
    expect(sameAt([plain, own])).toEqual(plain.map(() => true));
  });
});
