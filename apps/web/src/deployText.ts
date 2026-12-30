import type { Deployment } from '@emberline/protocol';
import { t, tServer } from './i18n';

export const isOpen = ({ state }: Deployment): boolean => state === 'sending' || state === 'running';

/** A place with its server, or the server alone where both are called the same. */
export const placeText = (name: string, serverName: string): string =>
  name === serverName ? name : `${name} (${serverName})`;

/** How a deploy stands, in one or two sentences. */
export function deploymentText({ state, phase, left, error, serverName, place }: Deployment): string {
  if (state === 'sending') return t('Sending the files…');
  if (state === 'running')
    return {
      files: t('Putting the files in place…'),
      command: t('Running the command…'),
      check: t('Waiting for the address to answer…'),
      back: t('It failed. The version from before is coming back…'),
    }[phase ?? 'files'];
  if (state === 'live')
    return t('It runs on {server}.', { server: placeText(place ?? serverName, serverName) });
  const now = {
    untouched: t('Nothing was changed on the server.'),
    restored: t('The version from before is back and runs.'),
    broken: t('The version from before could not be started again. Look at the server.'),
    first: t('There was no version before it to go back to.'),
    unknown: t('What runs there now is not known. Look at the server.'),
  }[left ?? 'unknown'];
  return [error && tServer(error), now].filter(Boolean).join(' ');
}
