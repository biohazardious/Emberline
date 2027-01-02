import {
  type AuthState,
  INVALID_CODE,
  MIN_PASSWORD_LENGTH,
  SECOND_STEP_REQUIRED,
  type SessionIssued,
} from '@emberline/protocol';
import {
  Bot,
  Eye,
  EyeOff,
  GitMerge,
  Gauge,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  WandSparkles,
} from 'lucide-react';
import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
} from 'react';
import { api, ApiRequestError, errorMessage } from './api';
import { CodeField } from './components/CodeField';
import { PageLoading } from './components/ErrorBoundary';
import { CopyButton } from './components/ui/CopyButton';
import { WorkingNotice } from './components/WorkingNotice';
import { Toasts } from './toast';
import { LanguageChoice } from './components/LanguageChoice';
import { asSentence } from './sentence';
import { turnOffPush } from './push';
import { BrandLogo } from './components/BrandLogo';
import { InstanceBadge } from './components/InstanceBadge';
import { pageTitle } from './hooks/useAttention';
import { forgetAllKept } from './hooks/useKept';
import { SecurityBanner } from './components/SecurityBanner';
import { shareInFlight } from './liveAuth';
import { queryClient } from './queryClient';
import {
  authGateState,
  currentAuthState,
  getSessionKey,
  setSessionKey,
  signOut,
  storageProbe,
} from './sessionKey';
import { switchLanguage, t, tServer, tx } from './i18n';

interface AuthContextValue {
  logout: () => Promise<void>;
  /** What this install is called, when it has a name. */
  instanceName?: string;
}

const AuthContext = createContext<AuthContextValue>({ logout: async () => {} });
export const useAuth = () => useContext(AuthContext);

/** How often a server that did not answer is asked again. */
const RETRY_MS = 5_000;
/** How often the sign-in page looks whether the password was reset, while it shows how. */
const RESET_CHECK_MS = 3_000;

/** Renders first-run setup, login, or the app depending on auth state. */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>();
  const [error, setError] = useState<string>();
  // Another visitor chose the password while this browser had the first-start page open.
  const [setupTaken, setSetupTaken] = useState(false);
  // Probed once per mount, and only for a sign-in notice.
  const [storageBlocked] = useState(() => storageProbe());
  const instanceName = state?.instanceName;
  useEffect(() => {
    document.title = pageTitle(instanceName);
  }, [instanceName]);

  /** What went wrong, or nothing. */
  const refresh = useCallback(async (): Promise<unknown> => {
    try {
      setState(await currentAuthState(() => api<AuthState>('/api/auth/state')));
      setError(undefined);
      return undefined;
    } catch (e) {
      setError(errorMessage(e));
      return e;
    }
  }, []);
  /** After a password was accepted: the form says why the app does not open yet, while it is asked again. */
  const enter = useCallback(async () => {
    const problem = await refresh();
    if (problem) throw problem;
  }, [refresh]);

  useEffect(() => {
    void refresh();
    // A burst of 401s (every poll at once, live connections) checks once.
    const checkOnce = shareInFlight(refresh);
    const onUnauthorized = () => void checkOnce();
    window.addEventListener('emberline:unauthorized', onUnauthorized);
    return () => window.removeEventListener('emberline:unauthorized', onUnauthorized);
  }, [refresh]);

  // Where the home network needs no password, one that signed out stays out until they ask to come in.
  const [leftHome, setLeftHome] = useState(false);
  const enterHome = useCallback(async () => {
    try {
      setSessionKey((await api<SessionIssued>('/api/auth/enter', 'POST')).sessionKey);
      await refresh();
    } catch {
      // The form with the password is there instead.
    }
    setLeftHome(true);
  }, [refresh]);
  const comesIn = state?.openAtHome === true && !leftHome;
  useEffect(() => {
    if (comesIn) void enterHome();
  }, [comesIn, enterHome]);

  const logout = useCallback(async () => {
    setLeftHome(true);
    try {
      // Messages quote agents; a browser that signed out gets no more of them.
      await turnOffPush().catch(() => null);
      await signOut(() => api('/api/auth/logout', 'POST'));
    } finally {
      await refresh();
      // Whoever signs in next in this tab begins with nothing of what was shown before.
      queryClient.clear();
      forgetAllKept();
    }
  }, [refresh]);

  // A page that is open stays as it is, with what was typed: its own banner says that the server is away.
  const unreachable = error !== undefined;
  useEffect(() => {
    if (!unreachable) return;
    const timer = setInterval(() => void refresh(), RETRY_MS);
    return () => clearInterval(timer);
  }, [unreachable, refresh]);

  if (error && !state) {
    return (
      <AuthLayout title={t("Can't reach Emberline")} subtitle={t('The core service did not answer.')}>
        <p className="auth-error" role="alert">
          <TriangleAlert className="icon" aria-hidden /> {error}
        </p>
        <button id="retry-auth" className="btn btn-primary auth-submit" onClick={() => void refresh()}>
          <RefreshCw className="icon" aria-hidden /> {t('Try again')}
        </button>
      </AuthLayout>
    );
  }
  if (!state || comesIn) return <PageLoading className="splash" />;
  if (state.setupRequired) {
    const onTaken = () => {
      setSetupTaken(true);
      return refresh();
    };
    if (state.setupRefused) {
      return (
        <AuthLayout
          title={t('Set up Emberline')}
          instanceName={instanceName}
          subtitle={asSentence(tServer(state.setupRefused))}
        >
          <button className="btn btn-primary auth-submit" onClick={() => void refresh()}>
            <RefreshCw className="icon" aria-hidden /> {t('Try again')}
          </button>
        </AuthLayout>
      );
    }
    return <SetupForm onDone={enter} onTaken={onTaken} instanceName={instanceName} />;
  }
  const gate = authGateState(state, getSessionKey(), storageBlocked);
  if (!gate.signedIn)
    return (
      <LoginForm
        onDone={async () => {
          await enter();
          setSetupTaken(false);
        }}
        notice={gate.notice}
        setupTaken={setupTaken}
        instanceName={instanceName}
        containerId={state.containerId}
        checkReset={refresh}
        enterHome={state.openAtHome ? enterHome : undefined}
      />
    );
  return <AuthContext.Provider value={{ logout, instanceName }}>{children}</AuthContext.Provider>;
}

