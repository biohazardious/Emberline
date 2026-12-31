import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  BadgeCheck,
  Bell,
  Bot,
  Rocket,
  Container,
  GitMerge,
  KeySquare,
  MessageCircle,
  Package,
  Paperclip,
  Plug,
  Route,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
} from 'lucide-react';
import { fold, t } from '../../i18n';

export type SettingsTab =
  | 'general'
  | 'providers'
  | 'assistant'
  | 'local-models'
  | 'quota'
  | 'autopilot'
  | 'git'
  | 'servers'
  | 'notifications'
  | 'backups'
  | 'uploads'
  | 'checks'
  | 'routing'
  | 'mcp_plugins'
  | 'sdks'
  | 'certificates'
  | 'docker';

export interface SettingsSection {
  id: SettingsTab;
  label: string;
  icon: LucideIcon;
  level: 'basic' | 'advanced';
  /** What a person can find in it: the words on the page, and others they may look for. */
  settings: readonly { label: string; also?: string }[];
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    id: 'general',
    label: t('General'),
    icon: SlidersHorizontal,
    level: 'basic',
    settings: [
      { label: t('Theme'), also: t('dark light appearance colors') },
      { label: t('Screen reader in terminals'), also: t('accessibility read out') },
      { label: t('Language'), also: 'english turkish türkçe dil' },
      { label: t('Account'), also: t('admin password change sign out sessions logout') },
      {
        label: t('Second step at sign-in'),
        also: t('two factor 2fa totp authenticator app code recovery phone security'),
      },
      { label: t('Password for previews'), also: t('preview port network security running app') },
      { label: t('Updates'), also: t('version release upgrade github token') },
    ],
  },
  {
    id: 'providers',
    label: t('Agents'),
    icon: Bot,
    level: 'basic',
    settings: [
      { label: t('Agent for new tasks'), also: t('default provider') },
      {
        label: t('Agents'),
        also: t(
          'install update sign in login api key claude codex antigravity copilot aider opencode cli models subscription',
        ),
      },
    ],
  },
  {
    id: 'local-models',
    label: t('Local models'),
    icon: Server,
    level: 'basic',
    settings: [
      {
        label: t('Local models'),
        also: t('ollama lm studio llama.cpp vllm server endpoint own gpu context'),
      },
    ],
  },
  {
    id: 'assistant',
    label: t('Assistant'),
    icon: MessageCircle,
    level: 'basic',
    settings: [
      { label: t('Assistant'), also: t('chat button talk suggestions') },
      { label: t('Who answers'), also: t('model fallback claude antigravity local') },
      { label: t('Tokens a day'), also: t('limit budget usage') },
      { label: t('Mode'), also: t('plan half full auto automatic start without asking approve card') },
    ],
  },
  {
    id: 'quota',
    label: t('Usage limits'),
    icon: Timer,
    level: 'basic',
    settings: [
      { label: t('Tasks at the same time'), also: t('parallel runs concurrency slots') },
      { label: t('Usage limits'), also: t('quota reset resume subscription') },
      {
        label: t('Cost this month'),
        also: t('money price dollars spending bill budget api key monthly limit'),
      },
      { label: t('When an agent reaches its limit'), also: t('wait continue fallback handoff switch') },
    ],
  },
  {
    id: 'autopilot',
    label: t('Finished work'),
    icon: GitMerge,
    level: 'basic',
    settings: [
      { label: t('Merge when checks pass'), also: t('automatic merge done') },
      { label: t('Review by a second agent'), also: t('cross provider critic rival') },
      { label: t('Commit identity'), also: t('git author name email') },
    ],
  },
  {
    id: 'git',
    label: t('Git accounts'),
    icon: KeySquare,
    level: 'basic',
    settings: [
      {
        label: t('Git accounts'),
        also: t('forge github gitlab gitea azure devops tfs token pull request push'),
      },
      { label: t('SSH key'), also: t('deploy key public') },
      { label: t('Trusted host keys'), also: t('known hosts fingerprint ssh') },
    ],
  },
  {
    id: 'servers',
    label: t('Servers'),
    icon: Rocket,
    level: 'basic',
    settings: [
      { label: t('Your servers'), also: t('deploy publish live ssh key host production own server nas') },
    ],
  },
  {
    id: 'notifications',
    label: t('Notifications'),
    icon: Bell,
    level: 'basic',
    settings: [
      { label: t('Notify this browser'), also: t('web push desktop phone alert device') },
      { label: t('ntfy or webhook'), also: t('phone push alert discord slack notify webhooks') },
      { label: t('Tell me when'), also: t('events needs you ready to review usage limit git') },
      { label: t('Quiet hours'), also: t('night silence mute do not disturb sleep time zone') },
    ],
  },
  {
    id: 'backups',
    label: t('Backups'),
    icon: Archive,
    level: 'basic',
    settings: [
      { label: t('Back up automatically'), also: t('schedule daily weekly snapshot') },
      { label: t('Back up now'), also: t('restore download database export') },
    ],
  },
  {
    id: 'uploads',
    label: t('Uploads'),
    icon: Paperclip,
    level: 'basic',
    settings: [{ label: t('Uploads'), also: t('files attachments pictures images documents delete space') }],
  },
  {
    id: 'checks',
    label: t('Checks and limits'),
    icon: ShieldCheck,
    level: 'advanced',
    settings: [
      { label: t('Build, lint and test'), also: t('gate self healing') },
      { label: t('Look for unfinished code'), also: t('diff audit slop todo') },
      { label: t('Look for secrets'), also: t('secret guard keys env') },
      { label: t('Agent must say it is finished'), also: t('completion signal ticket_complete') },
      { label: t('Combine lines added at the same place'), also: t('auto resolve additive conflicts') },
      { label: t('One after the other on the same files'), also: t('serialize overlapping tickets') },
      { label: t('Pause all automatic starts'), also: t('auto start pickup queue ready tasks') },
      { label: t('Take from the backlog'), also: t('pull backlog queue') },
      { label: t('Tasks per project at the same time'), also: t('parallel tickets') },
      { label: t('Automatic starts per project and day'), also: t('daily run budget') },
      { label: t('Tasks that agents add'), also: t('ticket depth generations') },
      { label: t('Space for build outputs'), also: t('archive storage gb apk installer') },
    ],
  },
  {
    id: 'routing',
    label: t('Agent per persona'),
    icon: Route,
    level: 'advanced',
    settings: [
      { label: t('Agent per persona'), also: t('routing model fallback chain preset AI suggest strength') },
      { label: t('Add persona'), also: t('role custom instructions edit delete') },
      {
        label: t("When an agent can't go on"),
        also: t('when it fails fallback agent takes over usage limit not signed in'),
      },
    ],
  },
  {
    id: 'mcp_plugins',
    label: t('Tools and skills'),
    icon: Plug,
    level: 'advanced',
    settings: [
      { label: t('MCP servers'), also: 'tools' },
      { label: t('Skills'), also: t('plugins instructions') },
    ],
  },
  {
    id: 'sdks',
    label: t('Project SDKs'),
    icon: Package,
    level: 'advanced',
    settings: [
      { label: t('Project SDKs'), also: t('android flutter java rust go toolchain install custom stm32') },
    ],
  },
  {
    id: 'certificates',
    label: t('Certificates'),
    icon: BadgeCheck,
    level: 'advanced',
    settings: [
      { label: t('Certificates'), also: t('ca tls ssl https root authority self signed trust company') },
    ],
  },
  {
    id: 'docker',
    label: 'Docker',
    icon: Container,
    level: 'advanced',
    settings: [{ label: 'Docker', also: t('containers images volumes engine disk prune') }],
  },
];

