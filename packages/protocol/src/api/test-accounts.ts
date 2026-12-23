/**
 * API contracts: the test logins of a project's own app (`/api/projects/:id/test-accounts`), with which
 * an agent signs in when it checks the app in the browser. A password is never sent back to the web app.
 */
import { z } from 'zod';

export const TEST_ACCOUNTS_MAX = 20;
/** Values of a task's `testAccount` beside the id of an account. */
export const NO_TEST_ACCOUNT = 'none';
export const ALL_TEST_ACCOUNTS = 'all';

/**
 * The account a task signs in with: an account's id, {@link ALL_TEST_ACCOUNTS} (each in turn) or
 * {@link NO_TEST_ACCOUNT}. Null leaves it open: a check of the app then uses the project's first
 * account, any other task none.
 */
export const TestAccountChoice = z.string().trim().min(1).max(60).nullable();
export type TestAccountChoice = z.infer<typeof TestAccountChoice>;

export const TestAccount = z.object({
  id: z.string(),
  /** Whom it stands for, e.g. `Admin`. */
  name: z.string(),
  username: z.string(),
  note: z.string(),
  /** False once a lost secrets key took the password: it has to be entered again. */
  hasPassword: z.boolean(),
});
export type TestAccount = z.infer<typeof TestAccount>;

/** One line, without the characters a terminal or a prompt could trip over. */
// eslint-disable-next-line no-control-regex
const ONE_LINE = /^[^\u0000-\u001f\u007f]*$/;
const Line = (max: number) => z.string().trim().min(1).max(max).regex(ONE_LINE, 'must be one line');
/** Kept exactly as typed: a space may belong to it. */
const Password = z.string().min(1).max(200).regex(ONE_LINE, 'must be one line');

export const CreateTestAccountBody = z
  .object({
    name: Line(60),
    username: Line(200),
    password: Password,
    note: z.string().trim().max(500).default(''),
  })
  .strict();
export type CreateTestAccountBody = z.input<typeof CreateTestAccountBody>;

/** Without `password`, the stored one stays. */
export const UpdateTestAccountBody = z
  .object({ name: Line(60), username: Line(200), password: Password, note: z.string().trim().max(500) })
  .partial()
  .strict();
export type UpdateTestAccountBody = z.input<typeof UpdateTestAccountBody>;

/** What the agent's `test_account` tool gets (`POST /api/internal/runs/:id/test-account`). */
export const AgentTestAccounts = z.object({
  accounts: z.array(
    z.object({ name: z.string(), username: z.string(), password: z.string(), note: z.string() }),
  ),
  /** Why there is none: the project has none, or this task is to work without one. */
  reason: z.enum(['none_saved', 'not_for_this_task']).nullable(),
});
export type AgentTestAccounts = z.infer<typeof AgentTestAccounts>;
