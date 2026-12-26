import {
  type AgentId,
  type AssistantView,
  type FactorySettings,
  PROVIDER_REGISTRY,
} from '@emberline/protocol';
import {
  Bot,
  Check,
  Code,
  Download,
  Eye,
  FolderPlus,
  GitBranch,
  GitMerge,
  House,
  KeyRound,
  LoaderCircle,
  type LucideIcon,
  MessageCircle,
  PencilLine,
  Settings,
  SquareKanban,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { openAssistantChat } from '../assistantChat';
import { agentConnected } from '../components/home/FirstSteps';
import { helpPath } from '../components/help/topics';
import { LanguageChoice } from '../components/LanguageChoice';
import { ProviderMark } from '../components/ProviderMark';
import { ico, SectionState } from '../components/SectionState';
import { settingsPath } from '../components/settings/sections';
import { useAgentActions } from '../components/settings/providers/useAgentActions';
import { keyConfigured } from '../components/settings/settingsMeta';
import { type SettingsForm, useSettingsForm } from '../components/settings/useSettingsForm';
import { PageHeader } from '../components/ui/PageHeader';
import { useApi } from '../hooks/useApi';
import { useQueryParam } from '../hooks/navigation';
import { useModelEndpoints } from '../hooks/useSettingsQueries';
import { toastError } from '../toast';
import '../components/welcome/welcome.css';
import { switchLanguage, t, tServer, tx } from '../i18n';

const STEPS = [
  { id: 'how', label: t('How it works') },
  { id: 'places', label: t('What is where') },
  { id: 'agent', label: t('Your agent') },
  { id: 'merging', label: t('Your say') },
  { id: 'project', label: t('First project') },
] as const;
type StepId = (typeof STEPS)[number]['id'];

const FLOW: readonly { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: PencilLine,
    title: t('You describe it'),
    text: t('“Add a contact page with a form.” Plain words are enough.'),
  },
  {
    icon: Bot,
    title: t('An agent does it'),
    text: t('An AI program works on it in a copy of your project, and asks when something is unclear.'),
  },
  {
    icon: Eye,
    title: t('You look at it'),
    text: t('See what changed, try the app, or ask for something else.'),
  },
  {
    icon: GitMerge,
    title: t('You take it over'),
    text: t('Press Merge, and the work becomes part of your project. You can undo it later.'),
  },
];

const PLACES: readonly { icon: LucideIcon; title: string; text: string }[] = [
  { icon: House, title: t('Home'), text: t('What needs you and what is finished. Start your day here.') },
  {
    icon: SquareKanban,
    title: t('Tasks'),
    text: t('What should be done in a project, as a board and as a plan.'),
  },
  { icon: Code, title: t('Code'), text: t('The files of a project, and your app running in a browser.') },
  {
    icon: GitBranch,
    title: 'Git',
    text: t('The history of a project, GitHub, releases and your own server.'),
  },
  {
    icon: MessageCircle,
    title: t('Assistant'),
    text: t("The round button. Tell it what you want when you don't know where to click."),
  },
  {
    icon: Settings,
    title: t('Settings'),
    text: t('Agents, limits, notifications and backups, for all projects.'),
  },
];

/** The agents a person can sign in to here, the one tested most first. */
const AGENTS: readonly { id: AgentId; name: string; needs: string }[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    needs: t('Needs a Claude subscription. The one Emberline is tested with most.'),
  },
  { id: 'codex', name: 'Codex', needs: t('Needs a ChatGPT account.') },
  { id: 'copilot', name: 'GitHub Copilot', needs: t('Needs a GitHub account with Copilot.') },
];

/** Whether tasks could go to this agent now. */
const isReady = (settings: FactorySettings, id: AgentId) =>
  settings.enabledProviders.includes(id) &&
  Boolean(settings.providerAuth?.[id]?.authenticated || keyConfigured(settings, id));

/** The agent that new tasks should go to instead, when the chosen one is not signed in and another is. */
export function betterDefault(settings: FactorySettings): AgentId | undefined {
  if (isReady(settings, settings.defaultAgent)) return undefined;
  // OpenCode works only with servers of the person's own, so it is no choice to make for them.
  return settings.enabledProviders.find((id) => id !== 'opencode' && isReady(settings, id));
}

