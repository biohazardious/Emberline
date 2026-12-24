import {
  DOCKER_ENGINE_UNREACHABLE_HINT,
  type DockerEngineStatus,
  type DockerOverview,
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

/** What the Docker page says when the engine leaves previews without the limits Emberline sets. */
export function dockerUnlimitedText(unlimited: DockerOverview['unlimited']): string | null {
  if (!unlimited?.length) return null;
  if (unlimited.length === 2)
    return t(
      "This engine does not enforce the memory and CPU limits of previews: each may use as much as the engine's own container.",
    );
  return unlimited[0] === 'memory'
    ? t(
        "This engine does not enforce the memory limit of previews: each may use as much as the engine's own container.",
      )
    : t(
        "This engine does not enforce the CPU limit of previews: each may use as much as the engine's own container.",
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
