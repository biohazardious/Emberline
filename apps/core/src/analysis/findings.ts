/** What the scanners found, in words a person understands and in an order they can work through. */
import type { AnalysisTopic, FindingLevel } from '@emberline/protocol';
import { compareVersions, isVersion } from '../updates/versions.js';

/** A finding before it is stored. `mark` tells it from the others, now and in the next analysis. */
export interface FoundThing {
  level: FindingLevel;
  problem: string;
  fix: string;
  why: string;
  file: string | null;
  line: number | null;
  detail: string;
  mark: string;
  /** How many places or vulnerabilities it stands for, where that can grow. */
  places: number | null;
  /** Who found it, when it was not the one that looked now. */
  by?: string;
}

const MAX_FINDINGS = 200;
const ORDER: Record<FindingLevel, number> = { urgent: 0, important: 1, minor: 2 };

export const byLevel = (a: { level: FindingLevel }, b: { level: FindingLevel }): number =>
  ORDER[a.level] - ORDER[b.level];

/** Tests and examples do not run for anyone. */
const IS_EXAMPLE =
  /(^|\/)(tests?|__tests__|specs?|fixtures?|mocks?|__mocks__|examples?|samples?|e2e)\/|\.(test|spec)\.\w+$/i;
const lower = (level: FindingLevel): FindingLevel => (level === 'urgent' ? 'important' : 'minor');
const inPlace = (level: FindingLevel, file: string): FindingLevel =>
  IS_EXAMPLE.test(file) ? lower(level) : level;

const sorted = (found: FoundThing[]): FoundThing[] => found.sort(byLevel).slice(0, MAX_FINDINGS);

export interface PackageFound {
  file: string;
  id: string;
  name: string;
  version: string;
  /** "1.2.4, 2.0.1": one for each line of releases. */
  fixed: string;
  severity: string;
  title: string;
}

const SEVERITY = ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/** The smallest version that has the fix, of the same major version where there is one. */
function fixedIn(installed: string, fixed: string): string | null {
  const versions = fixed
    .split(',')
    .map((v) => v.trim().replace(/^[>=\s]+/, ''))
    .filter((v) => isVersion(v) && compareVersions(v, installed) > 0)
    .sort(compareVersions);
  const major = (v: string) => /\d+/.exec(v)?.[0];
  return versions.find((v) => major(v) === major(installed)) ?? versions[0] ?? null;
}

