// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/operatorDashboardTables.browser.test.js
// The tables in the objectives' cards of the operator dashboard: in a window narrower than the tables, and the paying subscribers.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { FIXTURE_PAID_SUBSCRIBERS, FIXTURE_SNAPSHOT, fullShapeSnapshot } from "./operatorDashboardFixtures.js";
import { loadDashboard, openTab, readDashboardAssets, routeDashboard } from "./operatorDashboardPage.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

for (const width of [768, 390, 320]) {
  test(`each objective's table scrolls in a named region at ${width} wide, under a heading that stays`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await routeDashboard(page, { assets: readDashboardAssets(), snapshotBody: fullShapeSnapshot() });
    await loadDashboard(page);
    let scrolled = 0;
    for (const tab of await page.locator(".dashboard-tab").evaluateAll((tabs) => tabs.map((button) => button.dataset.tabId))) {
      await openTab(page, tab);
      for (const card of await page.locator("[data-objective-slot] > .objective:visible").all()) {
        const name = await card.locator("h2").evaluate((heading) => heading.firstChild.textContent);
        const regions = card.getByRole("region");
        if ((await regions.count()) === 0) continue;
        await expect(regions.first()).toHaveAccessibleName(name);
        for (const region of await regions.all()) {
          await expect(region, `a table of ${name}`).toHaveAccessibleName(/\w/);
          const cramped = await region
            .locator("th, td")
            .evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.textContent));
          expect(cramped, `words wider than their column in ${name}`).toEqual([]);
          if ((await region.evaluate((node) => node.scrollWidth - node.clientWidth)) === 0) continue;
          await region.focus();
          await page.keyboard.press("ArrowRight");
          await expect.poll(() => region.evaluate((node) => node.scrollLeft), { message: `${name} scrolls by key` }).toBeGreaterThan(0);
          scrolled += 1;
        }
        expect(await card.evaluate((node) => node.scrollWidth - node.clientWidth), `the card of ${name} is still`).toBe(0);
      }
    }
    expect(scrolled).toBeGreaterThan(6);
  });
}

test("lists paying subscribers by channel and bundle under Conversion to paid, or says none are published", async ({ page }) => {
  await routeDashboard(page, {
    assets: readDashboardAssets(),
    snapshotBody: { ...FIXTURE_SNAPSHOT, paidSubscribers: FIXTURE_PAID_SUBSCRIBERS },
  });
  await loadDashboard(page);

  const section = page.locator('.objective[data-objective-id="conversion-to-paid"]');
  await expect(section.locator(".paid-subscribers h3")).toHaveText("Paying subscribers by channel and bundle, 2026-10");
  await expect(section.locator(".paid-subscribers h3")).toHaveAttribute("title", /a twelfth of it for a yearly one/);
  const rows = section.locator("tr.paid-subscribers-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator("td")).toHaveText(["google-ads", "resident-vat", "3", "£27.00", "£324.00", "£108.00"]);
  await expect(section.locator("tr.paid-subscribers-total td")).toHaveText([
    "All channels",
    "All bundles",
    "4",
    "£46.00",
    "£552.00",
    "£108.00",
  ]);

  const [known, unknown] = FIXTURE_PAID_SUBSCRIBERS.rows;
  const unknownInterval = {
    ...FIXTURE_PAID_SUBSCRIBERS,
    rows: [known, { ...unknown, mrrGbp: null, arrGbp: null }],
    totals: { ...FIXTURE_PAID_SUBSCRIBERS.totals, mrrGbp: null, arrGbp: null },
  };
  await routeDashboard(page, { assets: readDashboardAssets(), snapshotBody: { ...FIXTURE_SNAPSHOT, paidSubscribers: unknownInterval } });
  await loadDashboard(page);
  await expect(rows.nth(1).locator("td").nth(3)).toHaveText("not measured");
  await expect(section.locator("tr.paid-subscribers-total td").nth(3)).toHaveText("not measured");

  await routeDashboard(page, { assets: readDashboardAssets() });
  await loadDashboard(page);
  await expect(page.locator('.objective[data-objective-id="conversion-to-paid"] .paid-subscribers')).toContainText(
    "No paying subscribers published yet.",
  );
});
