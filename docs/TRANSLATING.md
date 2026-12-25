# Translating Emberline

English is the source language: the code holds the English texts, and a language is a catalog from each English text to its translation. A text that a catalog lacks shows in English, so nothing breaks while a translation is unfinished. Turkish is the first translation.

People choose the language under **Settings → General** or on the sign-in page. The choice is saved on the server and is the same for every device; notifications use it too. A browser keeps a copy only to show the right language before it has asked the server, and on the sign-in page.

## What is translated

- The whole interface, and the messages core sends to it: errors, holds, notices and statuses.
- Notifications.

Agents are told to write what a person reads (answers, questions, summaries, findings, task titles) in the language chosen in Settings; code, comments, commit messages and documentation keep the project's own. What agents read stays in English: prompts, the project files Emberline writes, commit messages and the notes in tickets. Logs, the command line and the output of tools stay as they are as well.

## The two catalogs of a language

| File                                       | Holds                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| `apps/web/src/i18n/<language>.ts`          | The texts written in the web app.                                         |
| `packages/protocol/src/i18n/<language>.ts` | The messages of core, and the labels and options of the protocol package. |

The key is the English text exactly as it is in the code. Values stand in braces and tags mark a link or an emphasis. Keep both, in whatever order the sentence needs:

```ts
'Saved {key} to the Backlog.': '{key} Backlog\'a kaydedildi.',
```

A key such as `state|Open` has a context before the bar, for a word that needs a different translation in different places. Translate only what follows the bar.

If the language has several plural forms, give them by the categories of [`Intl.PluralRules`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules) and name the value that decides:

```ts
'{n} files': { by: 'n', one: '{n} plik', few: '{n} pliki', other: '{n} plików' },
```

## Writing interface code

Wrap each text a person reads, from `apps/web/src/i18n`:

- `t('Saved {key}', { key })` for plain text. Write the text out in the call, so that the checks find it. Never glue a sentence together from pieces.
- `tx('Read <link>the notes</link>', { link: <a href={url} /> })` when a part of the text is an element.
- `tc('state', 'Open')` for a word that means different things in different places.
- `tServer(message)` for a finished message that came from core.

Then add the translation to each catalog. In core, write the message in English as before, and add it to the protocol catalog with a name in braces for each value. A value named `error`, `message`, `reason`, `detail`, `problem`, `hint`, `note` or `list` is itself translated if the catalog knows it; every other value stays as it is. A value named `n` is a whole number. Write a counted text out in full for one and for many, and give a value that ends in "and 3 more" the name `list`.

Two commands help:

```sh
node scripts/i18n/missing.ts tr      # the interface texts Turkish does not have yet
pnpm vitest run scripts/i18n         # the checks CI runs on every catalog
```

The checks fail when an interface text has no translation, when a key is no longer in the code (a changed English text needs its key changed too), and when a translation lost a value or a tag. They can't tell that a new message of core has no translation, so look for those when you add one.

## Adding a language

1. Add its code and its own name to `LANGUAGES` and `Language` in `packages/protocol/src/i18n/translate.ts`.
2. Create the two catalogs. `node scripts/i18n/missing.ts <language>` lists the interface texts; copy the keys of the messages from `packages/protocol/src/i18n/tr.ts`.
3. Add the language to `CATALOGS` in `apps/web/src/i18n/index.ts` and in `apps/core/src/i18n.ts`.
4. Export the protocol catalog in `packages/protocol/package.json` and add its alias in `vitest.config.ts`, next to the Turkish one.
5. Look at the pages on a phone and on a desktop. Texts are often longer than in English.

A language written from right to left needs work on the styles first.
