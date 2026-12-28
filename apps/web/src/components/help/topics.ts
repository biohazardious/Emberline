import {
  Bot,
  CircleHelp,
  Code,
  Eye,
  GitBranch,
  GitMerge,
  ScanSearch,
  House,
  Keyboard,
  type LucideIcon,
  Map,
  MessageCircle,
  Rocket,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SquareKanban,
  Timer,
  Workflow,
  BookOpen,
} from 'lucide-react';
import { projectIdFromPath } from '../../projectPaths';
import { fold, t } from '../../i18n';

export type HelpTopicId =
  | 'start'
  | 'words'
  | 'places'
  | 'home'
  | 'tasks'
  | 'run'
  | 'review'
  | 'assistant'
  | 'code'
  | 'analysis'
  | 'git'
  | 'agents'
  | 'limits'
  | 'automatic'
  | 'phone'
  | 'deploy'
  | 'safety'
  | 'problems'
  | 'keys';

export interface HelpTopic {
  id: HelpTopicId;
  label: string;
  icon: LucideIcon;
  /** Other words people look for it by. */
  also: string;
}

/** The list on the Help page and what search finds; what the topics say is in content.tsx, loaded with the page. */
export const HELP_GROUPS: readonly { label: string; topics: readonly HelpTopic[] }[] = [
  {
    label: t('Start here'),
    topics: [
      {
        id: 'start',
        label: t('How it works'),
        icon: Sparkles,
        also: t('introduction begin first task guide tutorial'),
      },
      {
        id: 'words',
        label: t('What is what'),
        icon: BookOpen,
        also: t('words glossary meaning agent task run persona branch merge token group'),
      },
      { id: 'places', label: t('Where to find what'), icon: Map, also: t('pages menu navigation tour') },
    ],
  },
  {
    label: t('Every day'),
    topics: [
      {
        id: 'home',
        label: t('Home and statuses'),
        icon: House,
        also: t('needs you ready to review working waiting done running'),
      },
      {
        id: 'tasks',
        label: t('Tasks and plan'),
        icon: SquareKanban,
        also: t('board backlog ideas milestones issues dependencies new task schedule'),
      },
      {
        id: 'run',
        label: t('Following an agent'),
        icon: Eye,
        also: t('question answer message terminal activity stop branch'),
      },
      {
        id: 'review',
        label: t('Review and merge'),
        icon: GitMerge,
        also: t('changes comments request changes checks undo merge conflict'),
      },
      {
        id: 'assistant',
        label: t('The assistant'),
        icon: MessageCircle,
        also: t('chat button request settings card'),
      },
      {
        id: 'code',
        label: t('Code and preview'),
        icon: Code,
        also: t('files editor browser demo qa check playtest shell builds'),
      },
      {
        id: 'analysis',
        label: t('Project analysis'),
        icon: ScanSearch,
        also: t('security scan report vulnerabilities bugs trivy gitleaks semgrep'),
      },
      {
        id: 'git',
        label: t('Git and releases'),
        icon: GitBranch,
        also: t('commit branch push pull roll back tag version github'),
      },
    ],
  },
  {
    label: t('Setting it up'),
    topics: [
      {
        id: 'agents',
        label: t('Agents and models'),
        icon: Bot,
        also: t('install sign in api key claude codex ollama local persona fallback'),
      },
      {
        id: 'limits',
        label: t('Usage and limits'),
        icon: Timer,
        also: t('tokens cost quota reset pause subscription'),
      },
      {
        id: 'automatic',
        label: t('What happens by itself'),
        icon: Workflow,
        also: t('automatic start merge checks schedule'),
      },
      {
        id: 'phone',
        label: t('Phone and notifications'),
        icon: Smartphone,
        also: t('install app push ntfy quiet hours https'),
      },
      {
        id: 'deploy',
        label: t('Deploying'),
        icon: Rocket,
        also: t('publish live server ssh nas production'),
      },
      {
        id: 'safety',
        label: t('Safety and backups'),
        icon: ShieldCheck,
        also: t('secrets password restore update vpn keys'),
      },
    ],
  },
  {
    label: t('When you are stuck'),
    topics: [
      {
        id: 'problems',
        label: t('Solving problems'),
        icon: CircleHelp,
        also: t('error does not start failed stuck waiting signed out wrong'),
      },
      { id: 'keys', label: t('Keyboard shortcuts'), icon: Keyboard, also: t('keys ctrl hotkeys') },
    ],
  },
];

export const HELP_TOPICS: readonly HelpTopic[] = HELP_GROUPS.flatMap((g) => g.topics);

export const helpPath = (topic?: HelpTopicId): string => (topic ? `/help?topic=${topic}` : '/help');

/** The topics that hold all words of `query`; `textOf` adds what a topic says. */
export function searchHelp(query: string, textOf: (id: HelpTopicId) => string = () => ''): HelpTopic[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const holds = (text: string) => {
    const folded = fold(text);
    return words.every((word) => folded.includes(word));
  };
  const named = HELP_TOPICS.filter((topic) => holds(`${topic.label} ${topic.also}`));
  // What only mentions the words comes after what is about them.
  const said = HELP_TOPICS.filter((topic) => !named.includes(topic) && holds(textOf(topic.id)));
  return [...named, ...said];
}

const PROJECT_TOPICS: Readonly<Record<string, HelpTopicId>> = {
  tasks: 'tasks',
  code: 'code',
  analysis: 'analysis',
  git: 'git',
  settings: 'automatic',
};

const SETTINGS_TOPICS: Readonly<Record<string, HelpTopicId>> = {
  providers: 'agents',
  'local-models': 'agents',
  routing: 'agents',
  assistant: 'assistant',
  quota: 'limits',
  autopilot: 'automatic',
  checks: 'automatic',
  git: 'git',
  servers: 'deploy',
  notifications: 'phone',
  backups: 'safety',
};

/** The topic about the page that is open, so that Help starts where the question came up. */
export function helpTopicFor(location: string, search = ''): HelpTopicId | undefined {
  const params = new URLSearchParams(search);
  if (location === '/' || location === '/running') return 'home';
  if (location.startsWith('/groups/')) return 'words';
  if (location.startsWith('/runs/')) return params.get('view') === 'changes' ? 'review' : 'run';
  if (location === '/settings') return SETTINGS_TOPICS[params.get('tab') ?? ''];
  if (projectIdFromPath(location) === null) return undefined;
  return PROJECT_TOPICS[location.split('/')[3] ?? ''];
}
