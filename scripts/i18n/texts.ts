/**
 * The English texts a language catalog has to cover, read from the source code. Used by the catalog
 * test and by `node scripts/i18n/missing.ts <language>`. See docs/TRANSLATING.md.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../..');

/** The source files under `dir`, without tests. */
export function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|(^|\/)test-|(^|\/)i18n\//.test(file))
    .map((file) => path.join(ROOT, dir, file))
    .sort();
}

const parse = (file: string) =>
  ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

/** Every text an expression can be when it is made of literals and conditions; others give nothing. */
function literals(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return literals(node.expression);
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  return [];
}

/** The texts of the web app's `t`, `tx` and `tc` calls; one with a context is `context|text`. */
export function interfaceTexts(): Set<string> {
  const texts = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const [first, second] = node.arguments;
      const name = node.expression.text;
      if ((name === 't' || name === 'tx') && first) for (const text of literals(first)) texts.add(text);
      if (name === 'tc' && first && second && ts.isStringLiteralLike(first))
        for (const text of literals(second)) texts.add(`${first.text}|${text}`);
    }
    ts.forEachChild(node, visit);
  };
  for (const file of sourceFiles('apps/web/src')) visit(parse(file));
  return texts;
}

/** Where the messages of the second catalog (packages/protocol/src/i18n) are written. */
const MESSAGE_SOURCES = [
  'apps/core/src',
  'apps/ptyd/src',
  'packages/protocol/src',
  'packages/adapter-claude/src',
  'packages/adapter-codex/src',
  'packages/adapter-opencode/src',
  'packages/adapter-sdk/src',
];
/** One text with many conditions in it would give too many variants. */
const MAX_VARIANTS = 64;

/** `text` with every value as `{}`: a catalog names its values, the source code computes them. */
export const shapeOf = (text: string): string => text.replace(/\{\w*\}/g, '{}');

const isPlus = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** Every text an expression can be, with `{}` for each part that is not written out in it. */
function shapes(node: ts.Expression): string[] {
  const join = (left: string[], right: string[]) =>
    left.flatMap((a) => right.map((b) => a + b)).slice(0, MAX_VARIANTS);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return shapes(node.expression);
  if (ts.isConditionalExpression(node)) return [...shapes(node.whenTrue), ...shapes(node.whenFalse)];
  if (isPlus(node)) return join(shapes(node.left), shapes(node.right));
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce(
      (texts, span) => join(join(texts, ['{}', ...shapes(span.expression)]), [span.literal.text]),
      [node.head.text],
    );
  }
  return ['{}'];
}

/** A script that core holds as text (the browser daemon's), whose messages people read too. */
const scriptIn = (node: ts.TemplateExpression) =>
  ts.createSourceFile(
    'script.mjs',
    node.head.text + node.templateSpans.map((span) => `null${span.literal.text}`).join(''),
    ts.ScriptTarget.Latest,
    true,
  );

/** The shape of every text written in core, the adapters and the protocol package. */
export function messageShapes(): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || isPlus(node))
      for (const text of shapes(node)) found.add(text);
    if (ts.isTemplateExpression(node) && node.head.text.startsWith('#!')) visit(scriptIn(node));
    ts.forEachChild(node, visit);
  };
  for (const file of MESSAGE_SOURCES.flatMap(sourceFiles)) visit(parse(file));
  return found;
}

/** The names of the parameters of the function `name` that `node` can call, from the nearest scope out. */
function parametersOf(name: string, node: ts.Node): string[] {
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const { name: own, initializer } of statement.declarationList.declarations)
        if (own.getText() === name && initializer && ts.isArrowFunction(initializer))
          return initializer.parameters.map((p) => p.name.getText());
    }
  }
  return [];
}

/**
 * Every text the merge check (apps/core/src/review/merge-check.ts) answers: its reasons and the
 * summaries of its checks. A value is `{}`; one that puts words together, such as a call, is kept as
 * it is written, so that no catalog has it: a translation would leave those words in English.
 */
export function mergeCheckTexts(): Set<string> {
  const found = new Set<string>();
  const add = (node: ts.Expression): void => {
    if (ts.isParenthesizedExpression(node)) add(node.expression);
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(add);
    else if (ts.isStringLiteralLike(node)) found.add(node.text);
    else if (ts.isTemplateExpression(node)) {
      const value = ({ expression: e }: ts.TemplateSpan) =>
        ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? '{}' : `{${e.getText()}}`;
      found.add(node.head.text + node.templateSpans.map((s) => value(s) + s.literal.text).join(''));
    } else found.add(`{${node.getText()}}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ['text', 'summary'].includes(node.name.getText()))
      add(node.initializer);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const summary = node.arguments[parametersOf(node.expression.text, node).indexOf('summary')];
      if (summary) add(summary);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(path.join(ROOT, 'apps/core/src/review/merge-check.ts')));
  return found;
}

/** The messages of the code hygiene and secret audit, which the merge check passes on. */
export function auditMessages(): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'message') {
      const { initializer: message } = node;
      // Taken over from another finding of the same file.
      if (!ts.isPropertyAccessExpression(message)) for (const text of shapes(message)) found.add(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(path.join(ROOT, 'apps/core/src/factory/slop-guard.ts')));
  return found;
}
