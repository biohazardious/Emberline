import type { FactorySettings, UpdateFactorySettingsBody } from '@emberline/protocol';
import type { Db } from '../db/index.js';
import type { RunService } from '../runs/service.js';
import type { Scheduler } from '../scheduler/service.js';
import type { ToolchainService } from '../toolchain/service.js';
import { getFactorySettings, updateFactorySettings } from './settings.js';

export interface SaveSettingsDeps {
  db: Db;
  runs: RunService;
  scheduler: Scheduler;
  toolchain: ToolchainService;
}

/** A person's change to the settings, with what has to happen at once because of it. */
export function saveFactorySettings(
  { db, runs, scheduler, toolchain }: SaveSettingsDeps,
  patch: UpdateFactorySettingsBody,
): FactorySettings {
  const quotaBefore = getFactorySettings(db).buildOutputsQuotaGb;
  const updated = updateFactorySettings(db, patch);
  // A lower build output quota applies now, not at each project's next archive pass.
  if (updated.buildOutputsQuotaGb < quotaBefore) void runs.outputs.enforceQuota();
  // A policy switch or a new key may let waiting runs move to a fallback route now.
  scheduler.wake();
  if (patch.enabledProviders && process.env.NODE_ENV === 'production')
    toolchain.ensureEnabledProvidersInstalled(updated.enabledProviders);
  return updated;
}
