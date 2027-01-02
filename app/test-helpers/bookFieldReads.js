// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test-helpers/bookFieldReads.js
// The fields of a DIYA-GL book that a source file reads, found in its syntax tree and named by the engine's published
// schemas. A value is followed from a book or its lines (by name, or by the field it was taken from) through constants,
// parameters, destructuring, loops and array callbacks. A field whose name has the "diya-gl:" prefix is found anywhere,
// because the prefix belongs to the format alone.

import { nodeResourceLoader, SCHEMA_RESOURCES, SCHEMA_VERSIONS } from "@diy-accounting-uk/diya-gl/dist/app/lib/app-resources.js";
import { parse } from "espree";

const BOOK_NAMES = new Set(["book"]);
const LINES_NAMES = new Set(["lines", "bookLines"]);
const LINE_NAMES = new Set(["line"]);
const ITEM_CALLBACKS = new Set(["map", "filter", "find", "findIndex", "some", "every", "flatMap", "forEach", "findLast", "reduce"]);
const SAME_ITEMS = new Set(["filter", "slice", "toSorted", "sort", "toReversed", "reverse", "concat"]);
const ONE_ITEM = new Set(["find", "findLast", "at", "pop", "shift"]);

const resolved = (root, schema) => {
  let at = schema;
  while (at?.$ref)
    at = at.$ref
      .slice(2)
      .split("/")
      .reduce((value, step) => value[step], root);
  return at;
};

/**
 * Every field of a schema version as a path ("employees[].name", "accounts.*.*.diya-gl:ukPropertyField"), the line's
 * fields under "lines[]".
 * @param {string} version - "v2" to the latest
 * @returns {Promise<Set<string>>}
 */
export async function fieldsOfFormat(version) {
  const paths = new Set();
  const walk = (root, schema, path, depth) => {
    const at = resolved(root, schema);
    if (!at || depth > 9) return;
    for (const [name, child] of Object.entries(at.properties ?? {})) {
      const childPath = path ? `${path}.${name}` : name;
      paths.add(childPath);
      walk(root, child, childPath, depth + 1);
    }
    const anyNamed = [...Object.values(at.patternProperties ?? {}), at.additionalProperties].filter((child) => child && child !== true);
    for (const child of anyNamed) walk(root, child, path ? `${path}.*` : "*", depth + 1);
    for (const part of [...(at.allOf ?? []), ...(at.anyOf ?? []), ...(at.oneOf ?? [])]) walk(root, part, path, depth + 1);
    if (at.items) walk(root, at.items, `${path}[]`, depth + 1);
  };
  const [book, lines] = await Promise.all(
    ["book", "lines"].map(async (kind) => JSON.parse(await nodeResourceLoader().readText(SCHEMA_RESOURCES[version][kind]))),
  );
  walk(book, book, "", 0);
  walk(lines, lines, "lines[]", 0);
  return paths;
}

/** The first format ("v2" to the latest) that has each field. */
export async function firstFormatOfFields() {
  const first = new Map();
  for (const version of SCHEMA_VERSIONS) for (const path of await fieldsOfFormat(version)) if (!first.has(path)) first.set(path, version);
  return first;
}

const isFunction = (node) => /^(Arrow)?Function(Expression|Declaration)?$/.test(node?.type ?? "");

/**
 * @param {string} source - an ES module or a classic script
 * @param {Map<string, string>|Set<string>} fields - the paths of the schemas
 * @returns {string[]} the paths that the source reads, sorted. A prefixed name that no followed value gives a place to is
 *   answered as each path that ends in it, or as the bare name when no schema has it.
 */
