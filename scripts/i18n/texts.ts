/**
 * The English texts a language catalog has to cover, read from the source code. Used by the catalog
 * test and by `node scripts/i18n/missing.ts <language>`. See docs/TRANSLATING.md.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../..');

/** The source files under `dir`, without tests and their helpers (`test-utils.ts`). */
export function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter(
      (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|(^|\/)test-(?!accounts)|(^|\/)i18n\//.test(file),
    )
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

/** `value ?? 'words for none'` */
const isFallback = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;

const isEmpty = (node: ts.Expression) => ts.isStringLiteralLike(node) && node.text === '';

/** Every text an expression can be, with `{}` for each part that is not written out in it. */
function shapes(node: ts.Expression): string[] {
  const join = (left: string[], right: string[]) =>
    left.flatMap((a) => right.map((b) => a + b)).slice(0, MAX_VARIANTS);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return shapes(node.expression);
  if (ts.isConditionalExpression(node)) return [...shapes(node.whenTrue), ...shapes(node.whenFalse)];
  if (isFallback(node)) return [node.left, node.right].filter((side) => !isEmpty(side)).flatMap(shapes);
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

/** A text as the source code makes it: `{}` for each value, and whether that value holds words of its own. */
export interface MadeText {
  text: string;
  worded: boolean[];
}

const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
const LETTERS = /[A-Za-z]/;

/** Every text `node` can be; `isWorded` tells of a value whether it brings words of its own. */
function madeTexts(expression: ts.Expression, isWorded: (value: ts.Expression) => boolean): MadeText[] {
  const node = unwrap(expression);
  if (ts.isStringLiteralLike(node)) return [{ text: node.text, worded: [] }];
  if (ts.isConditionalExpression(node))
    return [node.whenTrue, node.whenFalse].flatMap((branch) => madeTexts(branch, isWorded));
  if (isFallback(node))
    return [node.left, node.right]
      .filter((side) => !isEmpty(side))
      .flatMap((side) => madeTexts(side, isWorded));
  if (isPlus(node))
    return madeTexts(node.left, isWorded).flatMap((left) =>
      madeTexts(node.right, isWorded).map((right) => ({
        text: left.text + right.text,
        worded: [...left.worded, ...right.worded],
      })),
    );
  if (ts.isTemplateExpression(node))
    return node.templateSpans.reduce<MadeText[]>(
      (texts, { expression: value, literal }) => {
        const values = madeTexts(value, isWorded);
        return texts.flatMap((left) =>
          values.map((right) => ({
            text: left.text + right.text + literal.text,
            worded: [...left.worded, ...right.worded],
          })),
        );
      },
      [{ text: node.head.text, worded: [] }],
    );
  return [{ text: '{}', worded: [isWorded(node)] }];
}

/** The function or the value that `name` stands for where `node` uses it; undefined for a parameter. */
function declarationOf(name: string, node: ts.Node): ts.FunctionDeclaration | ts.Expression | undefined {
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => p.name.getText() === name)) return undefined;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isCaseClause(scope)) continue;
    for (const statement of scope.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement;
      if (!ts.isVariableStatement(statement)) continue;
      for (const { name: own, initializer } of statement.declarationList.declarations)
        if (own.getText() === name) return initializer;
    }
  }
  return undefined;
}

/** The names of the parameters of the function `name` that `node` calls. */
function parametersOf(name: string, node: ts.Node): string[] {
  const called = declarationOf(name, node);
  return called && ts.isFunctionLike(called)
    ? (called as ts.SignatureDeclaration).parameters.map((p) => p.name.getText())
    : [];
}

/**
 * Every text that `file` answers in one of `fields`, set as a property or a constant or given to a
 * function whose parameter has that name. A value counts as worded when a call makes it: only a
 * value the interface translates too may be made that way (holdsMessage), or its words stay English.
 */
function answersIn(file: string, fields: readonly string[]): MadeText[] {
  const isCall = (value: ts.Expression) =>
    ts.isCallExpression(value) &&
    // Cuts an id short, or lists what an agent said.
    !(
      ts.isPropertyAccessExpression(value.expression) &&
      ['slice', 'join'].includes(value.expression.name.text)
    ) &&
    // The labels of holds have a test of their own.
    value.expression.getText() !== 'holdLabelOf';
  const found: MadeText[] = [];
  const add = (node: ts.Expression): void => {
    if (isFallback(node)) return [node.left, node.right].forEach(add);
    // A value handed on as it is: its own source is read where it is made.
    found.push(...madeTexts(node, isCall).filter(({ text, worded }) => text !== '{}' || worded[0]));
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) && node.initializer)
      if (fields.includes(node.name.getText())) add(node.initializer);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
      parametersOf(node.expression.text, node).forEach((name, i) => {
        const argument = node.arguments[i];
        if (argument && fields.includes(name)) add(argument);
      });
    ts.forEachChild(node, visit);
  };
  visit(parse(path.join(ROOT, file)));
  return found;
}

