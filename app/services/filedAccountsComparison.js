// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/services/filedAccountsComparison.js
// Whether two accounts documents that Submit built say the same. Every accounts receipt keeps the document it filed, whichever
// page the accounts came from, so the documents are compared and not the answers that made them. Submit's own name and version
// are left out. A figure is named by its line on the accounts pages (web/public/lib/accounts-page-lines.js).

// The lines of the accounts pages, by the fact each is tagged with and the members of the fact's context.
const LINE_OF_FACT = {
  "core:TurnoverRevenue": "turnover",
  "core:CostSales": "costOfSales",
  "core:DistributionCosts": "distributionCosts",
  "core:AdministrativeExpenses": "administrativeExpenses",
  "core:OtherOperatingIncomeFormat1": "otherOperatingIncome",
  "core:OtherOperatingIncomeFormat2": "otherOperatingIncome",
  "core:OtherInterestReceivableSimilarIncomeFinanceIncome": "interestReceivable",
  "core:InterestPayableSimilarChargesFinanceCosts": "interestPayable",
  "core:TaxTaxCreditOnProfitOrLossOnOrdinaryActivities": "tax",
  "core:IncreaseDecreaseInStocksInventoriesFinishedGoodsWorkInProgress": "changeInStocks",
  "core:OwnWorkCapitalised": "ownWorkCapitalised",
  "core:RawMaterialsConsumablesUsed": "rawMaterialsConsumables",
  "core:OtherExternalCharges": "otherExternalCharges",
  "core:StaffCostsEmployeeBenefitsExpense": "staffCosts",
  "core:DepreciationAmortisationImpairmentExpense": "depreciation",
  "core:OtherOperatingExpensesFormat2": "otherOperatingExpenses",
  "core:FixedAssets": "fixedAssets",
  "core:TotalInventories": "stocks",
  "core:Debtors": "debtors",
  "core:CashBankOnHand": "cashAtBank",
  "core:CurrentAssets": "currentAssets",
  "core:Creditors|core:WithinOneYear": "creditorsWithinOneYear",
  "core:Creditors|core:AfterOneYear": "creditorsAfterOneYear",
  "core:BankBorrowingsOverdrafts|core:WithinOneYear": "bankLoansOverdrafts",
  "core:BankBorrowingsOverdrafts|core:AfterOneYear": "bankLoansAfterOneYear",
  "core:TradeCreditorsTradePayables|core:WithinOneYear": "tradeCreditors",
  "core:CorporationTaxPayable|core:WithinOneYear": "corporationTax",
  "core:OtherTaxationSocialSecurityPayable|core:WithinOneYear": "taxationSocialSecurity",
  "core:OtherCreditors|core:WithinOneYear": "otherCreditors",
  "core:ProvisionsForLiabilitiesBalanceSheetSubtotal": "provisionsForLiabilities",
  "core:CalledUpShareCapitalNotPaidNotExpressedAsCurrentAsset": "calledUpShareCapitalNotPaid",
  "core:PrepaymentsAccruedIncomeNotExpressedWithinCurrentAssetSubtotal": "prepaymentsAccruedIncome",
  "core:AccruedLiabilitiesNotExpressedWithinCreditorsSubtotal": "accrualsDeferredIncome",
  "core:Equity|core:ShareCapital": "calledUpShareCapital",
  "core:Equity|core:RetainedEarningsAccumulatedLosses": "profitAndLossAccount",
  "core:Equity": "capitalAndReserves",
};

// The totals that the documents work out from the lines above, so a difference in one always has its line named.
const WORKED_TOTALS = new Set([
  "core:GrossProfitLoss",
  "core:OperatingProfitLoss",
  "core:ProfitLossOnOrdinaryActivitiesBeforeTax",
  "core:ProfitLoss",
  "core:NetCurrentAssetsLiabilities",
  "core:TotalAssetsLessCurrentLiabilities",
  "core:NetAssetsLiabilities",
]);

