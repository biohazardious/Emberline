/**
 * The addresses an app answers, read from its own source or from the OpenAPI document it serves, so
 * that a person can pick one instead of knowing them. A best effort: what is built at run time stays
 * unseen. Links are not followed and large files are not read, because agents write here.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppEndpoint } from '@emberline/protocol';

const FILE_MAX = 256 * 1024;
const MAX_DIRS = 300;
const MAX_FILES = 500;
export const MAX_ENDPOINTS = 100;
const SKIPPED = new Set([
  ...['node_modules', 'bin', 'obj', 'build', 'dist', 'target', 'out', 'venv', 'vendor', 'coverage'],
  ...['test', 'tests', '__tests__', 'spec', 'e2e', 'examples', 'docs'],
]);
const TEST_FILE = /(?:[._-](?:test|spec)\.\w+|Tests?\.\w+|_test\.\w+)$|^test_|^conftest\./;

type Reader = (source: string) => [method: string, route: string][];

const join = (...parts: string[]): string =>
  `/${parts
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .join('/')}`;

/** What a variable stands for, such as `const items = app.MapGroup("/items")`: the prefix of its routes. */
function prefixes(source: string, group: RegExp): (name: string) => string {
  const known = new Map<string, string>();
  for (const [, name, parent, prefix] of source.matchAll(group))
    known.set(name!, join(known.get(parent ?? '') ?? '', prefix!));
  return (name) => known.get(name) ?? '';
}

/** Routes of a class: its own prefix, and one method annotation for each. */
function classRoutes(
  source: string,
  prefix: RegExp,
  method: RegExp,
  /** The method's own part; with `!` in front it leaves the prefix of the class aside. */
  routeOf: (match: RegExpMatchArray) => string,
): [string, string][] {
  const heads = [...source.matchAll(prefix)];
  return [...source.matchAll(method)].map((match): [string, string] => {
    const head = heads.filter((h) => h.index < match.index).at(-1);
    const name = head?.[2] ?? '';
    const route = routeOf(match);
    const prefix = (head?.[1] ?? '').replace(/\[controller\]/gi, name.replace(/Controller$/, ''));
    return [match[1]!, route.startsWith('!') ? join(route.slice(1)) : join(prefix, route)];
  });
}

