import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  Bot,
  Container,
  GitMerge,
  KeySquare,
  Package,
  Plug,
  Route,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
} from 'lucide-react';

export type SettingsTab =
  | 'general'
  | 'providers'
  | 'local-models'
  | 'quota'
  | 'autopilot'
  | 'git'
  | 'notifications'
  | 'checks'
  | 'routing'
  | 'mcp_plugins'
  | 'sdks'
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
    label: 'General',
    icon: SlidersHorizontal,
    level: 'basic',
    settings: [
      { label: 'Theme', also: 'dark light appearance colors' },
      { label: 'Account', also: 'admin password change sign out sessions logout' },
      { label: 'Updates', also: 'version release upgrade github token' },
    ],
  },
  {
    id: 'providers',
    label: 'Agents',
    icon: Bot,
    level: 'basic',
    settings: [
      { label: 'Agent for new tasks', also: 'default provider' },
      {
        label: 'Agents',
        also: 'install update sign in login api key claude codex antigravity copilot aider opencode cli models subscription',
      },
    ],
  },
  {
    id: 'local-models',
    label: 'Local models',
    icon: Server,
    level: 'basic',
    settings: [
      { label: 'Local models', also: 'ollama lm studio llama.cpp vllm server endpoint own gpu context' },
    ],
  },
  {
    id: 'quota',
    label: 'Usage limits',
    icon: Timer,
    level: 'basic',
    settings: [
      { label: 'Tasks at the same time', also: 'parallel runs concurrency slots' },
      { label: 'Usage limits', also: 'quota reset resume subscription' },
      { label: 'When an agent reaches its limit', also: 'wait continue fallback handoff switch' },
    ],
  },
  {
    id: 'autopilot',
    label: 'Finished work',
    icon: GitMerge,
    level: 'basic',
    settings: [
      { label: 'Merge when checks pass', also: 'automatic merge done' },
      { label: 'Review by a second agent', also: 'cross provider critic rival' },
      { label: 'Commit identity', also: 'git author name email' },
    ],
  },
  {
    id: 'git',
    label: 'Git accounts',
    icon: KeySquare,
    level: 'basic',
    settings: [
      { label: 'Git accounts', also: 'forge github gitlab gitea token pull request push' },
      { label: 'SSH key', also: 'deploy key public' },
      { label: 'Trusted host keys', also: 'known hosts fingerprint ssh' },
    ],
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: Bell,
    level: 'basic',
    settings: [
      { label: 'Notify this browser', also: 'web push desktop phone alert device' },
      { label: 'ntfy or webhook', also: 'phone push alert discord slack notify webhooks' },
      { label: 'Tell me when', also: 'events needs you ready to review usage limit git' },
    ],
  },
  {
    id: 'checks',
    label: 'Checks and limits',
    icon: ShieldCheck,
    level: 'advanced',
    settings: [
      { label: 'Build, lint and test', also: 'gate self healing' },
      { label: 'Look for unfinished code', also: 'diff audit slop todo' },
      { label: 'Look for secrets', also: 'secret guard keys env' },
      { label: 'Agent must say it is finished', also: 'completion signal ticket_complete' },
      { label: 'Combine lines added at the same place', also: 'auto resolve additive conflicts' },
      { label: 'One after the other on the same files', also: 'serialize overlapping tickets' },
      { label: 'Start ready tasks automatically', also: 'auto start pickup queue' },
      { label: 'Take from the backlog', also: 'pull backlog queue' },
      { label: 'Tasks per project at the same time', also: 'parallel tickets' },
      { label: 'Automatic starts per project and day', also: 'daily run budget' },
      { label: 'Tasks that agents add', also: 'ticket depth generations' },
      { label: 'Space for build outputs', also: 'archive storage gb apk installer' },
    ],
  },
  {
    id: 'routing',
    label: 'Agent per persona',
    icon: Route,
    level: 'advanced',
    settings: [{ label: 'Agent per persona', also: 'routing model fallback chain preset rank' }],
  },
  {
    id: 'mcp_plugins',
    label: 'Tools and skills',
    icon: Plug,
    level: 'advanced',
    settings: [
      { label: 'MCP servers', also: 'tools' },
      { label: 'Skills', also: 'plugins instructions' },
    ],
  },
  {
    id: 'sdks',
    label: 'Project SDKs',
    icon: Package,
    level: 'advanced',
    settings: [{ label: 'Project SDKs', also: 'android flutter java rust go toolchain install' }],
  },
  {
    id: 'docker',
    label: 'Docker',
    icon: Container,
    level: 'advanced',
    settings: [{ label: 'Docker', also: 'containers images volumes engine disk prune' }],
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
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return SETTINGS_SECTIONS.flatMap((section) =>
    section.settings
      .filter(({ label, also = '' }) => {
        const text = `${label} ${also} ${section.label}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map(({ label }) => ({ section, label })),
  );
}
