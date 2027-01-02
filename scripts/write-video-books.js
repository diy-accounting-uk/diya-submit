// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/write-video-books.js
//
// Writes the book files the video scenes drop on "Fill from your records", one JSON file per
// fixture book, into videos/books/. Run it again after a fixture book or the DIYA-GL format changes:
//   node scripts/write-video-books.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accountOfLongCode } from "@diy-accounting-uk/diya-gl/dist/app/lib/account-codes.js";
import { loadDiyaGlData } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { buildNewBook } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-new-book.js";
import { propertyAccount } from "@diy-accounting-uk/diya-gl/dist/app/lib/property-accounts.js";
import { shiftBookYears } from "./lib/video/bookYears.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixturesDirectory = path.join(repoRoot, "mcp/test/fixtures");
const outputDirectory = path.join(repoRoot, "videos/books");
const BUILDER_FIXTURE = "brickwork-pro-se-vat";
// The same business a year on, for a video that files the period HMRC holds open now.
const LATER_YEAR_BOOKS = [{ fixtureName: BUILDER_FIXTURE, years: 1, bookName: "brickwork-pro-se-vat-2026-27" }];
const FIXED_ASSET_PURCHASES = accountOfLongCode("se", "fixed-asset-purchases");
// The van is paid for with the bills of October in the fixture, and with those of May here.
const VAN = { bought: "04-08", payment: "BNK-CR-002", paymentInFixture: "BNK-CR-007" };

// The fixture's builder is registered for VAT and the Construction Industry Scheme and supplies the work on. A bill of its
// sub-contractor is then under the VAT domestic reverse charge: it charges no VAT, and the builder accounts for that VAT.
const SUBCONTRACTORS = accountOfLongCode("se", "subcontractors");
const INSURANCE = accountOfLongCode("se", "insurance");
// Each sub-contractor's bill in the fixture, and the bank payment that settles it with the month's other bills.
const SUBCONTRACTOR_PAYMENTS = {
  "CIS-001": "BNK-CR-003",
  "CIS-002": "BNK-CR-006",
  "CIS-003": "BNK-CR-009",
  "CIS-004": "BNK-CR-012",
};

/** The builder's fixture with no VAT charged on its sub-contractors' bills or on its insurance, which is exempt. */
function withVatAsCharged({ book, lines }) {
  const isSubcontractorBill = ({ accountMainID }) => accountMainID === SUBCONTRACTORS;
  const isInsurance = ({ accountMainID }) => accountMainID === INSURANCE;
  const vatOf = ({ entryNumber, amount, taxCode, taxRate }) => {
    if (taxCode !== "S") throw new Error(`${entryNumber} of the fixture has the tax code ${taxCode}, and its correction is for S`);
    return amount - amount / (1 + taxRate);
  };
  const vatNotPaid = new Map(
    lines.filter(isSubcontractorBill).map((bill) => [SUBCONTRACTOR_PAYMENTS[bill.documentReference], vatOf(bill)]),
  );
  const corrected = (line) => {
    if (isSubcontractorBill(line)) return { ...line, amount: line.amount - vatOf(line), taxCode: "RC" };
    if (isInsurance(line)) {
      vatOf(line);
      return { ...line, taxCode: "E", taxRate: 0 };
    }
    return vatNotPaid.has(line.documentReference) ? { ...line, amount: line.amount - vatNotPaid.get(line.documentReference) } : line;
  };
  return { book, lines: lines.map(corrected) };
}

const dayOf = (value) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);

/**
 * The builder's book as the Income Tax videos show it. A trader who claims the annual investment allowance keeps
 * traditional accounts, because the cash basis has no capital allowance for a van. The year is the tax year, so each
 * quarter holds its own days, and the van is bought in the first quarter, because the book spreads its depreciation over
 * all four.
 */
