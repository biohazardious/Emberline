/** What the assistant is told of a project's app: whether it runs, where, and from which main. */
import type { MainPreviewStatus } from '@emberline/protocol';
import type { AppAge, MainPreviews } from '../runs/main-preview.js';
import { oneLine } from '../tickets/project-summary.js';

const ONLY_HERE = new Set(['localhost', '127.0.0.1', '[::1]']);

function ageText(age: AppAge, again: string): string {
  switch (age) {
    case 'newest':
      return 'It has everything that is in main now. After each merge into main Emberline builds it again by itself.';
    case 'older':
      return `It was built from an older main, so what came into main since is not in it yet. To bring it up to date, propose stop_app and then ${again}.`;
    case 'rebuilding':
      return 'Emberline is building it again from the newest main right now, so it may not answer for a moment.';
    case 'unknown':
      return `It is not known whether it has the newest main. When that matters, propose stop_app and then ${again}.`;
  }
}

export function appText(
  {
    status,
    kind,
    url,
    error,
    unavailable,
  }: Pick<MainPreviewStatus, 'status' | 'kind' | 'url' | 'error' | 'unavailable'>,
  age: AppAge,
): string {
  const docker = kind === 'compose';
  if (status === 'running' && url)
    return [
      `The app of the project runs${docker ? ' in Docker' : ''}. Its address: ${url}`,
      ...(ONLY_HERE.has(new URL(url).hostname)
        ? ['This address opens only on the computer that Emberline runs on.']
        : []),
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