const FEATURES = [
  {
    icon: Bot,
    title: t('Your agents, your accounts'),
    text: t('Claude Code, Codex, Antigravity, Copilot and others work with the accounts you already have.'),
  },
  {
    icon: GitMerge,
    title: t('Every task on its own copy'),
    text: t('An agent changes a copy of your project. You look at the changes before they are taken over.'),
  },
  {
    icon: ShieldCheck,
    title: t('Kept apart'),
    text: t('Agents and the code of your projects run in an area of their own, apart from Emberline itself.'),
  },
  {
    icon: Gauge,
    title: t('Goes on by itself'),
    text: t('When an account has reached its usage limit, the work waits and goes on afterwards.'),
  },
];

function AuthLayout({
  title,
  subtitle,
  instanceName,
  children,
}: {
  title: string;
  subtitle?: string;
  instanceName?: string;
  children: ReactNode;
}) {
  return (
    <>
      <SecurityBanner floating />
      <main className="auth-page">
        <aside className="auth-brand" aria-label={t('About Emberline')}>
          <div className="auth-brand-inner">
            <div className="auth-logo">
              <BrandLogo size={40} />
              <span>{t('Emberline')}</span>
              <InstanceBadge name={instanceName} />
            </div>
            <p className="auth-tagline">{t('A workbench for AI coding agents, on your own server.')}</p>
            <ul className="auth-features">
              {FEATURES.map(({ icon: Icon, title: featureTitle, text }) => (
                <li key={featureTitle}>
                  <span className="auth-feature-icon">
                    <Icon className="icon" aria-hidden />
                  </span>
                  <span>
                    <strong>{featureTitle}</strong>
                    <span>{text}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="auth-footnote">
              {t(
                'Write down what should be done, answer questions and review the result, also from your phone.',
              )}
            </p>
          </div>
        </aside>
        <section className="auth-panel">
          <div className="auth-card">
            <div className="auth-card-logo">
              <BrandLogo size={30} />
              <span>{t('Emberline')}</span>
              <InstanceBadge name={instanceName} />
            </div>
            <header>
              <h1>{title}</h1>
              {subtitle && <p className="auth-subtitle">{subtitle}</p>}
            </header>
            {children}
            <div className="auth-language">
              <LanguageChoice onChoose={(next) => switchLanguage(next, false)} />
            </div>
          </div>
        </section>
      </main>
      <Toasts />
      <WorkingNotice />
    </>
  );
}

/** Password input with a show/hide toggle and a Caps Lock warning. */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  autoFocus,
  minLength,
  hint,
  describedBy,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoComplete: 'current-password' | 'new-password';
  autoFocus?: boolean;
  minLength?: number;
  hint?: ReactNode;
  describedBy?: string;
}) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const hintId = useId();
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState('CapsLock'));
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <span className="password-input">
        <input
          id={id}
          className="input"
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          minLength={minLength}
          required
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onKeyUp={onKey}
          onBlur={() => setCapsLock(false)}
          aria-describedby={[hint ? hintId : null, describedBy].filter(Boolean).join(' ') || undefined}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t('Hide password') : t('Show password')}
          aria-pressed={visible}
        >
          {visible ? <EyeOff className="icon" aria-hidden /> : <Eye className="icon" aria-hidden />}
        </button>
      </span>
      {capsLock && (
        <small className="field-warn" role="status">
          <TriangleAlert className="icon" aria-hidden /> {t('Caps Lock is on')}
        </small>
      )}
      {hint && (
        <small id={hintId} className="muted">
          {hint}
        </small>
      )}
    </label>
  );
}