function incomeTaxBook(years, load) {
  const { book, lines } = shiftBookYears(load(BUILDER_FIXTURE), years);
  const startYear = Number(dayOf(book.documentInfo.periodCoveredStart).slice(0, 4));
  const firstDay = `${startYear}-04-06`;
  const vanBought = `${startYear}-${VAN.bought}`;
  const van = lines.find(({ accountMainID }) => accountMainID === FIXED_ASSET_PURCHASES);
  const amountPaid = ({ documentReference, amount }) => {
    if (documentReference === VAN.payment) return amount + van.amount;
    if (documentReference === VAN.paymentInFixture) return amount - van.amount;
    return amount;
  };
  const dayInTheYear = (line) => {
    if (line === van) return vanBought;
    return dayOf(line.postingDate) < firstDay ? firstDay : line.postingDate;
  };
  return {
    book: {
      ...book,
      documentInfo: {
        ...book.documentInfo,
        creationDate: `${startYear + 1}-04-06`,
        periodCoveredStart: firstDay,
        periodCoveredEnd: `${startYear + 1}-04-05`,
      },
      entityInformation: { ...book.entityInformation, "diya-gl:basisOfAccounting": "accrual" },
      fixedAssets: book.fixedAssets.map((asset) => ({ ...asset, acquiredDate: vanBought })),
    },
    lines: lines.map((line) => ({ ...line, postingDate: dayInTheYear(line), amount: amountPaid(line) })),
  };
}

// The builder's book a year before, for a video whose HMRC holds the quarters of 2024-25 open. The video picks the business
// from HMRC's list first, so the book has the name on that list.
const HMRC_LISTED_BUSINESS = "Hill Street Builders";

function hmrcListedBusinessBook(load) {
  const { book, lines } = incomeTaxBook(-1, load);
  const entityInformation = { ...book.entityInformation, organizationIdentifier: HMRC_LISTED_BUSINESS };
  return { bookName: "hill-street-builders-2024-25", data: { book: { ...book, entityInformation }, lines } };
}

// The builder's book after the first update: one with a bill for bricks that the update left out, and one at the year end,
// with the journal that adds an invoice left out of the sales. The year-end book holds the first quarter as it was filed.
const LEFT_OUT_BRICKS = {
  entryNumber: "TXN-9001",
  sourceJournalID: "purchases",
  postingDate: "2026-06-18",
  accountMainID: accountOfLongCode("se", "stock-and-materials"),
  amount: 240,
  documentType: "invoice",
  documentReference: "PUR-318",
  detailComment: "Jewson",
  lineItemComment: "Bricks",
  taxCode: "S",
  taxRate: 0.2,
  paymentMethod: "bank-transfer",
};
const INVOICE_LEFT_OUT = {
  entryNumber: "J-1",
  sourceJournalID: "journal",
  postingDate: "2027-04-05",
  accountMainID: accountOfLongCode("se", "sales-product-a"),
  amount: 600,
  debitCreditCode: "C",
  documentType: "journal",
  documentReference: "YEAR-END-1",
  detailComment: "An invoice left out",
};

function builderBooks(load) {
  const { book, lines } = incomeTaxBook(1, load);
  return [
    { bookName: "brickwork-pro-income-tax-2026-27", data: { book, lines } },
    { bookName: "brickwork-pro-se-vat-2026-27-corrected", data: { book, lines: [...lines, LEFT_OUT_BRICKS] } },
    { bookName: "brickwork-pro-se-vat-2026-27-year-end", data: { book, lines: [...lines, INVOICE_LEFT_OUT] } },
  ];
}

// The landlord's book as the year goes on: a gutter repair that the first update left out, then the journal at the
// year end that takes a tenant's deposit out of the rent.
const LANDLORD_FIXTURE = "landlord-uk-property";
const RENT_ACCOUNT = accountOfLongCode("se", "uk-property-total-rent");
const REPAIRS_ACCOUNT = accountOfLongCode("se", "uk-property-repairs-and-maintenance");
const LEFT_OUT_REPAIR = {
  entryNumber: "P-6",
  sourceJournalID: "purchases",
  postingDate: "2026-06-18",
  accountMainID: REPAIRS_ACCOUNT,
  amount: 85,
  documentType: "invoice",
  documentReference: "GUTTER-118",
  detailComment: "Gutter repair",
  taxCode: "OS",
  taxRate: 0,
};
const DEPOSIT_OUT_OF_RENT = {
  entryNumber: "J-1",
  sourceJournalID: "journal",
  postingDate: "2027-04-05",
  accountMainID: RENT_ACCOUNT,
  amount: 200,
  debitCreditCode: "D",
  documentType: "journal",
  documentReference: "YEAR-END-1",
  detailComment: "A tenant's deposit counted as rent",
};

function landlordBooks(load) {
  const { book: cashBook, lines } = shiftBookYears(load(LANDLORD_FIXTURE), 1);
  // The year-end book claims an allowance for a boiler, which a landlord on the cash basis cannot.
  const book = { ...cashBook, entityInformation: { ...cashBook.entityInformation, "diya-gl:basisOfAccounting": "accrual" } };
  return [
    { bookName: "hollis-lettings-2026-27", data: { book, lines } },
    { bookName: "hollis-lettings-2026-27-corrected", data: { book, lines: [...lines, LEFT_OUT_REPAIR] } },
    { bookName: "hollis-lettings-2026-27-year-end", data: { book, lines: [...lines, LEFT_OUT_REPAIR, DEPOSIT_OUT_OF_RENT] } },
  ];
}

