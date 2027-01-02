// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// The company lookup beside the year-end list on the download page. The reader types a company
// name or number, picks a match, and sees the periods that have no accounts filed. Choosing a
// period selects its year end in the list. The answer comes from DIY Accounting Submit's public
// company-deadlines route; this page never calls Companies House.

// The text in the reader's language where the page has siteText, and the English where it has
// not. A page can load this file without the others that declare this function, so each one
// declares it, with the same body.
function textForReader(id, english, values) {
  if (typeof siteText === "function") return siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, function (place, name) {
    return values[name];
  });
}

// The index in the product's period list of the package for this year end, or -1.
function packageIndexForYearEnd(productPeriods, yearEnd) {
  for (var i = 0; i < (productPeriods || []).length; i++) {
    if (productPeriods[i].date === yearEnd) return i;
  }
  return -1;
}

function lookupFailureMessage(status) {
  if (status === 429) {
    return textForReader(
      "spreadsheets.lookup.failure-busy",
      "Companies House is busy. Try again in a few minutes. You can still choose a year end from the list.",
    );
  }
  return textForReader(
    "spreadsheets.lookup.failure-unavailable",
    "The company lookup is not available now. You can still choose a year end from the list.",
  );
}

// Wires the lookup. getProductPeriods returns the packages of the selected product;
// selectPackage takes an index into that list and selects it in the year-end list;
// periodChosen takes the company and the year end the reader chose, or null when the results go.
function initCompanyLookup(getProductPeriods, selectPackage, periodChosen) {
  var query = document.getElementById("company-query");
  var searchButton = document.getElementById("company-search-btn");
  var status = document.getElementById("company-status");
  var matches = document.getElementById("company-matches");
  var periodsBox = document.getElementById("company-periods");
  var latest = 0;

  function say(message) {
    status.textContent = message;
  }

  function clearResults() {
    matches.replaceChildren();
    periodsBox.replaceChildren();
    periodChosen(null);
  }

  function fail(error) {
    clearResults();
    say(lookupFailureMessage(error instanceof CompanyLookupError ? error.status : 0));
  }

  function showPeriods(answer) {
    clearResults();
    var periods = unfiledPeriods(answer, new Date().toISOString().slice(0, 10));
    var heading = document.createElement("h3");
    heading.textContent = answer.companyName + " (" + answer.companyNumber + ")";
    // The button that was pressed is gone, so the focus goes to what it gave.
    heading.tabIndex = -1;
    periodsBox.append(heading);
    heading.focus({ preventScroll: true });
    if (periods.length === 0) {
      say(
        textForReader(
          "spreadsheets.lookup.no-unfiled-period",
          "Companies House holds no unfiled accounts period for {company}. Choose a year end from the list.",
          { company: answer.companyName },
        ),
      );
      return;
    }
    var list = document.createElement("ul");
    list.className = "company-list";
    list.setAttribute("aria-label", textForReader("spreadsheets.lookup.periods-label", "Periods with accounts not yet filed"));
    periods.forEach(function (period) {
      var packageIndex = packageIndexForYearEnd(getProductPeriods(), period.end);
      var item = document.createElement("li");
      var button = document.createElement("button");
      button.type = "button";
      button.className = "company-choice";
      var words = document.createElement("span");
      words.textContent = periodWords(period);
      button.append(words);
      if (period.overdue) button.append(mark("company-mark company-mark-overdue", textForReader("spreadsheets.lookup.overdue", "Overdue")));
      if (period.computed) {
        button.append(
          mark(
            "company-mark",
            textForReader("spreadsheets.lookup.computed-period", "Computed as the twelve months after the period before"),
          ),
        );
      }
      var packageMark =
        packageIndex >= 0
          ? textForReader("spreadsheets.lookup.populate", "Populate with Companies House data")
          : textForReader("spreadsheets.lookup.populate-no-package", "Populate with Companies House data, no ready-made package");
      button.append(mark("company-mark " + (packageIndex >= 0 ? "company-mark-ready" : "company-mark-none"), packageMark));
      button.addEventListener("click", function () {
        if (packageIndex >= 0) selectPackage(packageIndex);
        periodChosen(answer, period.end);
        var yearEnd = formatIsoDate(period.end);
        say(
          packageIndex >= 0
            ? textForReader(
                "spreadsheets.lookup.year-end-selected",
                "Year end {date}. Selected in the year-end list. Generate fills a package with Companies House data.",
                { date: yearEnd },
              )
            : textForReader(
                "spreadsheets.lookup.year-end-no-package",
                "Year end {date}. No ready-made package for this year end. Generate fills one with Companies House data.",
                { date: yearEnd },
              ),
        );
      });
      item.append(button);
      list.append(item);
    });
    periodsBox.append(list);
    say(textForReader("spreadsheets.lookup.choose-period", "Choose a period to select its year end."));
  }

  function showMatches(items) {
    clearResults();
    if (!items || items.length === 0) {
      say(textForReader("spreadsheets.lookup.no-match", "No company matches that name or number."));
      return;
    }
    var list = document.createElement("ul");
    list.className = "company-list";
    list.setAttribute("aria-label", textForReader("spreadsheets.lookup.matches-label", "Matching companies"));
    items.forEach(function (match) {
      var item = document.createElement("li");
      var button = document.createElement("button");
      button.type = "button";
      button.className = "company-choice";
      button.textContent = match.companyName + " (" + match.companyNumber + (match.companyStatus ? ", " + match.companyStatus : "") + ")";
      button.addEventListener("click", function () {
        var ticket = ++latest;
        say(textForReader("spreadsheets.lookup.looking-up", "Looking up {company}...", { company: match.companyName }));
        fetchCompanyDeadlines("number", match.companyNumber).then(
          function (answer) {
            if (ticket === latest) showPeriods(answer);
          },
          function (error) {
            if (ticket === latest) fail(error);
          },
        );
      });
      item.append(button);
      list.append(item);
    });
    matches.append(list);
    say(
      items.length === 1
        ? textForReader("spreadsheets.lookup.match-count-one", "{count} company matches. Choose one.", { count: items.length })
        : textForReader("spreadsheets.lookup.match-count-many", "{count} companies match. Choose one.", { count: items.length }),
    );
  }

  function search() {
    var text = query.value.trim();
    if (text.length < COMPANY_MIN_QUERY_LENGTH) {
      clearResults();
      say(
        textForReader("spreadsheets.lookup.query-too-short", "Type at least {count} characters of the company name or number.", {
          count: COMPANY_MIN_QUERY_LENGTH,
        }),
      );
      return;
    }
    var ticket = ++latest;
    say(textForReader("spreadsheets.lookup.searching", "Searching..."));
    fetchCompanyDeadlines("q", text).then(
      function (answer) {
        if (ticket === latest) showMatches(answer.items);
      },
      function (error) {
        if (ticket === latest) fail(error);
      },
    );
  }

  function mark(className, text) {
    var element = document.createElement("span");
    element.className = className;
    element.textContent = text;
    return element;
  }

  searchButton.addEventListener("click", search);
  query.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      search();
    }
  });
}
