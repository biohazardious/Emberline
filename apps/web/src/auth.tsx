import { type AuthState, MIN_PASSWORD_LENGTH, type SessionIssued } from '@emberline/protocol';
import {
  Bot,
  Check,
  Copy,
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
import { LanguageChoice } from './components/LanguageChoice';
import { asSentence } from './forgeAccounts';
import { turnOffPush } from './push';
import { BrandLogo } from './components/BrandLogo';
import { InstanceBadge } from './components/InstanceBadge';
import { pageTitle } from './hooks/useAttention';
import { SecurityBanner } from './components/SecurityBanner';
import { shareInFlight } from './liveAuth';
import {
  authGateState,
  currentAuthState,
  getSessionKey,
  setSessionKey,
  signOut,
  storageProbe,
} from './sessionKey';
import { switchLanguage, t, tServer } from './i18n';

interface AuthContextValue {
  logout: () => Promise<void>;
  /** What this install is called, when it has a name. */
  instanceName?: string;
}

const AuthContext = createContext<AuthContextValue>({ logout: async () => {} });
export const useAuth = () => useContext(AuthContext);

/** Renders first-run setup, login, or the app depending on auth state. */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>();
  const [error, setError] = useState<string>();
  // Probed once per mount, and only for a sign-in notice.
  const [storageBlocked] = useState(() => storageProbe());
  const instanceName = state?.instanceName;
  useEffect(() => {
    document.title = pageTitle(instanceName);
  }, [instanceName]);

  const refresh = useCallback(async () => {
    try {
      setState(await currentAuthState(() => api<AuthState>('/api/auth/state')));
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    // A burst of 401s (every poll at once, live connections) checks once.
    const checkOnce = shareInFlight(refresh);
    const onUnauthorized = () => void checkOnce();
    window.addEventListener('emberline:unauthorized', onUnauthorized);
    return () => window.removeEventListener('emberline:unauthorized', onUnauthorized);
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      // Messages quote agents; a browser that signed out gets no more of them.
      await turnOffPush().catch(() => null);
      await signOut(() => api('/api/auth/logout', 'POST'));
    } finally {
      await refresh();
    }
  }, [refresh]);

  if (error) {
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
  if (!state) return <div className="splash" aria-busy="true" />;
  if (state.setupRequired) return <SetupForm onDone={refresh} instanceName={instanceName} />;
  const gate = authGateState(state, getSessionKey(), storageBlocked);
  if (!gate.signedIn) return <LoginForm onDone={refresh} notice={gate.notice} instanceName={instanceName} />;
  return <AuthContext.Provider value={{ logout, instanceName }}>{children}</AuthContext.Provider>;
}

const FEATURES = [
  {
    icon: Bot,
    title: t('Official CLI agents'),
    text: t('Claude Code, Antigravity, Codex, Copilot and Aider in a PTY.'),
  },
  {
    icon: GitMerge,
    title: t('Isolated git worktrees'),
    text: t('Each run works on its own branch and merges after review.'),
  },
  {
    icon: ShieldCheck,
    title: t('Sandboxed runner'),
    text: t('Workspace code runs in the runner, never in core.'),
  },
  {
    icon: Gauge,
    title: t('Automatic limit waits'),
    text: t('Pauses on usage limits and resumes after the reset.'),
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
            <p className="auth-tagline">{t('Self-hosted AI coding factory.')}</p>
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
            <p className="auth-footnote">{t('Runs on your server with your own CLI subscriptions.')}</p>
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

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard needs HTTPS or localhost; the text stays selectable.
    }
  };
  return (
    <button type="button" className="icon-btn" onClick={() => void copy()} aria-label={label} title={label}>
      {copied ? <Check className="icon" aria-hidden /> : <Copy className="icon" aria-hidden />}
    </button>
  );
}

function SetupForm({ onDone, instanceName }: { onDone: () => Promise<void>; instanceName?: string }) {
  const [setupToken, setSetupToken] = useState('');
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
      const issued = await api<SessionIssued>('/api/auth/setup', 'POST', {
        password,
        setupToken: setupToken.trim(),
      });
      setSessionKey(issued.sessionKey);
      await onDone();
    } catch (e) {
      setError(
        e instanceof ApiRequestError && e.status === 403
          ? t('That setup token is not valid. Copy it again from the core log.')
          : errorMessage(e),
      );
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('Set up Emberline')}
      subtitle={t('Claim this server and set the admin password.')}
      instanceName={instanceName}
    >
      <form className="form auth-form" onSubmit={(e) => void submit(e)}>
        {/* Single-user app: a fixed username lets password managers file the credential. */}
        <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
        <section className="auth-step">
          <span className="auth-step-n">1</span>
          <div>
            <label className="field" htmlFor="setup-token">
              <span>{t('Setup token')}</span>
              <input
                id="setup-token"
                className="input mono"
                autoComplete="off"
                spellCheck={false}
                required
                autoFocus
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder={t('Paste the token from the core log')}
              />
            </label>
            <p className="auth-help">{t('Read the one-time token from the core log:')}</p>
            <div className="auth-command">
              <code>{t('make logs | grep "setup token"')}</code>
              <CopyButton text={t('make logs | grep "setup token"')} label={t('Copy command')} />
            </div>
          </div>
        </section>

        <section className="auth-step">
          <span className="auth-step-n">2</span>
          <div className="auth-step-body">
            <PasswordField
              id="setup-password"
              label={t('Admin password')}
              value={password}
              onChange={(v) => {
                setPassword(v);
                setGenerated(undefined);
              }}
              autoComplete="new-password"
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
          </div>
        </section>

        {error && (
          <p className="auth-error" role="alert">
            <TriangleAlert className="icon" aria-hidden /> {error}
          </p>
        )}
        <button
          id="setup-submit"
          className="btn btn-primary auth-submit"
          disabled={busy || mismatch || password.length < MIN_PASSWORD_LENGTH || !setupToken.trim()}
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
  instanceName,
}: {
  onDone: () => Promise<void>;
  notice?: string;
  instanceName?: string;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [showReset, setShowReset] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      setSessionKey((await api<SessionIssued>('/api/auth/login', 'POST', { password })).sessionKey);
      await onDone();
    } catch (e) {
      setError(
        e instanceof ApiRequestError && e.status === 401
          ? t('That password is not correct.')
          : e instanceof ApiRequestError && e.status === 429
            ? asSentence(e.message)
            : errorMessage(e),
      );
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={t('Sign in')} subtitle={t('Enter the admin password.')} instanceName={instanceName}>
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
        {notice && !error && (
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
        <button id="login-submit" className="btn btn-primary auth-submit" disabled={busy || !password}>
          {busy ? (
            <>
              <LoaderCircle className="icon icon-spin" aria-hidden /> {t('Signing in…')}
            </>
          ) : (
            t('Sign in')
          )}
        </button>
        <button
          type="button"
          className="auth-link"
          onClick={() => setShowReset((v) => !v)}
          aria-expanded={showReset}
        >
          {t('Reset password')}
        </button>
        {showReset && (
          <div className="auth-help-box">
            <p>{t('Run on the server, then reload this page:')}</p>
            <div className="auth-command">
              <code>{t('make reset-password')}</code>
              <CopyButton text={t('make reset-password')} label={t('Copy command')} />
            </div>
            <p>{t('Clears the password and prints a new setup token; projects and runs are kept.')}</p>
          </div>
        )}
      </form>
    </AuthLayout>
  );
}