/** 0–4 from length and character variety; good enough to steer people away from weak choices. */
export function passwordScore(password: string): number {
  if (password.length < MIN_PASSWORD_LENGTH) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  let score = 1;
  if (password.length >= 14) score += 1;
  if (password.length >= 20) score += 1;
  if (classes >= 3) score += 1;
  if (/^(.)\1+$/.test(password) || /^(?:0123456789|password|qwerty)/i.test(password)) score = 1;
  return Math.min(4, score);
}

const STRENGTH = [t('Too short'), t('Weak'), t('Fair'), t('Good'), t('Strong')];

export function StrengthMeter({ password, id }: { password: string; id?: string }) {
  const score = passwordScore(password);
  return (
    <div className={`strength strength-${score}`} id={id} aria-live="polite">
      <div className="strength-bars" aria-hidden>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={n <= score ? 'on' : ''} />
        ))}
      </div>
      <span className="strength-label">
        {password ? STRENGTH[score] : t('At least {MIN_PASSWORD_LENGTH} characters', { MIN_PASSWORD_LENGTH })}
      </span>
    </div>
  );
}

/** A random password without look-alike characters, from the browser's CSPRNG. */
export function generatePassword(length = 20): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function SetupForm({
  onDone,
  onTaken,
  instanceName,
}: {
  onDone: () => Promise<void>;
  /** The password was already chosen elsewhere: shows the sign-in page. */
  onTaken: () => Promise<unknown>;
  instanceName?: string;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [generated, setGenerated] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mismatch = confirm.length > 0 && confirm !== password;

  const generate = () => {
    const next = generatePassword();
    setGenerated(next);
    setPassword(next);
    setConfirm(next);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password !== confirm) return setError(t('The two passwords do not match.'));
    setBusy(true);
    setError(undefined);
    try {
      const issued = await api<SessionIssued>('/api/auth/setup', 'POST', { password });
      setSessionKey(issued.sessionKey);
      await onDone();
      setBusy(false);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 409) return onTaken();
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('Set up Emberline')}
      instanceName={instanceName}
      subtitle={t('Choose the admin password. You sign in with it from now on.')}
    >
      <form className="form auth-form" onSubmit={(e) => void submit(e)}>
        {/* Single-user app: a fixed username lets password managers file the credential. */}
        <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
        <PasswordField
          id="setup-password"
          label={t('Admin password')}
          value={password}
          onChange={(v) => {
            setPassword(v);
            setGenerated(undefined);
          }}
          autoComplete="new-password"
          autoFocus
          minLength={MIN_PASSWORD_LENGTH}
          describedBy="setup-strength"
        />
        <StrengthMeter password={password} id="setup-strength" />
        <PasswordField
          id="setup-confirm"
          label={t('Confirm password')}
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
        />
        {mismatch && (
          <small className="field-warn" role="status">
            {t('The passwords do not match.')}
          </small>
        )}
        <button type="button" className="btn btn-ghost btn-sm auth-generate" onClick={generate}>
          <WandSparkles className="icon" aria-hidden /> {t('Generate password')}
        </button>
        {generated && (
          <div className="auth-generated" role="status">
            <span>
              <KeyRound className="icon" aria-hidden /> {t('Save this password now:')}
            </span>
            <div className="auth-command">
              <code>{generated}</code>
              <CopyButton text={generated} label={t('Copy password')} />
            </div>
          </div>
        )}

        {error && (
          <p className="auth-error" role="alert">
            <TriangleAlert className="icon" aria-hidden /> {error}
          </p>
        )}
        <button
          id="setup-submit"
          className="btn btn-primary auth-submit"
          disabled={busy || mismatch || password.length < MIN_PASSWORD_LENGTH}
        >
          {busy ? (
            <>
              <LoaderCircle className="icon icon-spin" aria-hidden /> {t('Saving…')}
            </>
          ) : (
            t('Save and continue')
          )}
        </button>
      </form>
    </AuthLayout>
  );
}

