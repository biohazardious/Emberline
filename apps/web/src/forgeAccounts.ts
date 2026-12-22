import {
  type CreateForgeAccountBody,
  FORGE_DEFAULT_SERVER_URL,
  type ForgeAccount,
  type ForgeProvider,
  type UpdateForgeAccountBody,
} from '@emberline/protocol';
import { language, t } from './i18n';

export const PROVIDER_LABEL: Record<ForgeProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea / Forgejo',
};
export const FORGE_ACCOUNTS_HREF = '/settings?tab=git#forge-accounts';

export const isPlainHttpServer = (url: string) => /^http:\/\//i.test(url.trim());

export function serverAfterProviderChange(
  previous: ForgeProvider,
  next: ForgeProvider,
  current: string,
): string {
  const typed = current.trim();
  return typed === '' || typed === FORGE_DEFAULT_SERVER_URL[previous]
    ? FORGE_DEFAULT_SERVER_URL[next]
    : current;
}

export interface AccountForm {
  provider: ForgeProvider;
  serverUrl: string;
  token: string;
  allowHttp: boolean;
}

export function createAccountBody(form: AccountForm): { body: CreateForgeAccountBody } | { error: string } {
  const serverUrl = form.serverUrl.trim();
  const token = form.token.trim();
  if (!serverUrl) return { error: t("Enter the server's web address.") };
  if (!token) return { error: t('Paste a token.') };
  if (isPlainHttpServer(serverUrl) && !form.allowHttp)
    return { error: t('Confirm sending the token over plain http://.') };
  return { body: { provider: form.provider, serverUrl, token, allowHttp: form.allowHttp } };
}

export function accountHost(a: Pick<ForgeAccount, 'serverUrl'>): string {
  return a.serverUrl.replace(/^https?:\/\//i, '');
}

export function accountUserLine(a: Pick<ForgeAccount, 'username' | 'source'>): string {
  const user = a.username ? t('Signed in as {username}', { username: a.username }) : t('Not checked yet');
  return a.source === 'environment' ? t('{user}, from environment', { user }) : user;
}

/** The PATCH body for a new token; a blank token is never sent (core would keep the old one silently). */
export function replaceTokenBody(token: string): { body: UpdateForgeAccountBody } | { error: string } {
  const trimmed = token.trim();
  return trimmed ? { body: { token: trimmed } } : { error: t('Paste the new token.') };
}

/** A core message as a sentence: first letter capital, ends with a full stop. */
export function asSentence(message: string): string {
  const text = message.trim();
  if (!text) return text;
  const capital = text.charAt(0).toLocaleUpperCase(language) + text.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

export interface Feedback {
  scope: string;
  ok: boolean;
  text: string;
}

/** What the alert and status regions of one scope hold; both regions always render, the other stays empty. */
export function feedbackFor(f: Feedback | null, scope: string): { alert: string; status: string } {
  if (f?.scope !== scope) return { alert: '', status: '' };
  return f.ok ? { alert: '', status: f.text } : { alert: f.text, status: '' };
}

/** Opening or closing Replace token drops that row's own result, never another scope's. */
export function feedbackAfterToggle(f: Feedback | null, accountId: string): Feedback | null {
  return f?.scope === accountId ? null : f;
}
