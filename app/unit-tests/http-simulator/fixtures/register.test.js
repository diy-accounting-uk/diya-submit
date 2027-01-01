// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/http-simulator/fixtures/register.test.js

import { afterEach, describe, test, expect, vi } from "vitest";
import { accountsDueNineMonthsAfter } from "../../../../web/public/lib/accounting-reference-period.js";
import {
  addDays,
  registerCompanies,
  registerDates,
  confirmationStatementDates,
  REGISTER_COMPANY_NUMBERS,
  NOT_HELD_COMPANY_NUMBER,
  TEST_EMAIL_DOMAIN,
} from "@app/http-simulator/fixtures/register.js";

const TEST_LOOKING = [
  /EXAMPLE/i,
  /SIMULATOR/i,
  /DIRECTORCO/i,
  /MISSED YEAR/i,
  /DIY ACCOUNTING/i,
  /\b06846849\b/,
  /\b(Example|Test|Simulator|Validation|While) (Street|Road)\b/i,
  /@example\.(com|org|net)\b/i,
  /\.example\b/i,
  /\b209\d-\d\d-\d\d\b/,
  /\b(99999999|09999999|12345678|11111111|87654321|01234567|00000000|42942942|SC000000|NI000000|SC765432)\b/,
];

describe("simulator register", () => {
  const companies = registerCompanies(new Date("2026-11-22T12:00:00Z"));

  test("holds none of the values that read as test data", () => {
    const text = JSON.stringify(companies);
    for (const pattern of TEST_LOOKING) expect(text, String(pattern)).not.toMatch(pattern);
    for (const company of companies) expect(company.name).not.toMatch(/\bTEST\b/i);
  });

  test("uses only numbers Companies House does not issue, and not the number it holds nothing for", () => {
    expect(REGISTER_COMPANY_NUMBERS).toEqual([
      "00000001",
      "00000002",
      "00000003",
      "00000004",
      "00000005",
      "00000006",
      "00000007",
      "00000008",
      "00000009",
      "00000010",
      "00000013",
      "SC000001",
      "NI000001",
    ]);
    expect(REGISTER_COMPANY_NUMBERS).not.toContain(NOT_HELD_COMPANY_NUMBER);
  });

  test("gives every email address at the test domain and every postcode a valid form", () => {
    for (const company of companies) {
      expect(company.email ?? `x@${TEST_EMAIL_DOMAIN}`, company.number).toMatch(new RegExp(`@${TEST_EMAIL_DOMAIN.replace(/\./g, "\\.")}$`));
      expect(company.address.postalCode, company.number).toMatch(/^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/);
      for (const person of [...company.officers, ...company.pscs.filter((psc) => psc.email)]) {
        expect(person.email, company.number).toMatch(new RegExp(`@${TEST_EMAIL_DOMAIN.replace(/\./g, "\\.")}$`));
      }
    }
  });

  test("computes the accounting dates from the day, with a 31 March year end and accounts due nine months later", () => {
    expect(registerDates(new Date("2026-11-22T12:00:00Z"))).toEqual(
      expect.objectContaining({
        next: { start: "2025-04-01", end: "2026-03-31", due: "2026-12-31" },
        filed: expect.objectContaining({ start: "2024-04-01", end: "2025-03-31", due: "2025-12-31" }),
      }),
    );
    expect(registerDates(new Date("2026-05-01T12:00:00Z")).next.end).toBe("2025-03-31");
    expect(registerDates(new Date("2026-07-01T12:00:00Z")).next.end).toBe("2026-03-31");
  });

  test("makes a confirmation statement up to the next anniversary of incorporation, or to the last one when it is due now", () => {
    const today = new Date("2026-11-22T12:00:00Z");
    expect(confirmationStatementDates("2009-04-16", "next", today)).toEqual({
      madeUpTo: "2027-04-16",
      due: "2027-04-30",
      lastMadeUpTo: "2026-04-16",
    });
    expect(confirmationStatementDates("2011-09-21", "due", today)).toEqual({
      madeUpTo: "2026-09-21",
      due: "2026-10-05",
      lastMadeUpTo: "2025-09-21",
    });
  });

  test("a person who holds shares in their own name has the band of shares that holds their part of the whole", () => {
    const checked = [];
    for (const company of companies) {
      for (const psc of company.pscs) {
        const holding = company.shareholdings?.find(({ shareholders }) =>
          shareholders.some(
            ({ surname, forename }) => `${forename} ${surname}`.toLowerCase() === `${psc.forename} ${psc.surname}`.toLowerCase(),
          ),
        );
        if (!holding) continue;
        const percent = (Number(holding.numberHeld) / Number(company.capital.totalNumberOfIssuedShares)) * 100;
        const [, above, upTo] = psc.naturesOfControl.join(" ").match(/ownership-of-shares-(\d+)-to-(\d+)-percent/);
        const who = `${company.number} ${psc.surname}`;
        expect(percent, who).toBeGreaterThan(Number(above));
        expect(percent, who).toBeLessThanOrEqual(Number(upTo));
        checked.push(who);
      }
    }
    expect(checked).toEqual(["00000001 Bramwell", "00000001 Tennant", "00000004 Bramwell", "00000004 Tennant"]);
  });

  test("every company's share classes state the rights attached to them, not only the class's name", () => {
    for (const company of registerCompanies()) {
      for (const share of company.capital?.shares ?? []) {
        expect(share.prescribedParticulars, company.number).toMatch(/vote/i);
      }
    }
  });
});