function LoginForm({
  onDone,
  notice,
  setupTaken,
  instanceName,
  containerId,
  checkReset,
  enterHome,
}: {
  onDone: () => Promise<void>;
  notice?: string;
  setupTaken: boolean;
  instanceName?: string;
  containerId?: string;
  /** Asks core again: once the password is reset, the page to choose a new one takes this one's place. */
  checkReset: () => Promise<unknown>;
  /** Given where the home network needs no password. */
  enterHome?: () => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  /** Null until core asks for the second step. */
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [showReset, setShowReset] = useState(false);

  useEffect(() => {
    if (!showReset) return;
    const timer = setInterval(() => void checkReset(), RESET_CHECK_MS);
    return () => clearInterval(timer);
  }, [showReset, checkReset]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body = code === null ? { password } : { password, code };
      setSessionKey((await api<SessionIssued>('/api/auth/login', 'POST', body)).sessionKey);
      await onDone();
      setBusy(false);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiRequestError && e.code === SECOND_STEP_REQUIRED) return setCode('');
      if (e instanceof ApiRequestError && e.code === INVALID_CODE) setCode('');
      setError(
        e instanceof ApiRequestError && e.status === 401 && e.code !== INVALID_CODE
          ? t('That password is not correct.')
          : e instanceof ApiRequestError && e.status === 429
            ? asSentence(e.message)
            : errorMessage(e),
      );
    }
  };

  return (
    <AuthLayout title={t('Sign in')} instanceName={instanceName} subtitle={t('Enter the admin password.')}>
      <form className="form auth-form" onSubmit={(e) => void submit(e)}>
        {/* Single-user app: a fixed username lets password managers file the credential. */}
        <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
        <PasswordField
          id="login-password"
          label={t('Password')}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          autoFocus
        />
        {code !== null && (
          <CodeField
            id="login-code"
            label={t('Code from your authenticator app, or a recovery code')}
            value={code}
            onChange={setCode}
            autoFocus
          />
        )}
        {setupTaken && !error && (
          <p className="auth-notice" role="status">
            {t('The admin password was already set in another browser. Sign in with it.')}
          </p>
        )}
        {notice && !setupTaken && !error && (
          <p className="auth-notice" role="status">
            {/* "signed out: …" from core; shown as a sentence. */}
            {t('{notice} Sign in again.', { notice: asSentence(tServer(notice)) })}
          </p>
        )}
        {error && (
          <p className="auth-error" role="alert">
            <TriangleAlert className="icon" aria-hidden /> {error}
          </p>
        )}
        <button
          id="login-submit"
          className="btn btn-primary auth-submit"
          disabled={busy || !password || code === ''}
        >
          {busy ? (
            <>
              <LoaderCircle className="icon icon-spin" aria-hidden /> {t('Signing in…')}
            </>
          ) : (
            t('Sign in')
          )}
        </button>
        {enterHome && (
          <button type="button" className="btn auth-submit" onClick={() => void enterHome()}>
            {t('Open without the password')}
          </button>
        )}
        <button
          type="button"
          className="auth-link"
          onClick={() => setShowReset((v) => !v)}
          aria-expanded={showReset}
        >
          {code === null ? t('Forgot your password?') : t('Lost your phone, or forgot your password?')}
        </button>
        {showReset && (
          <div className="auth-help-box">
            {containerId && (
              <>
                <p>{t('In a terminal on the server that runs Emberline:')}</p>
                <ResetCommand command={`docker exec ${containerId} reset-password`} />
                <p>
                  {tx('If it says “permission denied”, put <code>sudo</code> in front.', { code: <code /> })}
                </p>
              </>
            )}
            <p>
              {containerId
                ? tx(
                    'Or in TrueNAS, Dockhand, Portainer or a similar tool: open the shell of the <b>core</b> container and run:',
                    { b: <b /> },
                  )
                : tx(
                    'Open the shell of the <b>core</b> container, for example in TrueNAS, Dockhand or Portainer, and run:',
                    { b: <b /> },
                  )}
            </p>
            <ResetCommand command="reset-password" />
            {code !== null && <p>{t('This also turns off the second step.')}</p>}
            <p role="status">
              {t(
                'This page then asks for a new password by itself. Choose it right away. Projects and tasks are kept.',
              )}
            </p>
          </div>
        )}
      </form>
    </AuthLayout>
  );
}

function ResetCommand({ command }: { command: string }) {
  return (
    <div className="auth-command">
      <code>{command}</code>
      <CopyButton text={command} label={t('Copy command')} />
    </div>
  );
}
