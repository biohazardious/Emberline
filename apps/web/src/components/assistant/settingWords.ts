/** The words of a settings change on its card: the ones Settings uses for the same thing. */
import {
  type AgentId,
  type AssistantAddition,
  type AssistantChange,
  type AssistantSettingId,
  type AssistantSettingsPage,
  type ForgeProvider,
  LANGUAGES,
  PROVIDER_REGISTRY,
} from '@emberline/protocol';
import { PROVIDER_LABEL } from '../../forgeAccounts';
import { dateLocale, t } from '../../i18n';
import { dollars } from '../../money';
import { personaMeta } from '../PersonaBadge';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { THEMES } from '../settings/ThemePicker';

const SETTING_LABEL: Record<AssistantSettingId, string> = {
  language: t('Language'),
  theme: t('Theme'),
  default_agent: t('Agent for new tasks'),
  merge: t('Merge when checks pass'),
  second_review: t('Review by a second agent'),
  build_check: t('Build, lint and test'),
  hold_unchecked: t('Wait when nothing was checked'),
  unfinished_code: t('Look for unfinished code'),
  completion_signal: t('Agent must say it is finished'),
  auto_start: t('Start ready tasks automatically'),
  take_backlog: t('Take from the backlog'),
  same_time: t('Tasks at the same time'),
  per_project: t('Tasks per project at the same time'),
  starts_per_day: t('Automatic starts per project and day'),
  agent_tasks: t('Tasks that agents add'),
  combine_lines: t('Combine lines added at the same place'),
  one_after_other: t('One after the other on the same files'),
  outputs_gb: t('Space for build outputs'),
  limit_new: t('New tasks at a usage limit'),
  limit_running: t('Running tasks at a usage limit'),
  limit_failed: t('When an agent fails or is not signed in'),
  commits_by: t('Commit identity'),
  token_limit: t('Token limit for each task'),
  local_only: t('Use only local models'),
  keep_pushed: t('Push main after each merge'),
  auto_pull: t('Fetch new commits automatically'),
  notify: t('ntfy or webhook'),
  tell_needs_you: t('Tell me when an agent needs me'),
  tell_ready: t('Tell me when work is ready to review'),
  tell_limit: t('Tell me when an agent reaches its usage limit'),
  tell_limit_over: t('Tell me when a usage limit is over'),
  tell_git: t('Tell me when a pull stops, or a release or deploy ends'),
  tell_new_version: t('Tell me when a new version of Emberline is out'),
  mute_project: t('No notifications about this project'),
  quiet_hours: t('Quiet hours'),
  backups: t('Back up automatically'),
  backups_kept: t('Scheduled backups to keep'),
  assistant_tokens: t('Tokens a day for the assistant'),
  cost_limit: t('Monthly limit in US dollars'),
  update_check: t('Look for updates'),
};

export function valueText(setting: AssistantSettingId, value: string): string {
  if (value === 'on') return t('On');
  if (value === 'off') return t('Off');
  if (value === 'none') return t('No limit');
  switch (setting) {
    case 'language':
      return LANGUAGES.find((l) => l.id === value)?.label ?? value;
    case 'theme':
      return THEMES.find((theme) => theme.id === value)?.label ?? value;
    case 'default_agent':
      return PROVIDER_REGISTRY[value as AgentId]?.shortLabel ?? value;
    case 'limit_new':
    case 'limit_running':
    case 'limit_failed':
      return value === 'fallback' ? t('Continue on another agent') : t('Wait for it');
    case 'token_limit':
    case 'assistant_tokens':
      return t('{n} tokens', { n: formatTokensCompact(Number(value)) });
    case 'cost_limit':
      return dollars(Number(value));
    case 'outputs_gb':
      return `${value} GB`;
    case 'quiet_hours':
      return value.replace('-', ' – ');
    case 'backups': {
      const [every, ...rest] = value.split(' ');
      const time = rest.at(-1) ?? '';
      if (every === 'day') return t('Every day at {time}', { time });
      const day = new Date(Date.UTC(2026, 0, 4 + Number(rest[0]))).toLocaleDateString(dateLocale, {
        weekday: 'long',
        timeZone: 'UTC',
      });
      return t('Every week, {day} at {time}', { day, time });
    }
    default:
      return value;
  }
}

