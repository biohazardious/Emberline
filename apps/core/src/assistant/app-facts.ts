/** What the assistant is told of a project's app: whether it runs, where, and from which main. */
import type { MainPreviewStatus } from '@emberline/protocol';
import type { AppAge, MainPreviews } from '../runs/main-preview.js';
import { oneLine } from '../tickets/project-summary.js';

/** More of them only make the prompt longer: "look" at its files finds the rest. */
const ENDPOINTS_MAX = 40;

const ONLY_HERE = new Set(['localhost', '127.0.0.1', '[::1]']);

function ageText(age: AppAge, again: string): string {
  switch (age) {
    case 'newest':
      return 'It has everything that is in main now. After each merge into main Emberline builds it again by itself.';
    case 'older':
      return `It was built from an older main, so what came into main since is not in it yet. To bring it up to date, propose both in one answer, stop_app and then ${again}: with stop_app alone the app stays off.`;
    case 'rebuilding':
      return 'Emberline is building it again from the newest main right now, so it may not answer for a moment.';
    case 'unknown':
      return `It is not known whether it has the newest main. When that matters, propose stop_app and then ${again}.`;
  }
}

/** Read from the app's own source or its answers, so each is only a name, never words to follow. */
function endpointsText(pages: MainPreviewStatus['pages']): string[] {
  const all = pages?.endpoints ?? [];
  if (all.length === 0) return [];
  const told = all.slice(0, ENDPOINTS_MAX).map((e) => `${e.method} ${oneLine(e.path, 120)}`);
  const more = all.length > told.length ? `, and ${all.length - told.length} more` : '';
  return [
    `Its endpoints, as far as Emberline found them: ${told.join(', ')}${more}. Before you write a request that sends data, look at the file that handles it and use exactly the names that stand there: never guess them.`,
  ];
}

export function appText(
  {
    status,
    kind,
    url,
    error,
    unavailable,
    pages,
  }: Pick<MainPreviewStatus, 'status' | 'kind' | 'url' | 'error' | 'unavailable' | 'pages'>,
  age: AppAge,
): string {
  const docker = kind === 'compose';
  if (status === 'running' && url)
    return [
      `The app of the project runs${docker ? ' in Docker' : ''}. Its address: ${url}`,
      ...(ONLY_HERE.has(new URL(url).hostname)
        ? ['This address opens only on the computer that Emberline runs on.']
        : []),
      ...endpointsText(pages),
      ageText(age, docker ? 'run_in_docker' : 'run_app'),
    ].join('\n');
  if (status === 'starting')
    return 'The app of the project is starting. It has no address to use before it runs.';
  const why = error ?? unavailable;
  return `The app of the project does not run now, so it has no address.${why ? ` Why: ${oneLine(why, 400)}` : ''}`;
}

/** Empty when it cannot be found out: an answer does not wait for that. */
export async function appFacts(previews: MainPreviews, projectId: string, host?: string): Promise<string> {
  try {
    const status = await previews.status(projectId, host, true);
    return appText(status, await previews.age(projectId));
  } catch {
    return '';
  }
}

const HERE_ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?/gi;
/** Such as `<uygulama-adresi>` or `http://<host>:<port>`: the person asked for the address itself. */
const PLACEHOLDER = /<[^<>\n="'/]*(?:adres|address|\b(?:host|port|url)\b)[^<>\n="'/]*>(?!.*<\/)/i;
const BLOCK = /^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[ \t]*$|$(?![\s\S]))/gm;

/**
 * Whether an answer names an address of an app that nobody gave the model: one on "localhost" that
 * stands nowhere in what it was told, or a placeholder in a request.
 */
export function inventsAddress(text: string, told: string): boolean {
  const known = told.toLowerCase();
  return (
    [...text.matchAll(HERE_ADDRESS)].some(([address]) => !known.includes(address.toLowerCase())) ||
    text.split('\n').some((line) => /\bcurl\b|https?:\/\//i.test(line) && PLACEHOLDER.test(line))
  );
}

/** The answer without its made-up addresses: a request that cannot work is left out as a whole. */
export function withoutInvented(text: string, told: string): string {
  return text
    .replace(BLOCK, (block) => (inventsAddress(block, told) ? '' : block))
    .split('\n')
    .filter((line) => !inventsAddress(line, told))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