const nameOf = (id: AgentId) => AGENTS.find((a) => a.id === id)?.name ?? PROVIDER_REGISTRY[id].label;

function HowStep({
  theme,
  onChangeTheme,
}: {
  theme: 'dark' | 'light';
  onChangeTheme: (theme: 'dark' | 'light') => void;
}) {
  return (
    <>
      <p className="welcome-lead">
        {t(
          'Emberline lets AI agents work on your software projects. You say what you want, they do the work, and you decide what stays.',
        )}
      </p>
      <ol className="welcome-flow">
        {FLOW.map(({ icon: Icon, title, text }) => (
          <li key={title} className="ui-card">
            <span className="welcome-icon" aria-hidden>
              <Icon className="icon" />
            </span>
            <h3>{title}</h3>
            <p className="muted">{text}</p>
          </li>
        ))}
      </ol>
      <div className="welcome-looks">
        <LanguageChoice
          onChoose={(next) => {
            api('/api/factory/settings', 'PATCH', { language: next }).then(
              () => switchLanguage(next, true),
              (e: unknown) =>
                toastError(t('Could not save the language: {error}', { error: errorMessage(e) })),
            );
          }}
        />
        <div className="segmented" role="radiogroup" aria-label={t('Theme')}>
          {(['dark', 'light'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={theme === id}
              className={theme === id ? 'active' : ''}
              onClick={() => onChangeTheme(id)}
            >
              {id === 'dark' ? t('Dark') : t('Light')}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function PlacesStep() {
  return (
    <>
      <p className="welcome-lead">
        {t('You only need a few places. Home tells you when something is waiting.')}
      </p>
      <ul className="welcome-rows ui-card">
        {PLACES.map(({ icon: Icon, title, text }) => (
          <li key={title}>
            <span className="welcome-icon" aria-hidden>
              <Icon className="icon" />
            </span>
            <div>
              <h3>{title}</h3>
              <p className="muted">{text}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="muted">
        {tx('Every word and page is explained under <help>Help</help>, also later.', {
          help: <Link href={helpPath('words')} />,
        })}
      </p>
    </>
  );
}

function AgentStep({ form }: { form: SettingsForm }) {
  const { settings } = form;
  const actions = useAgentActions(form);
  const { toolchainQuery, busyToolProvider, launchingLoginProvider } = actions;
  const instead = betterDefault(settings);

  const row = ({ id, name, needs }: (typeof AGENTS)[number]) => {
    const tool = toolchainQuery.data?.tools.find((x) => x.provider === id);
    const auth = settings.providerAuth?.[id];
    const installing = busyToolProvider === id || Boolean(tool?.installing);
    const installed = tool?.installed ?? auth?.cliInstalled ?? false;
    const ready = installed && isReady(settings, id);
    const failed = !installing && !installed && Boolean(tool?.lastError);
    return (
      <li key={id} data-agent={id}>
        <ProviderMark id={id} />
        <div>
          <h3>{name}</h3>
          <p className="muted">{needs}</p>
          {failed && (
            <p className="form-error" role="alert">
              {t('The installation failed: {reason}', { reason: tServer(tool!.lastError!).split('\n')[0]! })}
            </p>
          )}
        </div>
        <div className="actions">
          {ready ? (
            <span className="welcome-ready">
              {ico(Check)} {t('Ready')}
            </span>
          ) : installing ? (
            <span className="muted" role="status">
              {ico(LoaderCircle, true)} {t('Installing…')}
            </span>
          ) : installed ? (
            <button
              type="button"
              className="btn"
              aria-label={t('Sign in to {name}', { name })}
              disabled={launchingLoginProvider !== null}
              onClick={() => void actions.handleStartProviderLogin(id)}
            >
              {ico(KeyRound)} {launchingLoginProvider === id ? t('Opening…') : t('Sign in')}
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              aria-label={t('Install {name}', { name })}
              disabled={busyToolProvider !== null || !toolchainQuery.data}
              onClick={() => void actions.handleToolchainAction(id, 'install')}
            >
              {ico(Download)} {failed ? t('Try again') : t('Install')}
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <>
      <p className="welcome-lead">
        {t(
          'An agent is the AI that does the work. It uses an account you already have. One is enough to begin.',
        )}
      </p>
      <ul className="welcome-rows ui-card">{AGENTS.map(row)}</ul>
      <p className="muted">
        {tx(
          '<b>Sign in</b> opens a terminal. Press Enter if it asks how it should look, or which account you have. Open the link it shows, allow the access, paste the code if it asks for one, then press <b>Back</b> to return here.',
          {
            b: <strong />,
          },
        )}
      </p>
      <p className="muted">
        {tx(
          'You can also use <key>an API key or another agent</key>, or <local>a model on your own computer</local>.',
          {
            key: <Link href={settingsPath('providers')} />,
            local: <Link href={settingsPath('local-models')} />,
          },
        )}
      </p>
      {instead && (
        <p role="status">
          {t('New tasks will go to {agent}, because {other} is not signed in.', {
            agent: nameOf(instead),
            other: nameOf(settings.defaultAgent),
          })}
        </p>
      )}
    </>
  );
}

function MergingStep({ form }: { form: SettingsForm }) {
  const { settings, save } = form;
  const name = useId();
  const choice = (value: boolean, title: string, text: string) => (
    <label className="welcome-choice ui-card">
      <input
        type="radio"
        name={name}
        checked={settings.mergeWhenChecksPass === value}
        onChange={() => void save({ mergeWhenChecksPass: value })}
      />
      <span>
        <strong>{title}</strong>
        <span className="muted">{text}</span>
      </span>
    </label>
  );
  return (
    <>
      <p className="welcome-lead">
        {t(
          'A task you start yourself always waits for your yes. What about work that the assistant or a plan starts?',
        )}
      </p>
      <div className="welcome-choices" role="radiogroup" aria-label={t('Who merges finished work')}>
        {choice(
          false,
          t('Show me everything first'),
          t('Nothing gets into your project before you press Merge. Good for the first days.'),
        )}
        {choice(
          true,
          t('Merge it when the checks pass'),
          t(
            'Emberline builds and tests the work. If all is well, it goes in by itself, and you can undo it.',
          ),
        )}
      </div>
      <p className="muted">
        {tx(
          'You can change this at any time under Settings, <link>Finished work</link>, or for a single project.',
          {
            link: <Link href={settingsPath('autopilot')} />,
          },
        )}
      </p>
    </>
  );
}

function ProjectStep({ connected, onNewProject }: { connected: boolean; onNewProject: () => void }) {
  const assistant = useApi<AssistantView>('/api/assistant', 60_000).data;
  const canAsk = Boolean(assistant?.enabled && assistant.ready.length > 0);
  const option = (icon: LucideIcon, title: string, text: string, action: ReactNode) => {
    const Icon = icon;
    return (
      <li>
        <span className="welcome-icon" aria-hidden>
          <Icon className="icon" />
        </span>
        <div>
          <h3>{title}</h3>
          <p className="muted">{text}</p>
        </div>
        <div className="actions">{action}</div>
      </li>
    );
  };
  return (
    <>
      <p className="welcome-lead">{t('A project is one app or repository. How do you want to begin?')}</p>
      {!connected && (
        <p className="banner banner-warn">
          <TriangleAlert className="icon" aria-hidden />{' '}
          {tx(
            'No agent is signed in yet. You can add a project now, but <link>an agent</link> has to be ready before its first task.',
            {
              link: <Link href="/welcome?step=agent" />,
            },
          )}
        </p>
      )}
      <ul className="welcome-rows ui-card">
        {canAsk &&
          option(
            MessageCircle,
            t('Tell the assistant'),
            t('Say what you want to build. It proposes a project and the first tasks, and you press Start.'),
            <button type="button" className="btn btn-primary" onClick={() => openAssistantChat(null)}>
              {t('Open chat')}
            </button>,
          )}
        {option(
          FolderPlus,
          t('Set it up yourself'),
          t('Start a new project, or bring one from GitHub, another Git server or a folder.'),
          <button type="button" className={canAsk ? 'btn' : 'btn btn-primary'} onClick={onNewProject}>
            {t('Add project')}
          </button>,
        )}
      </ul>
      <p className="muted">
        {tx(
          'Good for later: <phone>messages on your phone</phone> and <backups>automatic backups</backups>.',
          {
            phone: <Link href={helpPath('phone')} />,
            backups: <Link href={settingsPath('backups')} />,
          },
        )}
      </p>
    </>
  );
}

/**
 * The introduction: what Emberline is, what is where, and the few things to set up. A new install
 * opens it once; Help and the first steps on Home lead back to it. Every step has its address, so a
 * sign-in in the terminal comes back to where it was started.
 */
export function WelcomePage({
  theme,
  onChangeTheme,
  onNewProject,
}: {
  theme: 'dark' | 'light';
  onChangeTheme: (theme: 'dark' | 'light') => void;
  onNewProject: () => void;
}) {
  const [, navigate] = useLocation();
  const [param] = useQueryParam('step');
  const index = Math.max(
    0,
    STEPS.findIndex((s) => s.id === param),
  );
  const step = STEPS[index]!;
  const { query, form, error } = useSettingsForm();
  const servers = useModelEndpoints();
  const [leaving, setLeaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const unseen = form?.settings.introSeen === false;
  const setSettings = form?.setSettings;
  useEffect(() => {
    if (!unseen) return;
    // Not a setting a person changes, so it says nothing; when it fails, the page opens once more.
    api<FactorySettings>('/api/factory/settings', 'PATCH', { introSeen: true }).then(setSettings, () => null);
  }, [unseen, setSettings]);

  // The next step starts at its top, also for who reads with the ears.
  const shown = useRef(step.id);
  useEffect(() => {
    if (shown.current === step.id) return;
    shown.current = step.id;
    const scroller = heading.current?.closest('.content');
    if (scroller) scroller.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step.id]);

  const pathOf = (id: StepId) => `/welcome?step=${id}`;
  const next = STEPS[index + 1];
  const goOn = async () => {
    const instead = step.id === 'agent' && form ? betterDefault(form.settings) : undefined;
    if (instead && form) {
      const { enabledProviders, defaultAgent } = form.settings;
      setLeaving(true);
      // The personas follow: a step of an agent that is off falls back to the default one.
      const saved = await form.save({
        defaultAgent: instead,
        enabledProviders: enabledProviders.filter((id) => id !== defaultAgent),
      });
      setLeaving(false);
      if (!saved) return;
    }
    navigate(next ? pathOf(next.id) : '/');
  };

  const needsForm = step.id === 'agent' || step.id === 'merging';
  return (
    <div className="welcome">
      <PageHeader
        title={t('Introduction')}
        actions={
          <Link href="/" className="btn btn-sm btn-ghost">
            {t('Skip')}
          </Link>
        }
      />
      <nav aria-label={t('Steps of the introduction')}>
        <ol className="welcome-steps">
          {STEPS.map((s, i) => (
            <li key={s.id} data-done={i < index || undefined}>
              <Link href={pathOf(s.id)} aria-current={i === index ? 'step' : undefined}>
                <span className="welcome-step-mark" aria-hidden>
                  {i < index ? <Check className="icon" /> : i + 1}
                </span>
                <span className="welcome-step-label">{s.label}</span>
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      <section className="welcome-body" aria-labelledby="welcome-step">
        <h2 id="welcome-step" ref={heading} tabIndex={-1}>
          {step.id === 'how' ? t('Welcome to Emberline') : step.label}
        </h2>
        {error && (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        )}
        {step.id === 'how' && <HowStep theme={theme} onChangeTheme={onChangeTheme} />}
        {step.id === 'places' && <PlacesStep />}
        {needsForm && !form && (
          <SectionState
            loading={query.loading}
            error={query.error}
            onRetry={query.refresh}
            loadingText={t('Loading the settings…')}
            emptyText={t('There are no settings yet.')}
            errorPrefix={t('Could not load the settings')}
          />
        )}
        {step.id === 'agent' && form && <AgentStep form={form} />}
        {step.id === 'merging' && form && <MergingStep form={form} />}
        {step.id === 'project' && (
          <ProjectStep
            connected={!form || servers.loading || agentConnected(form.settings, servers.data ?? [])}
            onNewProject={onNewProject}
          />
        )}
      </section>
      <footer className="welcome-foot">
        {index > 0 && (
          <Link href={pathOf(STEPS[index - 1]!.id)} className="btn">
            {t('Back')}
          </Link>
        )}
        <button
          type="button"
          // The last step has its own main button: the one that begins a project.
          className={next ? 'btn btn-primary' : 'btn'}
          disabled={leaving}
          onClick={() => void goOn()}
        >
          {next ? t('Next') : t('Go to Home')}
        </button>
      </footer>
    </div>
  );
}
