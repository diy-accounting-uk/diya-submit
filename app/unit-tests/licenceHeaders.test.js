// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability DEV-20 Check SPDX licence headers
// - **Use when:** a new source file is added, or licence-header coverage across the repository needs checking or fixing.
// - **Does:** licenceHeaders.test.js walks every comment-capable tracked file, excluding generated exports, generated test-report output and Crown-copyright or third-party material. It asserts each file carries the PolyForm Internal Use SPDX identifier and the company copyright line, and that a third-party file does not. It checks that the package, Maven and image metadata name the licence, that LICENSING.md lists each top-level directory and runtime dependency, and that NOTICE and LICENSING.md name the same third-party paths, each of which exists. add-spdx-headers.js adds the matching JS or Java header block to files that are missing one.
// - **Run:** `npm run test:unit`; `node scripts/add-spdx-headers.js`
// - **Entry:** `app/unit-tests/licenceHeaders.test.js`; `scripts/add-spdx-headers.js`
// - **Files:** app/unit-tests/licenceHeaders.test.js, scripts/add-spdx-headers.js
// - **Keywords:** spdx, licence header, copyright header, polyform internal use, header check, header injection
// @end-capability

// licenceHeaders.test.js -- every comment-capable tracked file carries the
// SPDX identifier for PolyForm Internal Use and the company's copyright
// line. Twinned from the spreadsheets repository's
// app/test/licence-headers.test.js, but Submit has one licensing layer --
// the DIYA-GL engine it calls is a separate npm dependency
// (@diy-accounting-uk/diya-gl), not repository source -- so there is no
// closure to compute and no second identifier to expect. The metadata,
// LICENSING.md and NOTICE are held to the same licence and the same files.

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");

const POLYFORM = "LicenseRef-PolyForm-Internal-Use-1.0.0";
const COPYRIGHT = "Copyright (C) 2006-2026 DIY Accounting Limited";

// Crown-copyright and third-party material that NOTICE and LICENSING.md
// cover instead of claiming under our own licence.
const THIRD_PARTY_PATH_PREFIXES = [
  "fixtures/companies-house-xmlgw/",
  "fixtures/hmrc-transaction-engine/",
  "reference/hmrc-",
  "reference/stripe-",
  "web/public/images/microsoft-logo.svg",
  "web/public/lib/diya-gl/tax/",
  "web/public/lib/qrcode.min.js",
  ".mvn/wrapper/maven-wrapper.properties",
];

// Paths a header sweep never enters: generated test-report output, and
// builds that hold both our code and other people's.
const EXCLUDED_PATH_PREFIXES = [
  // A slash command with no front matter takes its description from its first
  // line, so a header there renames the command in every listing.
  ".claude/commands/",
  "web/public/tests/accessibility/",
  "web/public/tests/behaviour-test-results/",
  "web/public/tests/penetration/",
  "web/public/docs/api/vendor/",
  "web/public/lib/books-bundle.js",
  "node_modules/",
  "target/",
];