const dotnet: Reader = (source) => {
  const prefix = prefixes(source, /(\w+)\s*=\s*(\w+)\s*\.MapGroup\(\s*"([^"]*)"/g);
  const minimal = [...source.matchAll(/(\w+)\s*\.Map(Get|Post|Put|Delete|Patch)\(\s*"([^"]*)"/g)].map(
    ([, receiver, method, route]): [string, string] => [method!, join(prefix(receiver!), route!)],
  );
  const controllers = classRoutes(
    source,
    /\[Route\(\s*"([^"]*)"[^\]]*\](?:(?!\[Route\(|\[Http)[\s\S]){0,400}?\bclass\s+(\w+)/g,
    /\[Http(Get|Post|Put|Delete|Patch)(?:\(\s*(?:"([^"]*)")?[^\]]*\))?\](?:\s*\[Route\(\s*"([^"]*)")?/g,
    (match) => {
      const route = match[2] ?? match[3] ?? '';
      return /^~?\//.test(route) ? `!${route.replace(/^~/, '')}` : route;
    },
  );
  return [...minimal, ...controllers];
};

const node: Reader = (source) => {
  const mounted = new Map(
    [...source.matchAll(/\b(?:app|server)\.use\(\s*['"`](\/[^'"`]*)['"`]\s*,\s*(\w+)\s*\)/g)].map(
      ([, prefix, name]) => [name!, prefix!],
    ),
  );
  const calls = [
    ...source.matchAll(/\b(\w+)\s*\.\s*(get|post|put|patch|delete)(?:<[^(]*>)?\(\s*['"`](\/[^'"`]*)['"`]/g),
  ].flatMap(([, receiver, method, route]): [string, string][] =>
    // Any other receiver may be a client, such as axios, or a router whose place is not known here.
    /^(?:app|server|fastify)$/.test(receiver!) || mounted.has(receiver!)
      ? [[method!, join(mounted.get(receiver!) ?? '', route!)]]
      : [],
  );
  const nest = /@Controller\(/.test(source)
    ? classRoutes(
        source,
        /@Controller\(\s*(?:['"`]([^'"`]*)['"`])?[^)]*\)[\s\S]{0,200}?\bclass\s+(\w+)/g,
        /@(Get|Post|Put|Delete|Patch)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g,
        (match) => match[2] ?? '',
      )
    : [];
  return [...calls, ...nest];
};

const python: Reader = (source) => {
  const prefix = prefixes(
    source,
    /(\w+)\s*=\s*(APIRouter|Blueprint)\([^)]*?(?:url_)?prefix\s*=\s*['"]([^'"]*)['"]/g,
  );
  return [
    ...[...source.matchAll(/@(\w+)\.(get|post|put|patch|delete)\(\s*['"](\/[^'"]*)['"]/g)].map(
      ([, receiver, method, route]): [string, string] => [method!, join(prefix(receiver!), route!)],
    ),
    ...[...source.matchAll(/@(\w+)\.route\(\s*['"](\/[^'"]*)['"]([^)]*)\)/g)].flatMap(
      ([, receiver, route, rest]) => {
        const methods = [...(/methods\s*=\s*[[(]([^\])]*)/.exec(rest!)?.[1] ?? '').matchAll(/\w+/g)];
        return (methods.length > 0 ? methods.map(([m]) => m) : ['GET']).map((m): [string, string] => [
          m,
          join(prefix(receiver!), route!),
        ]);
      },
    ),
  ];
};

const java: Reader = (source) =>
  classRoutes(
    source,
    /@RequestMapping\(\s*(?:(?:value|path)\s*=\s*)?"([^"]*)"[^)]*\)(?:(?!@\w+Mapping)[\s\S]){0,300}?\bclass\s+(\w+)/g,
    /@(Get|Post|Put|Delete|Patch)Mapping\b(?:\(\s*(?:(?:value|path)\s*=\s*)?(?:"([^"]*)")?[^)]*\))?/g,
    (match) => match[2] ?? '',
  );

const go: Reader = (source) => [
  ...[...source.matchAll(/\.HandleFunc\(\s*"(?:(GET|POST|PUT|PATCH|DELETE) )?(\/[^"]*)"/g)].map(
    ([, method, route]): [string, string] => [method ?? 'GET', route!],
  ),
  ...[
    ...source.matchAll(/\b\w+\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\(\s*"(\/[^"]*)"/g),
  ].map(([, method, route]): [string, string] => [method!, route!]),
];

const READERS: Record<string, Reader> = {
  '.cs': dotnet,
  ...{ '.js': node, '.mjs': node, '.cjs': node, '.ts': node, '.mts': node },
  '.py': python,
  ...{ '.java': java, '.kt': java },
  '.go': go,
};

/** `/items/{id:int}`, `/items/:id` and `/items/<int:id>` read the same; null for what is no address. */
function plain(route: string): string | null {
  const own = route
    .replace(/\{\*{0,2}(\w+)[^}]*\}/g, '{$1}')
    .replace(/<(?:\w+:)?(\w+)>/g, '{$1}')
    .replace(/:(\w+)(?:\([^)]*\))?\??/g, '{$1}');
  return own.length <= 300 && /^\/[\w\-.~%{}/@+]*$/.test(own) ? own : null;
}

/** Without doubles, sorted: what a browser can open first. */
export function tidyEndpoints(found: Iterable<readonly [method: string, route: string]>): AppEndpoint[] {
  const seen = new Map<string, AppEndpoint>();
  for (const [name, route] of found) {
    const method = name.toUpperCase() as AppEndpoint['method'];
    const own = plain(route);
    if (own) seen.set(`${method} ${own}`, { method, path: own });
  }
  const order = (e: AppEndpoint) => (e.method !== 'GET' ? 2 : e.path.includes('{') ? 1 : 0);
  return [...seen.values()]
    .sort((a, b) => order(a) - order(b) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
    .slice(0, MAX_ENDPOINTS);
}

/** The endpoints the source below `root` names. */
export function readEndpoints(root: string): AppEndpoint[] {
  const found: [string, string][] = [];
  const queue = [''];
  let files = 0;
  for (let dirs = 0; queue.length > 0 && dirs < MAX_DIRS; dirs++) {
    const dir = queue.shift()!;
    let entries;
    try {
      entries = readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED.has(entry.name) && !/\.Tests?$/i.test(entry.name))
          queue.push(rel);
        continue;
      }
      const reader = READERS[path.extname(entry.name)];
      if (!reader || !entry.isFile() || TEST_FILE.test(entry.name) || ++files > MAX_FILES) continue;
      try {
        const file = path.join(root, rel);
        if (lstatSync(file).size > FILE_MAX) continue;
        const source = readFileSync(file, 'utf8').replace(/^\s*(?:\/\/|#(?!\[)|\*).*$/gm, '');
        found.push(...reader(source));
      } catch {
        // Gone or not readable: the others still count.
      }
    }
  }
  return tidyEndpoints(found);
}

/** The endpoints of an OpenAPI document; null when the text is none. */
export function openApiEndpoints(text: string): AppEndpoint[] | null {
  try {
    const { paths } = JSON.parse(text) as { paths?: Record<string, Record<string, unknown>> };
    if (typeof paths !== 'object' || paths === null) return null;
    return tidyEndpoints(
      Object.entries(paths).flatMap(([route, methods]) =>
        Object.keys(methods ?? {})
          .filter((method) => /^(?:get|post|put|patch|delete)$/.test(method))
          .map((method) => [method, route] as const),
      ),
    );
  } catch {
    return null;
  }
}