const FOREIGN_PROPERTIES = [
  { propertyRef: "LYON", name: "Lyon apartment", location: "foreign", countryCode: "FRA" },
  { propertyRef: "MALAGA", name: "Malaga villa", location: "foreign", countryCode: "ESP" },
];
const FOREIGN_RENT = accountOfLongCode("bst", "foreign-property-rents-and-other-receipts");
const FOREIGN_REPAIRS = accountOfLongCode("bst", "foreign-property-repairs-and-maintenance");
const FOREIGN_REPLACED_ITEMS = accountOfLongCode("bst", "foreign-property-replacing-domestic-items");
// Each posting: account, amount, property, day and what it was for.
const FOREIGN_POSTINGS = [
  [FOREIGN_RENT, 2700, "LYON", "2025-06-30", "Rent, April to June"],
  [FOREIGN_RENT, 2700, "LYON", "2025-09-30", "Rent, July to September"],
  [FOREIGN_RENT, 1900, "MALAGA", "2025-08-31", "Rent, summer lets"],
  [FOREIGN_REPAIRS, 340, "LYON", "2025-07-12", "Shutter repair"],
  [FOREIGN_REPAIRS, 185, "MALAGA", "2025-09-03", "Pool pump repair"],
  [FOREIGN_REPLACED_ITEMS, 210, "LYON", "2025-10-14", "New fridge in place of the old one"],
  [FOREIGN_REPLACED_ITEMS, 180, "MALAGA", "2025-11-05", "New washing machine in place of the old one"],
];
const REFUND_TO_TENANT = [FOREIGN_RENT, 50, "LYON", "2026-04-05", "Rent paid back to a tenant"];

function foreignPropertyBook() {
  const book = buildNewBook({ product: "bst", businessName: "Marlow Lettings", yearEnd: "2026-04-05", property: ["foreign"] });
  book["diya-gl:properties"] = FOREIGN_PROPERTIES;
  const lineOf = ([accountMainID, amount, propertyRef, postingDate, detailComment], index) => ({
    "entryNumber": `E-${index + 1}`,
    postingDate,
    accountMainID,
    amount,
    "documentReference": `R-${index + 1}`,
    detailComment,
    "diya-gl:propertyRef": propertyRef,
  });
  const lines = FOREIGN_POSTINGS.map((posting, index) => ({
    ...lineOf(posting, index),
    sourceJournalID: propertyAccount(posting[0]).table,
    documentType: "invoice",
    taxCode: "OS",
    taxRate: 0,
  }));
  const refund = {
    ...lineOf(REFUND_TO_TENANT, FOREIGN_POSTINGS.length),
    sourceJournalID: "journal",
    documentType: "journal",
    debitCreditCode: "D",
  };
  return { bookName: "marlow-lettings-2025-26", data: { book, lines: [...lines, refund] } };
}

/** The text of each book file, by the name it has in videos/books/. */
export function videoBooks() {
  const load = (fixtureName) => loadDiyaGlData(path.join(fixturesDirectory, fixtureName));
  const loadBuilder = (fixtureName) => withVatAsCharged(load(fixtureName));
  const books = [
    { bookName: "brickwork-pro-ltd-vat", data: loadBuilder("brickwork-pro-ltd-vat") },
    { bookName: BUILDER_FIXTURE, data: incomeTaxBook(0, loadBuilder) },
    ...LATER_YEAR_BOOKS.map(({ fixtureName, years, bookName }) => ({
      bookName,
      data: shiftBookYears(loadBuilder(fixtureName), years),
    })),
    hmrcListedBusinessBook(loadBuilder),
    ...builderBooks(loadBuilder),
    ...landlordBooks(load),
    foreignPropertyBook(),
  ];
  return Object.fromEntries(books.map(({ bookName, data }) => [bookName, writeBookJson(data.book, data.lines)]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(outputDirectory, { recursive: true });
  for (const [bookName, text] of Object.entries(videoBooks())) {
    const bookFile = path.join(outputDirectory, `${bookName}.json`);
    fs.writeFileSync(bookFile, text, "utf8");
    console.log(`wrote ${path.relative(repoRoot, bookFile)}`);
  }
}