const VENDOR: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Google Gemini' };
const SDK: Record<string, string> = {
  java: 'Java',
  dotnet: '.NET',
  platformio: 'PlatformIO',
  android: 'Android',
  flutter: 'Flutter',
  'esp-qemu': 'ESP32 QEMU',
};

export function changeTitle(change: AssistantChange, projectName: (id: string) => string): string {
  if (change.kind === 'setting') return SETTING_LABEL[change.setting];
  if (change.kind === 'agent')
    return change.persona === 'assistant'
      ? t('Who answers for the assistant')
      : t('Agent for {persona}', { persona: personaMeta(change.persona).label });
  if (change.kind === 'tool')
    return change.type === 'mcp'
      ? t('MCP server {name}', { name: change.name })
      : t('Skill {name}', { name: change.name });
  const { choice, projectId, exists } = change;
  const project = projectId === null ? '' : projectName(projectId);
  const titles: Record<AssistantAddition, string> = {
    git_account: t('Add a Git account: {provider}', {
      provider: PROVIDER_LABEL[choice as ForgeProvider] ?? choice ?? '',
    }),
    repository: t('Connect {project} to a repository', { project }),
    ssh_key:
      projectId === null
        ? exists
          ? t("Show Emberline's SSH key")
          : t('Make an SSH key')
        : exists
          ? t('Show the SSH key of {project}', { project })
          : t('Make an SSH key for {project}', { project }),
    mcp_server: t('Add an MCP server'),
    sdk: t('Install {name}', { name: change.fields.name ?? SDK[choice ?? ''] ?? choice ?? '' }),
    custom_sdk: t('Add an SDK'),
    channel: choice === 'ntfy' ? t('Send messages to ntfy') : t('Send messages to a webhook'),
    api_key: t('Add an API key: {vendor}', { vendor: VENDOR[choice ?? ''] ?? '' }),
    server: t('Add a server'),
    test_account: t('Add a test account for {project}', { project }),
  };
  return titles[change.what];
}

/** The label of a field, and an example where the words alone do not tell what goes in. */
export function fieldLabel(what: AssistantAddition, name: string): { label: string; example?: string } {
  switch (name) {
    case 'url':
      if (what === 'git_account')
        return { label: t('Address of the server'), example: 'https://git.example.com' };
      if (what === 'repository')
        return { label: t('Address of the repository'), example: 'https://github.com/you/project.git' };
      if (what === 'custom_sdk')
        return { label: t('Archive address'), example: 'https://example.com/sdk-linux-x64.tar.gz' };
      if (what === 'channel') return { label: t('Address'), example: 'https://ntfy.sh/my-topic' };
      return { label: t('Address') };
    case 'name':
      return { label: t('Name') };
    case 'runs':
      return { label: t('Command or address'), example: 'npx -y @example/mcp-server' };
    case 'sha256':
      return { label: t('SHA-256 checksum') };
    case 'programs':
      return { label: t('Program folder'), example: 'bin' };
    case 'variables':
      return { label: t('Variables (optional)'), example: 'SDK_HOME={folder}' };
    case 'host':
      return { label: t('Address of the server'), example: '192.168.1.20' };
    case 'user':
    case 'username':
      return { label: t('User name') };
    case 'port':
      return { label: t('Port') };
    case 'token':
      return { label: t('Token') };
    case 'key':
      return { label: t('API key') };
    case 'password':
      return { label: t('Password') };
    default:
      return { label: name };
  }
}

/** Where in Settings the thing stands afterwards. */
export const PAGE_OF: Partial<Record<AssistantAddition, AssistantSettingsPage>> = {
  git_account: 'git',
  mcp_server: 'mcp_plugins',
  sdk: 'sdks',
  custom_sdk: 'sdks',
  channel: 'notifications',
  api_key: 'providers',
  server: 'servers',
};