/** Addresses from before 0.11, and the short names other places use. */
const MOVED: Readonly<Record<string, SettingsTab>> = {
  account: 'general',
  updates: 'general',
  automation: 'autopilot',
  ssh_key: 'git',
};

/** The section an address asks for; `view` is what the Providers tab had inside it. */
export function sectionOf(tab: string | null, view: string | null): SettingsTab {
  if (tab === 'providers' && (view === 'routing' || view === 'sdks')) return view;
  const id = (tab && MOVED[tab]) ?? tab;
  return SETTINGS_SECTIONS.find((s) => s.id === id)?.id ?? 'general';
}

export interface SettingsHit {
  section: SettingsSection;
  label: string;
}

export const settingsPath = (section: SettingsTab, setting?: string): string =>
  `/settings?tab=${section}${setting ? `&setting=${encodeURIComponent(setting)}` : ''}`;

/** Every setting whose words hold all words of `query`, in the order of the page. */
export function searchSettings(query: string): SettingsHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return SETTINGS_SECTIONS.flatMap((section) =>
    section.settings
      .filter(({ label, also = '' }) => {
        const text = fold(`${label} ${also} ${section.label}`);
        return words.every((word) => text.includes(word));
      })
      .map(({ label }) => ({ section, label })),
  );
}