const PROFIT_AND_LOSS_NOT_DELIVERED = "StatementThatDirectorsHaveElectedNotToDeliverProfitLossAccount";

/**
 * Whether a filed document is the copy without a profit and loss account.
 * @param {string} document - the filed iXBRL
 */
export const isFilletedCopy = (document) => document.includes(PROFIT_AND_LOSS_NOT_DELIVERED);

// What each context of a document is about: the day its period ends on and its members.
function contextsOf(document) {
  const contexts = new Map();
  for (const [, id, xml] of document.matchAll(/<xbrli:context id="([^"]+)">(.*?)<\/xbrli:context>/gs)) {
    const day = /<xbrli:(?:endDate|instant)>([^<]+)</.exec(xml)?.[1];
    const members = Array.from(xml.matchAll(/<xbrldi:explicitMember[^>]*>([^<]+)</g), ([, member]) => member).sort();
    contexts.set(id, { day, members });
  }
  return contexts;
}

function valueOf(attributes, text) {
  const size = Number(text.replace(/[,\s]/g, "").replace(/^-$/, "0"));
  return / sign="-"/.test(attributes) ? -size : size;
}

// Every figure of a document, by its fact, its members and the day its period ends on.
function figuresOf(document) {
  const contexts = contextsOf(document);
  const figures = new Map();
  for (const [, attributes, text] of document.matchAll(/<ix:nonFraction([^>]*)>([^<]*)<\/ix:nonFraction>/g)) {
    const name = / name="([^"]+)"/.exec(attributes)[1];
    const { day, members } = contexts.get(/ contextRef="([^"]+)"/.exec(attributes)[1]);
    const fact = [name, ...members].join("|");
    figures.set(`${day} ${fact}`, { day, name, fact, value: valueOf(attributes, text) });
  }
  return figures;
}

// All that a document says beside its figures: its words, its dates, and the members and answers in its header.
const wordsOf = (document) =>
  document
    .replace(/<style[^<]*<\/style>/, "")
    .replace(/<ix:nonNumeric name="bus:(?:Name|Version)ProductionSoftware"[^>]*>[^<]*<\/ix:nonNumeric>/g, "")
    .replace(/<ix:nonFraction[^>]*>[^<]*<\/ix:nonFraction>/g, "")
    // A minus figure prints in brackets, which belong to the figure.
    .replaceAll("()", "")
    .replace(/<[^<>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Compares the accounts of a request with accounts that Companies House holds.
 * @param {string|undefined} filed - the document that the receipt keeps
 * @param {string} sent - the document that the request makes, filleted when the filed one is
 * @param {string} periodEnd
 * @returns {{comparison: "same"}|{comparison: "unreadable"}|{comparison: "different", figures: Array<{line: string, year: "this"|"last", filed: number|null, sent: number|null}>, hasOtherDifferences: boolean}}
 *   a figure that one of the documents does not state is null there
 */
export function compareFiledAccounts(filed, sent, periodEnd) {
  if (typeof filed !== "string" || !filed.includes("<ix:nonFraction")) return { comparison: "unreadable" };
  const [filedFigures, sentFigures] = [figuresOf(filed), figuresOf(sent)];
  const figures = [];
  let hasOtherDifferences = wordsOf(filed) !== wordsOf(sent);
  for (const key of new Set([...sentFigures.keys(), ...filedFigures.keys()])) {
    const [held, given] = [filedFigures.get(key), sentFigures.get(key)];
    if ((held?.value ?? 0) === (given?.value ?? 0)) continue;
    const { day, name, fact } = held ?? given;
    const line = LINE_OF_FACT[fact];
    if (line) figures.push({ line, year: day === periodEnd ? "this" : "last", filed: held?.value ?? null, sent: given?.value ?? null });
    else if (!WORKED_TOTALS.has(name)) hasOtherDifferences = true;
  }
  if (figures.length === 0 && !hasOtherDifferences) return { comparison: "same" };
  return { comparison: "different", figures, hasOtherDifferences };
}