describe.each(["2026-12-31", "2027-01-01", "2027-03-31", "2027-04-01", "2027-06-30", "2027-07-01"])("the register on %s", (day) => {
  const today = new Date(`${day}T12:00:00Z`);
  const companies = registerCompanies(today);

  afterEach(() => vi.useRealTimers());

  async function simulatorOnTheDay() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(today);
    vi.resetModules();
    const { accountingReferenceDateRejection } = await import("@app/http-simulator/scenarios/accounting-reference-date.js");
    const { companyNames, getCompany, LATE_FIRST_ACCOUNTS_COMPANY_NUMBER } = await import("@app/http-simulator/scenarios/companies.js");
    const { getFilingHistory } = await import("@app/http-simulator/scenarios/filing-history.js");
    return { accountingReferenceDateRejection, companyNames, getCompany, getFilingHistory, LATE_FIRST_ACCOUNTS_COMPANY_NUMBER };
  }

  test("the simulator accepts a change of the accounting reference date of 00000009, and its accounts are not overdue", async () => {
    const { accountingReferenceDateRejection, getCompany } = await simulatorOnTheDay();
    const { next_accounts: next, last_accounts: last } = getCompany("00000009").accounts;
    const change = { currentPeriodEnd: next.period_end_on, change: "SHORTEN", newPeriodEnd: addDays(next.period_end_on, -31) };
    expect(accountingReferenceDateRejection("00000009", change)).toBeNull();
    expect(next).toMatchObject({ overdue: false, due_on: accountsDueNineMonthsAfter(next.period_end_on) });
    expect(next.period_start_on).toBe(addDays(last.period_end_on, 1));
  });

  test("the filing history of 00000009 holds its last accounts, filed after their year end and by their due date", async () => {
    const { getCompany, getFilingHistory } = await simulatorOnTheDay();
    const madeUpTo = getCompany("00000009").accounts.last_accounts.made_up_to;
    const [filing] = getFilingHistory("00000009").items;
    expect(filing.description_values.made_up_date).toBe(madeUpTo);
    expect(filing.transaction_id).toBe(`SIMTX00000009AA${madeUpTo.slice(0, 4)}`);
    expect(filing.date > madeUpTo && filing.date <= accountsDueNineMonthsAfter(madeUpTo) && filing.date <= day).toBe(true);
  });

  test("the simulator marks each company's accounts and confirmation statement overdue exactly when their due date has passed", async () => {
    const { companyNames, getCompany, LATE_FIRST_ACCOUNTS_COMPANY_NUMBER } = await simulatorOnTheDay();
    const numbers = companyNames().map(({ number }) => number);
    expect(numbers).toEqual(expect.arrayContaining([...REGISTER_COMPANY_NUMBERS, LATE_FIRST_ACCOUNTS_COMPANY_NUMBER]));
    for (const number of numbers) {
      const { accounts, confirmation_statement: statement } = getCompany(number);
      expect(accounts.next_accounts.overdue, `${number} accounts`).toBe(accounts.next_accounts.due_on < day);
      expect(statement.overdue, `${number} confirmation statement`).toBe(statement.next_due < day);
    }
  });

  test("every other company has an ended period to file, on the register's own dates", () => {
    const { next, filed } = registerDates(today);
    expect(next.end < day).toBe(true);
    const others = companies.filter(({ number }) => number !== "00000009");
    expect(others.map(({ number }) => number)).toEqual(REGISTER_COMPANY_NUMBERS.filter((number) => number !== "00000009"));
    for (const { number, accounts } of others) {
      expect(accounts.next, number).toEqual(next);
      if (accounts.last) expect(accounts.last, number).toMatchObject({ start: filed.start, end: filed.end });
    }
  });
});