function isThirdParty(path) {
  return THIRD_PARTY_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function isExcluded(path) {
  return isThirdParty(path) || EXCLUDED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function lineStyle(token) {
  return { prefix: `${token} `, suffix: "" };
}
function wrapStyle(open, close) {
  return { prefix: `${open} `, suffix: ` ${close}` };
}

// Which comment style a path takes, and what a header must sit after (a
// shebang, an xml declaration, a doctype, markdown front matter, or
// plantuml's @startuml marker) -- or null when the format cannot carry a
// header at all, in which case LICENSING.md's directory map covers it.
function styleFor(path) {
  const base = basename(path);
  if (base === "Dockerfile") return { ...lineStyle("#"), skipShebang: true };
  switch (extname(path)) {
    case ".java":
      return { block: true };
    case ".js":
    case ".mjs":
    case ".cjs":
    case ".ts":
      return { ...lineStyle("//"), skipShebang: true };
    case ".sh":
    case ".toml":
    case ".yml":
    case ".yaml":
    case ".properties":
      return { ...lineStyle("#"), skipShebang: true };
    case ".sql":
      return lineStyle("--");
    case ".plantuml":
      return { ...lineStyle("'"), skipStartuml: true };
    case ".css":
      return wrapStyle("/*", "*/");
    case ".html":
      return { ...wrapStyle("<!--", "-->"), skipDoctype: true };
    case ".svg":
    case ".xml":
    case ".plist":
      return { ...wrapStyle("<!--", "-->"), skipXmlDecl: true, skipDoctype: true };
    case ".md":
      return { ...wrapStyle("<!--", "-->"), skipFrontMatter: true };
    default:
      return null;
  }
}

function trackedFiles(root) {
  return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
}

// The index of the first line the header may occupy, preserving whatever a
// format needs to stay literally first.
function skipIndex(lines, style) {
  let i = 0;
  if (style.skipShebang && lines[0] && lines[0].startsWith("#!")) i = 1;
  if (style.skipXmlDecl) {
    for (let j = i; j < Math.min(i + 2, lines.length); j++) {
      if (/^<\?xml\b/i.test(lines[j] ?? "")) {
        i = j + 1;
        break;
      }
    }
  }
  if (style.skipDoctype) {
    for (let j = i; j < Math.min(i + 2, lines.length); j++) {
      if (/^<!doctype\b/i.test(lines[j] ?? "")) {
        i = j + 1;
        break;
      }
    }
  }
  if (style.skipFrontMatter && lines[0] === "---") {
    const close = lines.indexOf("---", 1);
    if (close !== -1) {
      i = close + 1;
      while (lines[i] === "") i += 1;
    }
  }
  if (style.skipStartuml && lines[0] === "@startuml") i = 1;
  return i;
}

function parseLine(line, style) {
  if (typeof line !== "string") return null;
  if (!line.startsWith(style.prefix) || !line.endsWith(style.suffix)) return null;
  return style.suffix ? line.slice(style.prefix.length, -style.suffix.length) : line.slice(style.prefix.length);
}

// The test reads every tracked file; on a 4-core machine running the whole parallel suite it can
// take many times its 0.4 s alone.
const TREE_WALK_TIMEOUT_MS = 60_000;

describe("licence headers", () => {
  it("every comment-capable tracked file carries the PolyForm identifier and the copyright line", { timeout: TREE_WALK_TIMEOUT_MS }, () => {
    const offenders = [];

    for (const path of trackedFiles(ROOT)) {
      if (isExcluded(path)) continue;
      const style = styleFor(path);
      if (!style) continue;

      const raw = readFileSync(resolve(ROOT, path), "utf8");
      const lines = raw.split(/\r?\n/);
      const i = skipIndex(lines, style);

      if (style.block) {
        const [open, spdxLine, copyrightLine, close] = lines.slice(i, i + 4);
        if (open !== "/*" || (close !== " */" && close !== "*/")) {
          offenders.push(`${path}: missing SPDX-License-Identifier header`);
          continue;
        }
        const identMatch = spdxLine?.match(/^ \* SPDX-License-Identifier:\s*(\S+)$/);
        if (!identMatch) {
          offenders.push(`${path}: missing SPDX-License-Identifier header`);
        } else if (identMatch[1] !== POLYFORM) {
          offenders.push(`${path}: header says ${identMatch[1]}, expected ${POLYFORM}`);
        }
        const expectedCopyrightLine = ` * ${COPYRIGHT}`;
        if (copyrightLine !== expectedCopyrightLine) {
          offenders.push(
            `${path}: copyright line is ${JSON.stringify(copyrightLine ?? null)}, expected ${JSON.stringify(expectedCopyrightLine)}`,
          );
        }
        continue;
      }

      const [spdxLine, copyrightLine] = lines.slice(i, i + 2);
      const spdxInner = parseLine(spdxLine, style);
      const identMatch = spdxInner?.match(/^SPDX-License-Identifier:\s*(\S+)$/);
      const expectedCopyrightLine = `${style.prefix}${COPYRIGHT}${style.suffix}`;

      if (!identMatch) {
        offenders.push(`${path}: missing SPDX-License-Identifier header`);
      } else if (identMatch[1] !== POLYFORM) {
        offenders.push(`${path}: header says ${identMatch[1]}, expected ${POLYFORM}`);
      }
      if (copyrightLine !== expectedCopyrightLine) {
        offenders.push(
          `${path}: copyright line is ${JSON.stringify(copyrightLine ?? null)}, expected ${JSON.stringify(expectedCopyrightLine)}`,
        );
      }
    }

    expect(offenders).toEqual([]);
  });
});

const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
const TRACKED = trackedFiles(ROOT);

function sectionOf(markdown, heading) {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  if (start === -1) throw new Error(`LICENSING.md has no section "${heading}"`);
  const end = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, end === -1 ? undefined : end);
}

function tableRows(section) {
  return [...section.matchAll(/^\| `([^`]+)` \| (.+?) \|$/gm)].map(([, name, licence]) => [name, licence]);
}

describe("third-party files", () => {
  it("carry no header of ours", () => {
    expect(TRACKED.filter((path) => isThirdParty(path) && read(path).slice(0, 500).includes(POLYFORM))).toEqual([]);
  });

  it("the published test report quotes our source with the licence of today", () => {
    const report = read("web/public/tests/test-report-web-test-local.json");
    const identifiers = [...report.matchAll(/SPDX-License-Identifier: ([\w.-]+)/g)].map(([, identifier]) => identifier);
    expect(identifiers.length).toBeGreaterThan(0);
    expect(new Set(identifiers)).toEqual(new Set([POLYFORM]));
  });

  it("each excluded path still names a tracked file", () => {
    expect(THIRD_PARTY_PATH_PREFIXES.filter((prefix) => !TRACKED.some((path) => path.startsWith(prefix)))).toEqual([]);
  });
});

describe("files under our header", () => {
  it("claim no other licence in their opening lines", { timeout: TREE_WALK_TIMEOUT_MS }, () => {
    const offenders = TRACKED.filter((path) => !isExcluded(path) && styleFor(path) && !path.endsWith(".md")).filter((path) => {
      const opening = read(path).split("\n").slice(0, 20).join("\n");
      return /licensed under the (?!PolyForm)[A-Z]\w* Licen[cs]e|LICENSE-(?:MIT|APACHE)/i.test(opening);
    });
    expect(offenders).toEqual([]);
  });
});

describe("licence metadata", () => {
  it("every package.json names the licence, and its lock file agrees", () => {
    for (const path of TRACKED.filter((name) => basename(name) === "package.json")) {
      const expected = path === "package.json" ? "SEE LICENSE IN LICENSE" : POLYFORM;
      expect(JSON.parse(read(path)).license, path).toBe(expected);
      const lock = path.replace(/package\.json$/, "package-lock.json");
      if (TRACKED.includes(lock)) expect(JSON.parse(read(lock)).packages[""].license, lock).toBe(expected);
    }
  });

  it("pom.xml names the licence and links to its text", () => {
    const licences = read("pom.xml").match(/<licenses>[\s\S]*?<\/licenses>/)?.[0];
    expect(licences).toContain("<name>PolyForm Internal Use License 1.0.0</name>");
    expect(licences).toContain("<url>https://github.com/diy-accounting-uk/diya-submit/blob/main/LICENSE</url>");
  });

  it("every image carries the licence label", () => {
    for (const path of TRACKED.filter((name) => basename(name) === "Dockerfile")) {
      expect(read(path), path).toContain(`org.opencontainers.image.licenses="${POLYFORM}"`);
    }
  });

  it("every plugin ships the repository's licence text, with one source address", () => {
    const copies = TRACKED.filter((path) => /^plugins\/[^/]+\/LICENSE$/.test(path));
    expect(copies).not.toEqual([]);
    // A plugin keeps the source address it was published with, which can differ from the repository's.
    const isSource = (line) => line.startsWith("Source: ");
    const terms = (path) =>
      read(path)
        .split("\n")
        .filter((line) => !isSource(line));
    for (const path of copies) {
      expect(terms(path), path).toEqual(terms("LICENSE"));
      expect(read(path).split("\n").filter(isSource), path).toHaveLength(1);
    }
  });
});

describe("copyright years", () => {
  it("are the same wherever a text names the company with a range of years", { timeout: TREE_WALK_TIMEOUT_MS }, () => {
    const range = /(?:©|&copy;|\(C\)) ?(\d{4}-\d{4}) DIY\b/gi;
    const offenders = [];
    for (const path of TRACKED) {
      if (isExcluded(path) || !(styleFor(path) || basename(path) === "NOTICE" || basename(path) === "LICENSE")) continue;
      for (const [text, years] of read(path).matchAll(range)) if (years !== "2006-2026") offenders.push(`${path}: ${text}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe("LICENSING.md", () => {
  const licensing = read("LICENSING.md");

  it("lists each top-level directory that holds a tracked file, and no other", () => {
    const listed = sectionOf(licensing, "Top-level directories")
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .flatMap((line) => [...line.split(" | ")[0].matchAll(/`([^`/]+)\/`/g)].map(([, name]) => name));
    const tracked = new Set(TRACKED.filter((path) => path.includes("/")).map((path) => path.split("/")[0]));
    expect(listed.sort()).toEqual([...tracked].sort());
  });

  it("lists each runtime dependency with the licence that the package declares", () => {
    const declared = Object.keys(JSON.parse(read("package.json")).dependencies).map((name) => [
      name,
      JSON.parse(read(`node_modules/${name}/package.json`)).license,
    ]);
    const byName = ([a], [b]) => (a < b ? -1 : 1);
    expect(tableRows(sectionOf(licensing, "Runtime dependencies")).sort(byName)).toEqual(declared.sort(byName));
  });

  it("lists each Java library that pom.xml puts in the CDK jars", () => {
    const pom = read("pom.xml").replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/, "");
    const dependencies = pom.slice(pom.indexOf("<dependencies>"), pom.indexOf("</dependencies>"));
    const shipped = [...dependencies.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)]
      .map(([, body]) => body)
      .filter((body) => !/<scope>(?:test|provided)<\/scope>/.test(body))
      .map((body) => `${body.match(/<groupId>(.+?)</)[1]}:${body.match(/<artifactId>(.+?)</)[1]}`);
    expect(
      tableRows(sectionOf(licensing, "Java libraries"))
        .map(([name]) => name)
        .sort(),
    ).toEqual(shipped.sort());
  });
});

describe("NOTICE", () => {
  const notice = read("NOTICE");
  const roots = new Set(TRACKED.map((path) => path.split("/")[0]));
  const pathsIn = (text) =>
    new Set(
      [...text.replace(/https?:\/\/\S+/g, "").matchAll(/(?<![\w@/-])\.?[\w-]+\/(?:[\w.*-]+\/?)*/g)]
        .map(([path]) => path.replace(/\.$/, ""))
        .filter((path) => roots.has(path.split("/")[0])),
    );
  const noticePaths = pathsIn(notice);

  it("names only paths that hold a tracked file", () => {
    expect(noticePaths.size).toBeGreaterThan(0);
    const stale = [...noticePaths].filter((path) => !TRACKED.some((tracked) => tracked.startsWith(path.split("*")[0])));
    expect(stale).toEqual([]);
  });

  it("names the same third-party paths as LICENSING.md", () => {
    const itemPaths = [...sectionOf(read("LICENSING.md"), "Third-party material").matchAll(/^- \*\*[\s\S]*?(?=^- \*\*|(?![\s\S]))/gm)]
      .map(([item]) => [...pathsIn(item)])
      .filter((paths) => paths.length > 0);
    expect(itemPaths.length).toBeGreaterThan(0);
    expect(itemPaths.filter((paths) => !paths.some((path) => noticePaths.has(path)))).toEqual([]);
    const licensingPaths = new Set(itemPaths.flat());
    expect([...noticePaths].filter((path) => !licensingPaths.has(path))).toEqual([]);
  });

  it("covers each path that the header check leaves to a third party", () => {
    const named = [...noticePaths].map((path) => path.split("*")[0]);
    expect(THIRD_PARTY_PATH_PREFIXES.filter((prefix) => !named.some((path) => path.startsWith(prefix) || prefix.startsWith(path)))).toEqual(
      [],
    );
  });

  it("names each font directory and each package that the DIYA-GL engine brings into the browser bundle", () => {
    const fontDirectories = new Set(TRACKED.filter((path) => path.endsWith(".woff2")).map((path) => `${dirname(path)}/`));
    expect([...fontDirectories].filter((path) => !noticePaths.has(path))).toEqual([]);
    const engine = JSON.parse(read("node_modules/@diy-accounting-uk/diya-gl/package.json"));
    const unnamed = Object.keys(engine.dependencies).filter((name) => !notice.toLowerCase().includes(name.toLowerCase()));
    expect(unnamed).toEqual([]);
  });
});
