import type { FactorySettings } from '@emberline/protocol';
import { TOLD_MS, useApi } from './useApi';

/** Factory settings query shared across Settings, Roadmap and Quota views. */
export function useFactorySettings(intervalMs: number | false = TOLD_MS) {
  return useApi<FactorySettings>('/api/factory/settings', intervalMs);
}
