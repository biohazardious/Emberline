import {
  type FactorySettings,
  type PersonaRouteMap,
  setPersonas,
  type UpdateFactorySettingsBody,
} from '@emberline/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { useFactorySettings } from '../../hooks/useFactorySettings';
import type { SettingsTab } from './sections';
import { isMcpDraftDirty, type McpDraft, samePersonaRoutes } from './settingsDraft';
import { t } from '../../i18n';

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
  setNotice: (next: string | null) => void;
  setError: (next: string | null) => void;
  drafts: SettingsDrafts;
  setDraft: (patch: Partial<SettingsDrafts>) => void;
}

/**
 * The settings with one way to change them: a control saves its own field at once. Persona routes and tools
 * are kept as drafts here, so they are still there after a look at another section.
 */
export function useSettingsForm() {
  const query = useFactorySettings(10_000);
  const { data: settings, setData, refresh } = query;
  if (settings) setPersonas(settings.personas);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<SettingsDrafts>({ routes: null, tools: null });

  const lastSave = useRef(0);

  const save = useCallback(
    async (patch: UpdateFactorySettingsBody): Promise<boolean> => {
      setError(null);
      setNotice(null);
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
        setNotice(t('Saved.'));
        return true;
      } catch (e) {
        put(flipped.map(([key, value]) => [key, !value]));
        setError(errorMessage(e));
        void refresh();
        return false;
      }
    },
    [setData, refresh],
  );
  const setDraft = useCallback((patch: Partial<SettingsDrafts>) => {
    setNotice(null);
    setDrafts((prev) => ({ ...prev, ...patch }));
  }, []);

  const unsaved: SettingsTab[] = [];
  if (settings && drafts.routes && !samePersonaRoutes(drafts.routes, settings.personaRoutes)) {
    unsaved.push('routing');
  }
  if (settings && drafts.tools && isMcpDraftDirty(drafts.tools, settings)) unsaved.push('mcp_plugins');
  const anyUnsaved = unsaved.length > 0;
  useEffect(() => {
    if (!anyUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyUnsaved]);

  const form: SettingsForm | null = settings
    ? { settings, save, setSettings: setData, setNotice, setError, drafts, setDraft }
    : null;
  return { query, form, notice, error, unsaved, setNotice, setError };
}
