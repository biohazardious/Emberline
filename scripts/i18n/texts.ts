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
