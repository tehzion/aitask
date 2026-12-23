/// <reference types="node" />
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Keeps the parts of the app separate, so one part can change without breaking
// the others. A file may import from its own layer or a lower one:
//   types < lib, mock (demo data) < store < hooks, components, modules < pages < app
const LAYERS: Record<string, number> = { types: 0, lib: 1, store: 2, mock: 1, hooks: 3, components: 3, modules: 3, pages: 4, app: 5 };

// Upward imports that existed when this check was added. Do not add to this
// list: move the shared code down a layer instead. Remove a line once fixed.
const KNOWN_UPWARD = [
  'src/lib/actionFeedback.ts -> src/store/useToastStore.ts',
  'src/lib/secureWorkspace.ts -> src/modules/notifications/services/secureNotifications.ts',
  'src/lib/secureWorkspace.ts -> src/store/taskReviewActions.ts',
  'src/lib/secureWorkspace.ts -> src/store/useToastStore.ts',
  'src/lib/taskOutputUpload.ts -> src/store/index.ts',
  'src/lib/taskStatusFeedback.ts -> src/store/index.ts',
  'src/store/storeRules.ts -> src/modules/notifications/services/notificationCenter.ts',
];

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
type Import = { to: string; load: boolean };

const sourceFiles = (folder: string): string[] => readdirSync(resolve(root, folder), { withFileTypes: true }).flatMap(entry => {
  const path = `${folder}/${entry.name}`;
  if (entry.isDirectory()) return path === 'src/test' ? [] : sourceFiles(path);
  return /\.tsx?$/.test(path) && !/\.(test|d)\.tsx?$/.test(path) ? [path] : [];
});

const resolveImport = (from: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]
    .find(path => existsSync(resolve(root, path)) && statSync(resolve(root, path)).isFile() && /\.tsx?$/.test(path));
};

// `load` is false for type-only and on-demand imports: neither runs while the
// importing file is starting, so neither can cause a loading loop.
export const readImports = (path: string, text: string): { specifier: string; load: boolean }[] => {
  const found: { specifier: string; load: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const names = ts.isImportDeclaration(node)
        ? (clause?.namedBindings && ts.isNamedImports(clause.namedBindings) && !clause.name ? clause.namedBindings.elements : undefined)
        : (node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : undefined);
      const typeOnly = (ts.isExportDeclaration(node) ? node.isTypeOnly : clause?.isTypeOnly)
        || Boolean(names?.length && names.every(name => name.isTypeOnly));
      found.push({ specifier: node.moduleSpecifier.text, load: !typeOnly });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) {
      found.push({ specifier: node.arguments[0].text, load: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
};

const buildGraph = () => new Map(sourceFiles('src').map((path): [string, Import[]] => [
  path,
  readImports(path, readFileSync(resolve(root, path), 'utf8')).flatMap(({ specifier, load }) => {
    const to = resolveImport(path, specifier);
    return to ? [{ to, load }] : [];
  }),
]));

export const findLoop = (graph: Map<string, Import[]>): string[] => {
  const done = new Set<string>();
  const trail: string[] = [];
  const walk = (path: string): string[] | null => {
    if (trail.includes(path)) return [...trail.slice(trail.indexOf(path)), path];
    if (done.has(path)) return null;
    trail.push(path);
    for (const { to, load } of graph.get(path) || []) {
      const loop = load ? walk(to) : null;
      if (loop) return loop;
    }
    trail.pop();
    done.add(path);
    return null;
  };
  for (const path of graph.keys()) {
    const loop = walk(path);
    if (loop) return loop;
  }
  return [];
};

describe('import rules', () => {
  const graph = buildGraph();

  it('has no import loops', () => {
    expect(graph.size).toBeGreaterThan(200);
    expect(findLoop(graph)).toEqual([]);
  });

  it('only imports from the same layer or a lower one', () => {
    const layer = (path: string) => LAYERS[path.split('/')[1]];
    const upward = [...graph].flatMap(([from, imports]) => imports
      .filter(({ to }) => layer(from) !== undefined && layer(to) !== undefined && layer(to) > layer(from))
      .map(({ to }) => `${from} -> ${to}`));
    expect([...new Set(upward)].sort()).toEqual(KNOWN_UPWARD);
  });

  it('notices a loop but allows type-only and on-demand imports', () => {
    const link = (to: string, load = true): Import[] => [{ to, load }];
    expect(findLoop(new Map([['a', link('b')], ['b', link('a')]]))).toEqual(['a', 'b', 'a']);
    expect(findLoop(new Map([['a', link('b')], ['b', link('a', false)]]))).toEqual([]);
    expect(readImports('x.ts', "import a from './a'; import type { B } from './b'; import { type C } from './c'; export * from './d'; const e = import('./e');"))
      .toEqual([['./a', true], ['./b', false], ['./c', false], ['./d', true], ['./e', false]].map(([specifier, load]) => ({ specifier, load })));
  });
});