export function packageFindings(found: readonly PackageFound[]): FoundThing[] {
  const groups = new Map<string, PackageFound[]>();
  for (const one of found) {
    const key = [one.file, one.name, one.version].join('\0');
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  return sorted(
    [...groups.values()].map((group) => {
      const all = group.toSorted((a, b) => SEVERITY.indexOf(b.severity) - SEVERITY.indexOf(a.severity));
      const { name, version, file, severity, title, id } = all[0]!;
      const ids = [...new Set(all.map((v) => v.id))];
      const fixes = all.map((v) => fixedIn(v.version, v.fixed));
      const newest = fixes
        .filter((v) => v !== null)
        .sort(compareVersions)
        .at(-1);
      const rest = fixes.some((v) => v === null);
      const n = ids.length;
      return {
        level: severity === 'CRITICAL' ? 'urgent' : severity === 'HIGH' ? 'important' : 'minor',
        problem:
          n === 1
            ? `The package ${name} ${version} has a known vulnerability.`
            : `The package ${name} ${version} has ${n} known vulnerabilities.`,
        fix: !newest
          ? 'There is no fixed version yet. See whether the project can do without this package.'
          : rest
            ? `Update ${name} to ${newest} or later. That fixes some of them; for the others there is no fixed version yet.`
            : `Update ${name} to ${newest} or later.`,
        why: title
          ? n === 1
            ? `What is known about it: ${title}`
            : `The most serious one: ${title}`
          : 'Attackers know about it too, and look for programs that still use this version.',
        file,
        line: null,
        detail: `${ids.slice(0, 8).join(', ')}${n > 8 ? ', …' : ''}`,
        mark: ['packages', file, name, n === 1 ? id : '*'].join(':'),
        places: n,
      } satisfies FoundThing;
    }),
  );
}

export interface KeyFound {
  rule: string;
  file: string;
  line: number | null;
  /** It still stands in the file; otherwise only in an earlier commit. */
  now: boolean;
  commit: string;
  date: string;
  places: number;
  /** Tells one key from another without saying anything of it. */
  mark: string;
}

/** `aws-access-token` as `aws access token`; the general rule has no name worth showing. */
const kindOf = (rule: string): string | null =>
  rule === 'generic-api-key' ? null : rule.replaceAll(/[^A-Za-z0-9]+/g, ' ').trim();

export function keyFindings(found: readonly KeyFound[]): FoundThing[] {
  return sorted(
    found.map(({ rule, file, line, now, commit, date, places, mark }) => {
      const kind = kindOf(rule);
      const level = now ? (kind ? 'urgent' : 'important') : kind ? 'important' : 'minor';
      return {
        level: inPlace(level, file),
        problem: now
          ? kind
            ? `A key is in the code: ${kind}.`
            : 'Something that looks like a key or a password is in the code.'
          : kind
            ? `A key is in the history of the code: ${kind}.`
            : 'Something that looks like a key or a password is in the history of the code.',
        fix: 'If it is real, turn it off where it comes from, make a new one, and keep that one out of the code.',
        why: now
          ? 'Everyone who can read the code can use it.'
          : 'It is gone from the files, but everyone with a copy of the project still finds it in an earlier commit.',
        file,
        line: now ? line : null,
        detail: [
          rule,
          ...(commit ? [`${commit}${date ? ` (${date})` : ''}`] : []),
          ...(places > 1 ? [`×${places}`] : []),
        ].join(' · '),
        mark: `keys:${rule}:${mark}`,
        // The same key is as real or harmless in one more file.
        places: null,
      } satisfies FoundThing;
    }),
  );
}

export interface CodeFound {
  rule: string;
  file: string;
  line: number | null;
  severity?: string;
  confidence?: string;
  impact?: string;
  likelihood?: string;
  cwe: number[];
  message: string;
}

/** The weaknesses that are found most, by their CWE numbers: what is wrong, and what to do. */
const WEAKNESSES: readonly { cwe: readonly number[]; problem: string; fix: string }[] = [
  {
    cwe: [89, 564, 943],
    problem: 'What someone types in can become part of a database query.',
    fix: 'Hand values to the query as parameters instead of putting them into its text.',
  },
  {
    cwe: [79, 80, 116],
    problem: 'What someone types in can run as code in the browser of another person.',
    fix: "Let the framework put the text on the page, or escape it before it goes into the page's HTML.",
  },
  {
    cwe: [77, 78, 88],
    problem: 'What someone types in can become part of a command on the server.',
    fix: 'Start the program with a list of arguments instead of one line for the shell.',
  },
  {
    cwe: [94, 95, 96, 1336],
    problem: 'Text can run as code of the program.',
    fix: 'Do without running text as code, or allow only values you have written down.',
  },
  {
    cwe: [22, 23, 73],
    problem: 'A made-up file name can lead out of the folder it is meant for.',
    fix: 'Check that the finished path is still inside the folder before the file is opened.',
  },
  {
    cwe: [918],
    problem: 'Someone can make the server open an address of their choice.',
    fix: 'Allow only addresses you have written down.',
  },
  {
    cwe: [352],
    problem: 'Another website may act in the name of a person who is signed in.',
    fix: 'Check a CSRF token, or allow requests from your own site only.',
  },
  {
    cwe: [601],
    problem: 'A link to your site can send people on to any other site.',
    fix: 'Send people on only to addresses you have written down.',
  },
  {
    cwe: [502],
    problem: 'Data from outside is turned into objects in a way that can run code.',
    fix: 'Use a format that holds only data, such as JSON.',
  },
  {
    cwe: [611, 776],
    problem: 'A made-up XML file can read files of the server.',
    fix: 'Turn off external entities in the XML reader.',
  },
  {
    cwe: [295, 297],
    problem: 'A secure connection does not check who is at the other end.',
    fix: 'Leave the check of certificates on.',
  },
  {
    cwe: [319, 311, 300],
    problem: 'Data goes over a connection that others can read along.',
    fix: 'Use an encrypted connection, such as https.',
  },
  {
    cwe: [326, 327, 328, 916],
    problem: 'It protects data with a method that can be broken today.',
    fix: 'Use a current method; for passwords one made for them, such as argon2 or bcrypt.',
  },
  {
    cwe: [330, 338],
    problem: 'A random value here can be guessed.',
    fix: "Take it from the language's secure random numbers.",
  },
  {
    cwe: [614, 1004, 1275, 522],
    problem: 'A cookie or a sign-in is less protected than it could be.',
    fix: 'Set the cookie to secure, http only and same site.',
  },
  {
    cwe: [798, 259, 321],
    problem: 'A password or key is in the code.',
    fix: 'Read it from a setting of the server, and make a new one.',
  },
  {
    cwe: [1333, 400, 770],
    problem: 'A made-up input can keep the program busy until it no longer answers.',
    fix: 'Limit how long the input may be, or use a simpler pattern.',
  },
  {
    cwe: [250, 269, 732, 276],
    problem: 'Something has more rights than it needs.',
    fix: 'Give it only the rights it needs.',
  },
  {
    cwe: [200, 209, 489, 532],
    problem: 'It may show details that are meant for you only.',
    fix: 'Show people a plain message, and turn off what is only meant for development.',
  },
  {
    cwe: [1104, 494, 829, 353],
    problem: 'It loads code from elsewhere without checking that it is the right one.',
    fix: 'Name the exact version, or its checksum.',
  },
];
const KEY_IN_CODE = WEAKNESSES.findIndex((w) => w.cwe.includes(798));

/** A real password or key may be at stake, so only a person can call it a false alarm. */
export const maybeSecret = ({ topic, mark }: { topic: AnalysisTopic; mark: string }): boolean =>
  topic === 'keys' || (topic === 'code' && mark.endsWith(`:${KEY_IN_CODE}`));

const ANY_WEAKNESS = {
  problem: 'This part of the code often leads to a security hole.',
  fix: 'See whether something from outside can get here, and check it first.',
};

function codeLevel({ severity, confidence, impact, likelihood }: CodeFound): FindingLevel {
  const sure = confidence !== 'LOW';
  if (severity === 'ERROR' && sure && impact === 'HIGH' && likelihood !== 'LOW') return 'urgent';
  if (sure && (severity === 'ERROR' || (severity === 'WARNING' && impact !== 'LOW' && likelihood !== 'LOW')))
    return 'important';
  return 'minor';
}

export function codeFindings(found: readonly CodeFound[]): FoundThing[] {
  // The same place found by several rules, or a rule many times in a file, is one thing to do.
  const groups = new Map<string, CodeFound[]>();
  for (const one of found) {
    const known = WEAKNESSES.findIndex((w) => one.cwe.some((cwe) => w.cwe.includes(cwe)));
    const key = `${one.file}\0${known >= 0 ? known : one.rule}`;
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  return sorted(
    [...groups].map(([key, group]) => {
      const all = group
        .map((one) => ({ ...one, level: codeLevel(one) }))
        .sort((a, b) => byLevel(a, b) || (a.line ?? 0) - (b.line ?? 0));
      const { file, line, level, cwe, message } = all[0]!;
      const { problem, fix } = WEAKNESSES.find((w) => cwe.some((c) => w.cwe.includes(c))) ?? ANY_WEAKNESS;
      const lines = [...new Set(all.flatMap((one) => one.line ?? []))].sort((a, b) => a - b);
      const rules = [...new Set(all.map((one) => one.rule.split('.').at(-1)!))];
      return {
        level: inPlace(level, file),
        problem,
        fix,
        why: message ? `Semgrep says: ${message}` : `Semgrep found it with its rule ${rules[0]}.`,
        file,
        line,
        detail: [
          rules.slice(0, 4).join(', '),
          ...(lines.length > 1
            ? [`:${lines.slice(0, 12).join(', :')}${lines.length > 12 ? ', …' : ''}`]
            : []),
        ].join(' · '),
        mark: `code:${key.replace('\0', ':')}`,
        places: group.length,
      } satisfies FoundThing;
    }),
  );
}
