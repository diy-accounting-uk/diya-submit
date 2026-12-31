// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// The Generate option beside the company lookup on the download page. For the company and the
// year end the reader chose, the page offers the donation choice first. An amount goes to Stripe
// in the same tab and the page builds the package when the payer returns; "Download without
// donating" builds it at once. To build, the page asks DIY Accounting Submit's public register
// route for what Companies House holds, builds the Company package in the browser and offers the
// zip. The engine and the Company templates load only when the package is built. This page
// never calls Companies House, and it copies from the answer only the fields the package uses:
// the company, the registered office, the officers' names, roles and appointment dates, and the
// last filed accounts.

// The text in the reader's language where the page has siteText, and the English where it has
// not. A page can load this file without the others that declare this function, so each one
// declares it, with the same body.
function textForReader(id, english, values) {
  if (typeof siteText === "function") return siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, function (place, name) {
    return values[name];
  });
}

var GENERATE_ENGINE_URL = "/generate/engine/diya-gl-engine.js";
var GENERATE_ASSET_ROOT = "/generate/assets";
var GENERATE_SCHEMA_ROOT = "/schema";
var GENERATE_LOAD_SIZE = "5 MB";
var GENERATE_DOWNLOADED_URL = "/generate/downloaded.txt";
// A page that offers no donation step sets this to true before the reader chooses a company: the
// button then names no donation, and the package downloads as soon as it is built.
var GENERATE_SKIP_DONATION = false;

function GenerateError(message) {
  this.message = message;
}

function registerFailureMessage(status) {
  if (status === 404) return textForReader("spreadsheets.generate.failure-not-found", "Companies House has no company with that number.");
  if (status === 413) {
    return textForReader(
      "spreadsheets.generate.failure-accounts-too-large",
      "The last filed accounts of this company are too large for this page to read. Download the package for the year end from the list instead.",
    );
  }
  if (status === 429) {
    return textForReader(
      "spreadsheets.generate.failure-busy",
      "Companies House is busy. Try again in a few minutes. You can still download a package from the list.",
    );
  }
  return textForReader(
    "spreadsheets.generate.failure-unavailable",
    "The package builder is not available now. You can still download a package from the list.",
  );
}

function notTwelveMonthsMessage(start, end) {
  return textForReader(
    "spreadsheets.generate.not-twelve-months",
    "No package is built for the period {start} to {end}. A package holds twelve monthly sheets, a year of payroll and a year of tax rates, so it needs twelve whole months, from the first of a month. Choose a year end from the list for a package of twelve months, or open a book for this period in DIYA-GL.",
    { start: formatIsoDate(start), end: formatIsoDate(end) },
  );
}

// A resource loader for the engine: the Company data and templates under the site's own folder.
function generateResourceLoader() {
  function urlFor(path) {
    return path.indexOf("schema/") === 0 ? GENERATE_SCHEMA_ROOT + "/" + path.slice("schema/".length) : GENERATE_ASSET_ROOT + "/" + path;
  }
  function get(path) {
    return fetch(urlFor(path)).then(function (response) {
      if (!response.ok) throw new Error('cannot read resource "' + path + '": ' + urlFor(path) + " returned " + response.status);
      return response;
    });
  }
  return {
    readText: function (path) {
      return get(path).then(function (response) {
        return response.text();
      });
    },
    readBinary: function (path) {
      return get(path)
        .then(function (response) {
          return response.arrayBuffer();
        })
        .then(function (buffer) {
          return new Uint8Array(buffer);
        });
    },
  };
}

