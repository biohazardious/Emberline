import {
  DOCKER_ENGINE_UNREACHABLE_HINT,
  type DockerEngineStatus,
  dockerEngineOffText,
  withHint,
} from '@emberline/protocol';
import { t, tServer } from './i18n';

/** The Dashboard's quiet line about the Docker engine sidecar; null when core does not report it. */
export function dockerEngineLine(docker: DockerEngineStatus | undefined): string | null {
  if (!docker) return null;
  if (!docker.enabled)
    return docker.reason === 'switched_off' ? t('Docker engine: off') : t('Docker engine: not configured');
  if (!docker.checked) return t('Docker engine: checking…');
  if (docker.available)
    return t('Docker engine: on ({version})', { version: docker.version ?? t('unknown version') });
  return withHint(
    docker.error
      ? t('Docker engine: unreachable — {error}', { error: docker.error })
      : t('Docker engine: unreachable'),
    tServer(DOCKER_ENGINE_UNREACHABLE_HINT),
  );
}

/** The Dashboard line's tooltip: why an engine that is not on is off, else what it is. */
export function dockerEngineTitle(docker: DockerEngineStatus): string {
  if (!docker.enabled) return tServer(dockerEngineOffText(docker));
  return t(
    'Isolated Docker engine for agents and previews (on by default; EMBERLINE_DOCKER_ENGINE=0 turns it off)',
  );
}

/** The Docker page's empty state without an engine: switched off, or not configured (an old compose file). */
export function dockerEngineOffState(docker: DockerEngineStatus): { title: string; text: string } {
  return {
    title:
      docker.reason === 'switched_off' ? t('The Docker engine is off.') : t('The Docker engine is missing.'),
    text: tServer(dockerEngineOffText(docker)),
  };
}