/** What the merge check says: its reasons and the summaries of its checks. */
export const mergeCheckTexts = (): MadeText[] =>
  answersIn('apps/core/src/review/merge-check.ts', ['text', 'summary']);

/** Why a run is held, and the ways out of it. */
export const recoveryTexts = (): MadeText[] =>
  answersIn('apps/core/src/runs/recovery.ts', ['why', 'label', 'detail', 'button']);

/** A message with the texts it can be, and what its values can say in words, as far as its file tells. */
export interface PlacedMessage {
  at: string;
  texts: MadeText[];
  says: string[];
}

/** Values whose words are a name, a size or an id, which read the same in every language. */
const NAMES = /^(branch|label|short|RUN_PREFIX|sizeText|formatBytes|personaLabel)\b/;
const WORD = /[A-Za-z]{2}/;

/** The texts a value can be: written out where it stands, or in the constant or function it names. */
function textsOf(value: ts.Expression, depth = 0): string[] {
  const node = unwrap(value);
  if (depth > 5) return [];
  const next = (expression: ts.Expression) => textsOf(expression, depth + 1);
  if (isFallback(node)) return [node.left, node.right].flatMap(next);
  if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse].flatMap(next);
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || isPlus(node))
    return madeTexts(node, () => false).map(({ text }) => text);
  const name = ts.isCallExpression(node) ? node.expression : node;
  const made = ts.isIdentifier(name) ? declarationOf(name.text, node) : undefined;
  if (!made) return [];
  if (!ts.isFunctionLike(made)) return next(made);
  const { body } = made as ts.FunctionLikeDeclaration;
  if (!body) return [];
  if (!ts.isBlock(body)) return next(body);
  const answers: string[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isReturnStatement(child) && child.expression) answers.push(...next(child.expression));
    if (!ts.isFunctionLike(child)) ts.forEachChild(child, visit);
  };
  visit(body);
  return answers;
}

/** Every text of core, the adapters and the protocol package that has values in it. */
export function placedMessages(): PlacedMessage[] {
  const found: PlacedMessage[] = [];
  for (const file of MESSAGE_SOURCES.flatMap(sourceFiles)) {
    const source = parse(file);
    const visit = (node: ts.Node): void => {
      if (ts.isTemplateExpression(node) || isPlus(node)) {
        const says = new Set<string>();
        const texts = madeTexts(node, (value) => {
          if (NAMES.test(value.getText())) return false;
          const words = textsOf(value).filter((text) => WORD.test(text));
          for (const text of words) says.add(text);
          return words.length > 0;
        }).filter(({ text }) => WORD.test(text));
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        found.push({ at: `${path.relative(ROOT, file)}:${line + 1}`, texts, says: [...says] });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** Asks whether there is one of something, or tells how many more there are. */
const COUNTS = /=== 1\s*\?|\} more\b/;

/**
 * Every text of core that counts something in words (`1 file` or `3 files`, `a, b and 3 more`),
 * itself or in a value that a function or a constant of its file makes, by the place it is written.
 */
export function countedTexts(): (MadeText & { at: string })[] {
  const counts = (node: ts.Expression): boolean =>
    (ts.isTemplateExpression(node) || ts.isConditionalExpression(node) || isPlus(node)) &&
    COUNTS.test(node.getText()) &&
    madeTexts(node, () => false).some(({ text }) => LETTERS.test(text));
  /** Whether a value is a counted text that a function or a constant makes. */
  const isCounted = (value: ts.Expression): boolean => {
    const name = ts.isCallExpression(value) ? value.expression : value;
    const made = ts.isIdentifier(name) ? declarationOf(name.text, value) : undefined;
    if (!made) return false;
    if (ts.isFunctionDeclaration(made))
      return Boolean(
        made.body?.statements.some(
          (s) => ts.isReturnStatement(s) && s.expression && counts(unwrap(s.expression)),
        ),
      );
    const text = ts.isArrowFunction(made) ? (ts.isBlock(made.body) ? undefined : made.body) : made;
    return text !== undefined && (counts(unwrap(text)) || isCounted(unwrap(text)));
  };

  const found: (MadeText & { at: string })[] = [];
  for (const file of sourceFiles('apps/core/src')) {
    const source = parse(file);
    const visit = (node: ts.Node): void => {
      if (ts.isTemplateExpression(node) || ts.isConditionalExpression(node) || isPlus(node)) {
        const made = madeTexts(node, isCounted);
        if (counts(node) || made.some(({ worded }) => worded.includes(true))) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          const at = `${path.relative(ROOT, file)}:${line + 1}`;
          found.push(...made.filter(({ text }) => LETTERS.test(text)).map((m) => ({ ...m, at })));
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** The messages of the code hygiene and secret audit, which the merge check passes on. */
export function auditMessages(): MadeText[] {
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
  return [...found].map((text) => ({ text, worded: [] }));
}
