/** The test logins of a project's own app, and which of them a run may use. */
import { randomUUID } from 'node:crypto';
import {
  type AgentTestAccounts,
  ALL_TEST_ACCOUNTS,
  CreateTestAccountBody,
  isBrowserCheck,
  NO_TEST_ACCOUNT,
  TEST_ACCOUNTS_MAX,
  type TestAccount,
  type TestAccountChoice,
  UpdateTestAccountBody,
} from '@emberline/protocol';
import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, testAccounts, tickets } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../errors.js';

type Row = typeof testAccounts.$inferSelect;

const shown = (row: Row): TestAccount => ({
  id: row.id,
  name: row.name,
  username: row.username,
  note: row.note,
  hasPassword: row.password !== '',
});

/** Oldest first: the first one is what a check uses when nobody chose. */
const rowsOf = (db: Db, projectId: string): Row[] =>
  db
    .select()
    .from(testAccounts)
    .where(eq(testAccounts.projectId, projectId))
    .orderBy(asc(testAccounts.createdAt), asc(testAccounts.id))
    .all();

function refuseUnknownProject(db: Db, projectId: string): void {
  if (!db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get())
    throw notFound('no such project');
}

/** Two accounts of one name could not be told apart where one is picked. */
function refuseTakenName(rows: readonly Row[], name: string, exceptId?: string): void {
  if (rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase()))
    throw conflict('This project has a test account with that name already.', 'test_account_name_taken');
}

export function listTestAccounts(db: Db, projectId: string): TestAccount[] {
  refuseUnknownProject(db, projectId);
  return rowsOf(db, projectId).map(shown);
}

export function createTestAccount(db: Db, projectId: string, input: unknown): TestAccount {
  const body = CreateTestAccountBody.parse(input);
  refuseUnknownProject(db, projectId);
  const rows = rowsOf(db, projectId);
  if (rows.length >= TEST_ACCOUNTS_MAX)
    throw conflict(`A project can have up to ${TEST_ACCOUNTS_MAX} test accounts.`, 'too_many_test_accounts');
  refuseTakenName(rows, body.name);
  const now = new Date();
  return shown(
    db
      .insert(testAccounts)
      .values({ id: randomUUID(), projectId, ...body, createdAt: now, updatedAt: now })
      .returning()
      .get(),
  );
}

const ofProject = (projectId: string, id: string) =>
  and(eq(testAccounts.projectId, projectId), eq(testAccounts.id, id));

export function updateTestAccount(db: Db, projectId: string, id: string, input: unknown): TestAccount {
  const body = UpdateTestAccountBody.parse(input);
  if (body.name !== undefined) refuseTakenName(rowsOf(db, projectId), body.name, id);
  const row = db
    .update(testAccounts)
    .set({ ...body, updatedAt: new Date() })
    .where(ofProject(projectId, id))
    .returning()
    .get();
  if (!row) throw notFound('no such test account');
  return shown(row);
}

/** Tasks that were to use it have no choice of their own any more. */
export function deleteTestAccount(db: Db, projectId: string, id: string): void {
  db.transaction((tx) => {
    if (tx.delete(testAccounts).where(ofProject(projectId, id)).run().changes === 0)
      throw notFound('no such test account');
    tx.update(tickets).set({ testAccount: null }).where(eq(tickets.testAccount, id)).run();
  });
}

/** Refuses a choice that names no account of the project. */
export function assertTestAccountChoice(
  db: Db,
  projectId: string,
  choice: TestAccountChoice | undefined,
): void {
  if (!choice || choice === NO_TEST_ACCOUNT || choice === ALL_TEST_ACCOUNTS) return;
  if (!db.select({ id: testAccounts.id }).from(testAccounts).where(ofProject(projectId, choice)).get())
    throw badRequest('This project has no such test account.');
}

/** The logins a run's agent may use now: its task's choice, else the first one for a check of the app. */
export function accountsForRun(
  db: Db,
  run: { projectId: string; ticketId: string | null; title: string | null; prompt: string },
): AgentTestAccounts {
  const chosen = run.ticketId
    ? db.select({ choice: tickets.testAccount }).from(tickets).where(eq(tickets.id, run.ticketId)).get()
        ?.choice
    : null;
  if (chosen === NO_TEST_ACCOUNT || (!chosen && !isBrowserCheck(run)))
    return { accounts: [], reason: 'not_for_this_task' };
  const usable = rowsOf(db, run.projectId).filter((r) => r.password !== '');
  const picked = !chosen
    ? usable.slice(0, 1)
    : chosen === ALL_TEST_ACCOUNTS
      ? usable
      : usable.filter((r) => r.id === chosen);
  return {
    accounts: picked.map(({ name, username, password, note }) => ({ name, username, password, note })),
    reason: picked.length > 0 ? null : 'none_saved',
  };
}

const MASK = '[password]';
/** From this length on a password is hidden inside longer words too. */
const LONG_PASSWORD = 8;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * Hides `passwords` in a text, also as they stand in JSON or an address. A short one, such as `1234` or
 * `admin`, only where it stands alone: inside other words it would garble what a person reads.
 */
export function passwordMask(passwords: readonly string[]): (text: string) => string {
  const forms = new Set<string>();
  for (const password of passwords) {
    if (!password) continue;
    forms.add(password);
    forms.add(JSON.stringify(password).slice(1, -1));
    // As a form sends it, and as an address holds it (a space differs).
    const sent = new URLSearchParams({ p: password }).toString().slice(2);
    forms.add(sent);
    forms.add(sent.replaceAll('+', '%20'));
  }
  if (forms.size === 0) return (text) => text;
  // The longest first: one password may be the start of another.
  const parts = [...forms]
    .sort((a, b) => b.length - a.length)
    .map((form) =>
      form.length >= LONG_PASSWORD
        ? escaped(form)
        : `(?<![\\p{L}\\p{N}_])${escaped(form)}(?![\\p{L}\\p{N}_])`,
    );
  const pattern = new RegExp(parts.join('|'), 'gu');
  return (text) => text.replace(pattern, MASK);
}

export const projectPasswords = (db: Db, projectId: string): string[] =>
  rowsOf(db, projectId)
    .map((r) => r.password)
    .filter(Boolean);

/** Hides the passwords of the project's test accounts. */
export const projectPasswordMask = (db: Db, projectId: string): ((text: string) => string) =>
  passwordMask(projectPasswords(db, projectId));
