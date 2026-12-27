import {
  type FactorySettings,
  type PersonaRouteMap,
  setPersonas,
  type UpdateFactorySettingsBody,
} from '@emberline/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { saySaved, sayNotice } from '../../savedNotice';
import { useFactorySettings } from '../../hooks/useFactorySettings';
import { keep, readKept, useUnsaved } from '../../keptDrafts';
import type { SettingsTab } from './sections';
import { isMcpDraftDirty, type McpDraft, samePersonaRoutes } from './settingsDraft';

/** What is edited as a whole and saved with a button; null while nothing is changed. */
export interface SettingsDrafts {
  routes: PersonaRouteMap | null;
  tools: McpDraft | null;
}

export interface SettingsForm {
  settings: FactorySettings;
  /** Saves these fields and nothing else; resolves to whether it worked. A failure is shown on the page. */
  save: (patch: UpdateFactorySettingsBody) => Promise<boolean>;
  setSettings: (next: FactorySettings) => void;
  /** Why the last save did not work. */
  error: string | null;
  setNotice: (next: string | null) => void;
  setError: (next: string | null) => void;
  drafts: SettingsDrafts;
  setDraft: (patch: Partial<SettingsDrafts>) => void;
}

const DRAFTS = 'settings';
const NO_DRAFTS: SettingsDrafts = { routes: null, tools: null };

/**
 * The settings with one way to change them: a control saves its own field at once. Persona routes and tools
 * are kept as drafts, so they are still there after a look at another section or page.
 */
export function useSettingsForm() {
  const query = useFactorySettings(10_000);
  const { data: settings, setData, refresh } = query;
  if (settings) setPersonas(settings.personas);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<SettingsDrafts>(() => readKept(DRAFTS) ?? NO_DRAFTS);

  const lastSave = useRef(0);

  const save = useCallback(
    async (patch: UpdateFactorySettingsBody): Promise<boolean> => {
      setError(null);
      sayNotice(null);
      const mine = ++lastSave.current;
      // A switch moves when it is pressed, not when the server has answered; a failure moves it back.
      const flipped = Object.entries(patch).filter(([, value]) => typeof value === 'boolean');
      const put = (entries: [string, unknown][]) =>
        setData((prev) => prev && ({ ...prev, ...Object.fromEntries(entries) } as FactorySettings));
      put(flipped);
      try {
        const saved = await api<FactorySettings>('/api/factory/settings', 'PATCH', patch);
        // Pressed again meanwhile: the answer to the later one decides.
        if (mine === lastSave.current) setData(saved);
        saySaved();
        return true;
      } catch (e) {
        // Pressed again meanwhile: that is what stands there, and the answer below decides.
        if (mine === lastSave.current) put(flipped.map(([key, value]) => [key, !value]));
        setError(errorMessage(e));
        void refresh();
        return false;
      }
    },
    [setData, refresh],
  );
  const setDraft = useCallback((patch: Partial<SettingsDrafts>) => {
    sayNotice(null);
    setDrafts((prev) => ({ ...prev, ...patch }));
    // Also when the answer to a save comes after another page was opened.
    const left = { ...(readKept<SettingsDrafts>(DRAFTS) ?? NO_DRAFTS), ...patch };
    keep(DRAFTS, left.routes || left.tools ? left : null);
  }, []);

  const { routes, tools } = drafts;
  const routesUnsaved = !!settings && !!routes && !samePersonaRoutes(routes, settings.personaRoutes);
  const toolsUnsaved = !!settings && !!tools && isMcpDraftDirty(tools, settings);
  const loaded = !!settings;
  // A draft that says what is saved anyway is none.
  useEffect(() => {
    if (!loaded) return;
    const left = { routes: routesUnsaved ? routes : null, tools: toolsUnsaved ? tools : null };
    keep(DRAFTS, left.routes || left.tools ? left : null);
  }, [loaded, routes, tools, routesUnsaved, toolsUnsaved]);
  const unsaved = useUnsaved('settings/') as SettingsTab[];
  if (routesUnsaved) unsaved.push('routing');
  if (toolsUnsaved) unsaved.push('mcp_plugins');

  const form: SettingsForm | null = settings
    ? { settings, save, setSettings: setData, error, setNotice: sayNotice, setError, drafts, setDraft }
    : null;
  return { query, form, error, unsaved, setError };
}