export function bookFieldReads(source, fields) {
  const isArray = (path) => [...fields.keys()].some((field) => field.startsWith(`${path}[]`));
  const known = (path) => fields.has(path);
  const isOpen = (path) => [...fields.keys()].some((field) => field.startsWith(`${path}.*`));
  const reads = new Set();
  const placed = new Set();
  const prefixed = new Map();
  const constants = new Map();
  const tree = parse(source, { ecmaVersion: "latest", sourceType: "module", range: true });

  const child = (path, name) => {
    const next = path === "" ? name : `${path}.${name}`;
    if (known(next)) {
      reads.add(next);
      return next;
    }
    return isOpen(path) ? `${path}.*` : undefined;
  };
  const byName = (name) => {
    if (BOOK_NAMES.has(name)) return "";
    if (LINES_NAMES.has(name)) return "lines";
    if (LINE_NAMES.has(name)) return "lines[]";
    return undefined;
  };
  const nameOfKey = (node, computed) => {
    if (!computed && node.type === "Identifier") return node.name;
    if (node.type === "Literal") return String(node.value);
    if (node.type === "Identifier") return constants.get(node.name);
    return undefined;
  };

  function bind(pattern, path, scope) {
    if (!pattern) return;
    if (pattern.type === "AssignmentPattern") {
      bind(pattern.left, path, scope);
      return;
    }
    if (pattern.type === "Identifier") {
      scope.set(pattern.name, path ?? byName(pattern.name));
      return;
    }
    if (pattern.type === "ArrayPattern") {
      for (const element of pattern.elements) bind(element, path !== undefined && isArray(path) ? `${path}[]` : undefined, scope);
      return;
    }
    if (pattern.type !== "ObjectPattern") return;
    // A parameter that takes a book apart has no name that says so: its fields do, when each one is a field of a book.
    const names = pattern.properties.map((property) => property.key && nameOfKey(property.key, property.computed));
    const isOfBook = names.every((name) => name !== undefined && known(name) && !LINES_NAMES.has(name));
    for (const property of pattern.properties) {
      if (property.type === "RestElement") {
        bind(property.argument, path, scope);
        continue;
      }
      const name = nameOfKey(property.key, property.computed);
      if (property.key.type === "Literal") placed.add(property.key);
      const from = path ?? (isOfBook ? "" : undefined);
      bind(property.value, from === undefined || name === undefined ? undefined : child(from, name), scope);
    }
  }

  function pathOfMember(node, scope) {
    const object = pathOf(node.object, scope);
    const name = nameOfKey(node.property, node.computed);
    if (object === undefined) {
      if (name === "book") return "";
      return name === "lines" && !node.computed ? "lines" : undefined;
    }
    if (isArray(object)) return node.computed ? `${object}[]` : undefined;
    if (name === "book" && !known(object ? `${object}.book` : "book")) return "";
    if (name === undefined) return isOpen(object) ? `${object}.*` : undefined;
    const field = child(object, name);
    if (field !== undefined && node.property.type === "Literal") placed.add(node.property);
    return field;
  }

  function pathOfCall({ callee, arguments: given }, scope) {
    if (callee.type !== "MemberExpression") return undefined;
    const method = nameOfKey(callee.property, callee.computed);
    if (callee.object.type === "Identifier" && callee.object.name === "Object" && ["values", "entries"].includes(method)) {
      const object = pathOf(given[0], scope);
      return object !== undefined && isOpen(object) ? `${method}:${object}.*` : undefined;
    }
    const object = pathOf(callee.object, scope);
    if (object === undefined || !isArray(object)) return undefined;
    if (SAME_ITEMS.has(method)) return object;
    return ONE_ITEM.has(method) ? `${object}[]` : undefined;
  }

  const inner = (node, scope) => pathOf(node.expression ?? node.argument, scope);
  const PATHS = {
    Identifier: (node, scope) => (scope.has(node.name) ? scope.get(node.name) : byName(node.name)),
    ChainExpression: inner,
    AwaitExpression: inner,
    SpreadElement: inner,
    LogicalExpression: (node, scope) => pathOf(node.left, scope) ?? pathOf(node.right, scope),
    ConditionalExpression: (node, scope) => pathOf(node.consequent, scope) ?? pathOf(node.alternate, scope),
    ObjectExpression: (node, scope) =>
      pathOf(
        node.properties.find(({ type }) => type === "SpreadElement"),
        scope,
      ),
    MemberExpression: pathOfMember,
    CallExpression: pathOfCall,
  };
  function pathOf(node, scope) {
    return PATHS[node?.type]?.(node, scope);
  }

  const itemOf = (path) => {
    if (path?.startsWith("values:")) return { value: path.slice("values:".length) };
    if (path?.startsWith("entries:")) return { entry: path.slice("entries:".length) };
    return path !== undefined && isArray(path) ? { value: `${path}[]` } : {};
  };
  const bindItem = (pattern, path, scope) => {
    const { value, entry } = itemOf(path);
    if (entry !== undefined && pattern?.type === "ArrayPattern") {
      bind(pattern.elements[0], undefined, scope);
      bind(pattern.elements[1], entry, scope);
    } else bind(pattern, value, scope);
  };

  function visitFunction(node, scope) {
    const within = new Map(scope);
    for (const param of node.params) bind(param, undefined, within);
    visitBody(node, within);
  }

  function visitCall(node, scope) {
    pathOf(node, scope);
    visit(node.callee, scope);
    const method = node.callee.type === "MemberExpression" ? nameOfKey(node.callee.property, node.callee.computed) : undefined;
    const items = ITEM_CALLBACKS.has(method) ? pathOf(node.callee.object, scope) : undefined;
    for (const argument of node.arguments) {
      if (items === undefined || !isFunction(argument)) {
        visit(argument, scope);
        continue;
      }
      const within = new Map(scope);
      const itemAt = method === "reduce" ? 1 : 0;
      argument.params.forEach((param, index) => (index === itemAt ? bindItem(param, items, within) : bind(param, undefined, within)));
      visitBody(argument, within);
    }
  }

  const VISITS = {
    VariableDeclarator(node, scope) {
      if (node.id.type === "Identifier" && node.init?.type === "Literal" && typeof node.init.value === "string")
        constants.set(node.id.name, node.init.value);
      visit(node.init, scope);
      bind(node.id, pathOf(node.init, scope), scope);
    },
    ForOfStatement(node, scope) {
      visit(node.right, scope);
      const within = new Map(scope);
      const target = node.left.type === "VariableDeclaration" ? node.left.declarations[0].id : node.left;
      bindItem(target, pathOf(node.right, scope), within);
      visit(node.body, within);
    },
    AssignmentExpression(node, scope) {
      visit(node.right, scope);
      const { left } = node;
      if (node.operator !== "=" || left.type !== "MemberExpression") {
        visit(left, scope);
        return;
      }
      // A field that is written is no read, and the object that holds it is one.
      if (left.property.type === "Literal") placed.add(left.property);
      visit(left.object, scope);
      if (left.computed) visit(left.property, scope);
    },
    MemberExpression(node, scope) {
      pathOf(node, scope);
      visit(node.object, scope);
      if (node.computed) visit(node.property, scope);
    },
    CallExpression: visitCall,
    Property(node, scope) {
      if (node.key.type === "Literal") placed.add(node.key);
      if (node.computed) visit(node.key, scope);
      visit(node.value, scope);
    },
    Literal(node) {
      if (typeof node.value === "string" && /^diya-gl:[A-Za-z0-9]+$/.test(node.value)) prefixed.set(node, node.value);
    },
  };

  function visit(node, scope) {
    if (!node || typeof node.type !== "string") return;
    if (isFunction(node)) {
      visitFunction(node, scope);
      return;
    }
    if (VISITS[node.type]) {
      VISITS[node.type](node, scope);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "range") continue;
      for (const part of Array.isArray(value) ? value : [value]) visit(part, scope);
    }
  }
  function visitBody(fn, scope) {
    for (const param of fn.params) if (param.type === "AssignmentPattern") visit(param.right, scope);
    visit(fn.body, scope);
  }

  visit(tree, new Map());
  const names = [...fields.keys()];
  for (const [node, name] of prefixed) {
    if (placed.has(node)) continue;
    const ending = names.filter((path) => path === name || path.endsWith(`.${name}`));
    if (ending.some((path) => reads.has(path))) continue;
    for (const path of ending.length > 0 ? ending : [name]) reads.add(path);
  }
  return [...reads].sort();
}