// The company's name with the characters that a file name cannot hold removed.
function fileNameWords(name) {
  return String(name)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// The package's file name with the company's name first, so that it differs from the blank package's name.
function companyPackageFilename(companyName, engineFilename) {
  var words = fileNameWords(companyName);
  return words ? words + " " + engineFilename : engineFilename;
}

// The reader's company and year end to a built package, or to the reason there is none.
// Resolves to { kind: "package", zip, filename, book, lastAccounts, differences }
// or { kind: "no-package", message } and rejects with a GenerateError.
function generatePackageFromRegister(companyNumber, yearEnd, say) {
  var answer;
  var engine;
  var resources = generateResourceLoader();
  say(textForReader("spreadsheets.generate.asking", "Asking Companies House through DIY Accounting Submit..."));
  return fetchCompanyRegister(companyNumber)
    .catch(function (error) {
      throw new GenerateError(registerFailureMessage(error instanceof RegisterCallError ? error.status : 0));
    })
    .then(function (found) {
      answer = found;
    })
    .then(function () {
      say(
        textForReader("spreadsheets.generate.loading-builder", "Loading the package builder (about {size}, once)...", {
          size: GENERATE_LOAD_SIZE,
        }),
      );
      return import(GENERATE_ENGINE_URL).catch(function () {
        throw new GenerateError(registerFailureMessage(0));
      });
    })
    .then(function (loaded) {
      engine = loaded;
      return engine.loadSchemasFrom(resources);
    })
    .then(function () {
      say(textForReader("spreadsheets.generate.building", "Building the package..."));
      return buildBookFromRegisterAnswer(engine, answer, yearEnd, resources).then(function (built) {
        var start = built.result.book.documentInfo.periodCoveredStart;
        var end = built.result.book.documentInfo.periodCoveredEnd;
        if (!engine.isTwelveWholeMonths(start, end)) {
          return { kind: "no-package", message: notTwelveMonthsMessage(start, end), companyNumber: companyNumber, yearEnd: yearEnd };
        }
        return engine.savePackageZip(built.result.book, built.result.lines, { resources: resources }).then(function (saved) {
          return {
            kind: "package",
            zip: saved.zip,
            filename: companyPackageFilename(answer.profile.companyName, saved.filename),
            yearEnd: yearEnd,
            book: built.result.book,
            lastAccounts: built.lastAccounts,
            filed: built.filed,
            unreadable: built.unreadable,
            differences: built.result.differences,
          };
        });
      });
    })
    .catch(function (error) {
      if (error instanceof GenerateError) throw error;
      if (error && error.name === "RegisterBookError") throw new GenerateError(error.message);
      throw new GenerateError(
        textForReader(
          "spreadsheets.generate.failure-build",
          "The package could not be built from what Companies House holds. You can still download a package from the list.",
        ),
      );
    });
}

// The one-byte file requested when a generated package's download starts, so the site's CloudFront
// access log holds one line per generated download: the year end, and the donation amount the
// reader chose (0 for none, "custom" for "Any amount", whose amount Stripe's page sets).
function downloadedMarkerUrl(yearEnd, donation) {
  return GENERATE_DOWNLOADED_URL + "?ye=" + encodeURIComponent(yearEnd) + "&d=" + encodeURIComponent(donation);
}

// The GA4 ecommerce payload donate-page.js sends. The item is the product and never the company,
// because the analytics data names no visitor and no visitor's company.
function generatedDownloadEvent(value, paymentMethod) {
  var params = {
    currency: "GBP",
    value: value,
    items: [{ item_id: "Company", item_name: "Company filled in from Companies House", price: value, currency: "GBP" }],
  };
  if (paymentMethod) params.payment_method = paymentMethod;
  return params;
}

function sendGenerateEvent(eventName, params) {
  if (typeof gtag === "function") gtag("event", eventName, params);
}

// The lines that say what the package holds, each from the answer and the book.
function packageContents(result) {
  var lines = [];
  var book = result.book;
  lines.push(textForReader("spreadsheets.generate.contents-company", "Company name, number and registered office, from Companies House."));
  var officers = (book.directors || []).length;
  lines.push(
    officers > 0
      ? textForReader("spreadsheets.generate.contents-officers", "Directors and secretary: {count}, in Companysecretary.xlsx.", {
          count: officers,
        })
      : textForReader(
          "spreadsheets.generate.contents-no-officers",
          "Directors and secretary: none on the register, so Companysecretary.xlsx names none.",
        ),
  );
  if (result.lastAccounts) {
    lines.push(
      textForReader(
        "spreadsheets.generate.contents-opening-balance",
        "Opening balance sheet on the OpenAccounts sheet, from the accounts filed for the year ended {date}.",
        { date: formatIsoDate(result.lastAccounts.period.end) },
      ),
    );
  } else if (result.unreadable) {
    lines.push(
      textForReader(
        "spreadsheets.generate.contents-accounts-unreadable",
        "No opening balance sheet. The last filed accounts could not be read: {reason}",
        { reason: result.unreadable },
      ),
    );
  } else if (result.filed.status === "pdf") {
    lines.push(
      textForReader(
        "spreadsheets.generate.contents-accounts-pdf",
        "No opening balance sheet. The accounts last filed, for the year ended {date}, are a PDF, which holds no figures this page can read.",
        { date: formatIsoDate(result.filed.madeUpDate) },
      ),
    );
  } else {
    lines.push(
      textForReader(
        "spreadsheets.generate.contents-no-accounts",
        "No opening balance sheet. Companies House holds no accounts figures for this company.",
      ),
    );
  }
  lines.push(
    textForReader(
      "spreadsheets.generate.contents-members",
      "Register of members: left for you. The public Companies House data lists no shareholders.",
    ),
  );
  return lines;
}

// "Current year" or "Prior year", as the builder starts a sentence on the filed accounts.
function filedYearWords(label) {
  return label === "Current year"
    ? textForReader("spreadsheets.generate.difference-current-year", "Current year")
    : textForReader("spreadsheets.generate.difference-prior-year", "Prior year");
}

// One officer that the book leaves out, with the reason.
function officerLeftOutWords(text) {
  var parts = /^(.*) \((.*?)\) (holds a role|is past the (\d+) places)/.exec(text);
  if (!parts) return text;
  var role = parts[2] === "no role" ? textForReader("spreadsheets.generate.difference-no-role", "no role") : parts[2];
  return parts[4] === undefined
    ? textForReader("spreadsheets.generate.difference-officer-role", "{name} ({role}) holds a role the book does not carry", {
        name: parts[1],
        role: role,
      })
    : textForReader("spreadsheets.generate.difference-officer-places", "{name} ({role}) is past the {count} places of the officers sheet", {
        name: parts[1],
        role: role,
        count: parts[4],
      });
}

// The builder gives each difference as an English sentence. Each entry here knows one of them by
// its pattern, and says it for the reader with the values that the pattern takes from it.
var DIFFERENCE_SENTENCES = [
  {
    pattern: /^The book leaves out (\d+) officer\(s\): (.*)\.$/,
    say: function (count, officers) {
      return textForReader("spreadsheets.generate.difference-officers-left-out", "The book leaves out {count} officer(s): {officers}.", {
        count: count,
        officers: officers.split("; ").map(officerLeftOutWords).join("; "),
      });
    },
  },
  {
    pattern: /^The book ends (\S+), after the register's next period end (\S+)\. The periods between/,
    say: function (end, nextEnd) {
      return textForReader(
        "spreadsheets.generate.difference-periods-between",
        "The book ends {end}, after the register's next period end {nextEnd}. The periods between are not on the register, so type the opening balances.",
        { end: end, nextEnd: nextEnd },
      );
    },
  },
  {
    pattern: /^The register holds accounts to (\S+), but no figures/,
    say: function (date) {
      return textForReader(
        "spreadsheets.generate.difference-no-figures",
        "The register holds accounts to {date}, but no figures could be read from them. Type the opening balances from the filed accounts.",
        { date: date },
      );
    },
  },
  {
    pattern: /^The company has filed no accounts, so the book starts empty\.$/,
    say: function () {
      return textForReader("spreadsheets.generate.difference-first-period", "The company has filed no accounts, so the book starts empty.");
    },
  },
  {
    pattern:
      /^(Current year|Prior year): the fixed asset note opens at a net book value of (\S+) and the prior-year balance sheet states fixed assets of (\S+); the opening journal posts the gap of (\S+) to/,
    say: function (label, noteValue, balanceSheetValue, gap) {
      return textForReader(
        "spreadsheets.generate.difference-fixed-assets-opening",
        "{year}: the fixed asset note opens at a net book value of {noteValue} and the prior-year balance sheet states fixed assets of {balanceSheetValue}; the opening journal posts the gap of {gap} to the profit and loss account.",
        { year: filedYearWords(label), noteValue: noteValue, balanceSheetValue: balanceSheetValue, gap: gap },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): fixed assets fall by (\S+) more than/,
    say: function (label, amount) {
      return textForReader(
        "spreadsheets.generate.difference-fixed-assets-fall",
        "{year}: fixed assets fall by {amount} more than the charge and the disposals in the fixed asset note.",
        { year: filedYearWords(label), amount: amount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): a depreciation charge of (\S+) falls on no asset/,
    say: function (label, amount) {
      return textForReader(
        "spreadsheets.generate.difference-depreciation",
        "{year}: a depreciation charge of {amount} falls on no asset held at the start of the year.",
        { year: filedYearWords(label), amount: amount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): a disposal of (\S+) net book value at no proceeds/,
    say: function (label, amount) {
      return textForReader(
        "spreadsheets.generate.difference-disposal",
        "{year}: a disposal of {amount} net book value at no proceeds is not posted.",
        { year: filedYearWords(label), amount: amount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): the file states a change in stocks of (\S+) and its balance sheets a stock movement of (\S+)\.$/,
    say: function (label, change, movement) {
      return textForReader(
        "spreadsheets.generate.difference-stocks",
        "{year}: the file states a change in stocks of {change} and its balance sheets a stock movement of {movement}.",
        { year: filedYearWords(label), change: change, movement: movement },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): the book owes (\S+) Corporation Tax and the file (\S+)\.$/,
    say: function (label, bookAmount, fileAmount) {
      return textForReader(
        "spreadsheets.generate.difference-corporation-tax-owed",
        "{year}: the book owes {bookAmount} Corporation Tax and the file {fileAmount}.",
        { year: filedYearWords(label), bookAmount: bookAmount, fileAmount: fileAmount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): the book's profit and loss account is (\S+) and the file's (\S+)\.$/,
    say: function (label, bookAmount, fileAmount) {
      return textForReader(
        "spreadsheets.generate.difference-profit-and-loss",
        "{year}: the book's profit and loss account is {bookAmount} and the file's {fileAmount}.",
        { year: filedYearWords(label), bookAmount: bookAmount, fileAmount: fileAmount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): the book's profit before tax is (\S+) and the file's (\S+)\.$/,
    say: function (label, bookAmount, fileAmount) {
      return textForReader(
        "spreadsheets.generate.difference-profit-before-tax",
        "{year}: the book's profit before tax is {bookAmount} and the file's {fileAmount}.",
        { year: filedYearWords(label), bookAmount: bookAmount, fileAmount: fileAmount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): the book works (\S+) Corporation Tax; the file states (\S+)\. The accounts filed/,
    say: function (label, bookAmount, fileAmount) {
      return textForReader(
        "spreadsheets.generate.difference-corporation-tax-worked",
        "{year}: the book works {bookAmount} Corporation Tax; the file states {fileAmount}. The accounts filed keep the file's figure.",
        { year: filedYearWords(label), bookAmount: bookAmount, fileAmount: fileAmount },
      );
    },
  },
  {
    pattern: /^(Current year|Prior year): the book's net assets are (\S+) and the file's (\S+)\.$/,
    say: function (label, bookAmount, fileAmount) {
      return textForReader(
        "spreadsheets.generate.difference-net-assets",
        "{year}: the book's net assets are {bookAmount} and the file's {fileAmount}.",
        { year: filedYearWords(label), bookAmount: bookAmount, fileAmount: fileAmount },
      );
    },
  },
];

function differenceWords(text) {
  for (var i = 0; i < DIFFERENCE_SENTENCES.length; i++) {
    var parts = DIFFERENCE_SENTENCES[i].pattern.exec(text);
    if (parts) return DIFFERENCE_SENTENCES[i].say.apply(null, parts.slice(1));
  }
  return text;
}

// The builder's differences in plain words. The members' difference is said once, in the contents.
function packageDifferences(result) {
  return result.differences
    .filter(function (difference) {
      return difference.code !== "no-members";
    })
    .map(function (difference) {
      return differenceWords(difference.text);
    });
}

// The sessionStorage entry that carries the chosen company and year end, and the donation amount,
// across the trip to Stripe or PayPal. The site packages' own entries use other keys, so the
// return tells a generated package from a site package by this entry.
var GENERATE_PENDING_KEY = "generatePending";

function pendingGenerateEntry(company, donation) {
  return JSON.stringify({ number: company.number, name: company.name, yearEnd: company.yearEnd, donation: String(donation) });
}

// The entry as { number, name, yearEnd, donation }, or null when there is none or it does not read.
function readPendingGenerate(text) {
  if (!text) return null;
  var entry;
  try {
    entry = JSON.parse(text);
  } catch (error) {
    return null;
  }
  if (!entry || typeof entry.number !== "string" || typeof entry.name !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.yearEnd || "")) return null;
  return { number: entry.number, name: entry.name, yearEnd: entry.yearEnd, donation: String(entry.donation || "0") };
}

// "DIY ACCOUNTING LIMITED 31 March 2027": the company and the year end, as the buttons name them.
function generatedPackageWords(company) {
  return company.name + " " + formatIsoDate(company.yearEnd);
}

function generateButtonWords(company) {
  var values = { package: generatedPackageWords(company) };
  return GENERATE_SKIP_DONATION === true
    ? textForReader("spreadsheets.generate.generate-company-no-donation", "Generate {package} spreadsheets", values)
    : textForReader("spreadsheets.generate.generate-company", "Generate {package} spreadsheets with optional donation", values);
}

function initGeneratePackage() {
  var box = document.getElementById("company-generate");
  var prompt = document.getElementById("company-generate-prompt");
  var button = document.getElementById("company-generate-btn");
  var status = document.getElementById("company-generate-status");
  var resultBox = document.getElementById("company-generate-result");
  var chosen = null;
  var objectUrl = null;

  function say(message) {
    status.textContent = message;
  }

  function clearResult() {
    resultBox.replaceChildren();
    button.setAttribute("aria-expanded", "false");
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  function list(label, items) {
    var heading = document.createElement("h4");
    heading.textContent = label;
    var element = document.createElement("ul");
    element.className = "generate-list";
    items.forEach(function (text) {
      var item = document.createElement("li");
      item.textContent = text;
      element.append(item);
    });
    resultBox.append(heading, element);
  }

  function showBookLink(result) {
    var link = document.createElement("a");
    link.id = "company-generate-book-link";
    link.href = newBookFromCompanyLink(result.companyNumber, result.yearEnd);
    link.textContent = textForReader(
      "spreadsheets.generate.open-book-link",
      "Open a DIYA-GL book for this period on DIY Accounting Submit",
    );
    status.append(" ", link);
  }

  function startDownload(result, donation) {
    var link = document.createElement("a");
    link.href = objectUrl;
    link.download = result.filename;
    document.body.append(link);
    link.click();
    link.remove();
    fetch(downloadedMarkerUrl(result.yearEnd, donation), { cache: "no-store", keepalive: true }).catch(function () {});
  }

  // The donation choice donate.html gives. An amount saves the company and goes to Stripe in this
  // tab; the package is built when the payer returns. "Download without donating" builds it now.
  function donateChoice(company) {
    var choice = document.createElement("div");
    choice.id = "company-generate-donate";
    choice.className = "generate-donate";
    var intro = document.createElement("p");
    intro.className = "donate-suggested";
    intro.textContent = textForReader(
      "spreadsheets.generate.choose-donation",
      "Choose a donation amount. After Stripe, this page builds the package for you to download.",
    );
    var facts = document.createElement("p");
    facts.className = "donate-facts";
    facts.textContent = typeof DONATE_FACTS === "undefined" ? "" : DONATE_FACTS;
    var upsell = null;
    if (typeof DONATE_UPSELL !== "undefined") {
      upsell = document.createElement("p");
      upsell.className = "donate-upsell";
      var upsellLink = document.createElement("a");
      upsellLink.href = DONATE_UPSELL.url;
      upsellLink.target = "_blank";
      upsellLink.rel = "noopener";
      upsellLink.textContent = DONATE_UPSELL.text;
      upsell.append(upsellLink, ".");
    }
    var amounts = document.createElement("div");
    amounts.className = "amount-options";
    (typeof DONATE_LINKS === "undefined" ? [] : DONATE_LINKS).forEach(function (option) {
      var link = document.createElement("a");
      link.className = "btn-stripe-amount stripe-donate-link";
      link.href = option.url;
      link.textContent = option.label;
      link.setAttribute("data-amount", option.amount);
      link.addEventListener("click", function () {
        var value = option.amount === "custom" ? 0 : parseFloat(option.amount);
        sessionStorage.setItem(GENERATE_PENDING_KEY, pendingGenerateEntry(company, option.amount));
        sendGenerateEvent("begin_checkout", generatedDownloadEvent(value, "stripe"));
      });
      amounts.append(link);
    });
    var skip = document.createElement("p");
    skip.className = "donate-skip";
    var skipLink = document.createElement("a");
    skipLink.id = "company-generate-skip";
    skipLink.href = "#company-generate";
    skipLink.textContent = textForReader("spreadsheets.generate.skip-donation", "Download without donating");
    skipLink.addEventListener("click", function (event) {
      event.preventDefault();
      sendGenerateEvent("add_to_cart", generatedDownloadEvent(0));
      build(company, "0", false);
    });
    skip.append(skipLink);
    if (facts.textContent) choice.append(facts);
    if (upsell) choice.append(upsell);
    choice.append(intro, amounts, skip);
    return choice;
  }

  function showDonateChoice(company) {
    clearResult();
    say("");
    resultBox.append(donateChoice(company));
    button.setAttribute("aria-expanded", "true");
  }

  // The built package with its own download button. With downloadNow the download starts at once
  // and the button downloads it again.
  function showPackage(result, company, donation, downloadNow) {
    objectUrl = URL.createObjectURL(new Blob([result.zip], { type: "application/zip" }));
    var name = document.createElement("p");
    name.id = "company-generate-filename";
    name.textContent = result.filename;
    var download = document.createElement("button");
    download.type = "button";
    download.id = "company-generate-download";
    download.className = "btn-download btn-primary";
    download.textContent = downloadNow
      ? textForReader("spreadsheets.generate.download-again", "Download again")
      : textForReader("spreadsheets.generate.download", "Download {package}", { package: generatedPackageWords(company) });
    download.addEventListener("click", function () {
      startDownload(result, donation);
    });
    resultBox.append(name, download);
    list(textForReader("spreadsheets.generate.contents-heading", "What is in the package"), packageContents(result));
    var differences = packageDifferences(result);
    if (differences.length > 0) {
      list(textForReader("spreadsheets.generate.differences-heading", "Check these before you rely on the package"), differences);
    }
    if (downloadNow) startDownload(result, donation);
  }

  function build(company, donation, downloadNow) {
    clearResult();
    button.disabled = true;
    button.classList.add("hidden");
    prompt.textContent = textForReader("spreadsheets.generate.generating", "Generating {package} spreadsheets", {
      package: generatedPackageWords(company),
    });
    generatePackageFromRegister(company.number, company.yearEnd, say).then(
      function (result) {
        button.disabled = false;
        if (chosen !== company) return;
        if (result.kind === "no-package") {
          button.classList.remove("hidden");
          say(result.message);
          showBookLink(result);
          return;
        }
        prompt.textContent = textForReader(
          "spreadsheets.generate.filled-in",
          "Your {package} spreadsheets, filled in from what Companies House holds.",
          { package: generatedPackageWords(company) },
        );
        say(textForReader("spreadsheets.generate.ready", "The package is ready."));
        showPackage(result, company, donation, downloadNow);
      },
      function (error) {
        button.disabled = false;
        button.classList.remove("hidden");
        if (chosen === company) say(error.message);
      },
    );
  }

  function choose(company, yearEnd) {
    clearResult();
    say("");
    chosen = company ? { number: company.companyNumber, name: company.companyName, yearEnd: yearEnd } : null;
    box.classList.toggle("hidden", !chosen);
    button.classList.remove("hidden");
    button.textContent = chosen ? generateButtonWords(chosen) : textForReader("spreadsheets.generate.generate", "Generate");
    if (chosen) {
      prompt.textContent = textForReader(
        "spreadsheets.generate.prompt",
        "Generate a package for {company}, year ended {date}, filled in from what Companies House holds. The page loads the package builder (about {size}) when it builds the package.",
        { company: chosen.name, date: formatIsoDate(chosen.yearEnd), size: GENERATE_LOAD_SIZE },
      );
    }
  }

  // Back from Stripe or PayPal with the entry an amount saved: paid builds the package; not paid
  // (the browser's back button) shows the donation choice again.
  function resume(entry, paid) {
    choose({ companyNumber: entry.number, companyName: entry.name }, entry.yearEnd);
    if (paid) build(chosen, entry.donation, false);
    else showDonateChoice(chosen);
  }

  button.setAttribute("aria-controls", "company-generate-result");
  button.addEventListener("click", function () {
    if (!chosen) return;
    if (GENERATE_SKIP_DONATION === true) {
      build(chosen, "0", true);
      return;
    }
    showDonateChoice(chosen);
  });

  return { choose: choose, resume: resume };
}
