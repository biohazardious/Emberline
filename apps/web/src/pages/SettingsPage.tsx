import type { Project } from '@emberline/protocol';
import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useSearchParams } from 'wouter';
import { SectionState } from '../components/SectionState';
import { AgentsSection } from '../components/settings/AgentsSection';
import { AssistantSection } from '../components/settings/AssistantSection';
import { BackupsSection } from '../components/settings/BackupsSection';
import { ServersSection } from '../components/settings/ServersSection';
import { UploadsSection } from '../components/settings/UploadsSection';
import { ChecksSection } from '../components/settings/ChecksSection';
import { FinishedWorkSection } from '../components/settings/FinishedWorkSection';
import { GeneralSection } from '../components/settings/GeneralSection';
import { GitSection } from '../components/settings/GitSection';
import { LocalModelsSection } from '../components/settings/local/LocalModelsSection';
import { NotificationsSection } from '../components/settings/NotificationsSection';
import { McpPluginsSection } from '../components/settings/McpPluginsSection';
import { QuotaSection } from '../components/settings/QuotaSection';
import { RoutingSection } from '../components/settings/RoutingSection';
import { CertificatesSection } from '../components/settings/CertificatesSection';
import { SdksSection } from '../components/settings/SdksSection';
import { sectionOf, SETTINGS_SECTIONS, type SettingsTab } from '../components/settings/sections';
import { SettingsNav } from '../components/settings/SettingsNav';
import { type SettingsForm, useSettingsForm } from '../components/settings/useSettingsForm';
import { PageHeader } from '../components/ui/PageHeader';
import { useMediaQuery } from '../hooks/mediaQuery';
import { useOverlayParam } from '../hooks/navigation';
import { useScrollTurns } from '../hooks/scrollTurns';
import { DockerPage } from './DockerPage';
import { t } from '../i18n';

/** Where the sections and an open one do not fit beside each other; settings-page.css uses the same width. */
const SETTINGS_NARROW = '(max-width: 860px)';

/** Brings the setting that the address names into view, once its section has loaded. */
function useShownSetting(setting: string | null, section: SettingsTab) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || !setting) return;
    const show = () => {
      const target = [...root.querySelectorAll<HTMLElement>('h2, h3, .ui-setting-label')].find(
        (el) => el.textContent?.trim() === setting,
      );
      if (!target) return false;
      target.scrollIntoView?.({ block: 'center' });
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      return true;
    };
    if (show()) return;
    const observer = new MutationObserver(() => {
      if (show()) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    const timer = setTimeout(() => observer.disconnect(), 5_000);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [setting, section]);
  return ref;
}

/** The sections that change the factory settings; the others load what they show themselves. */
const FORM_SECTIONS: Partial<Record<SettingsTab, (form: SettingsForm) => ReactNode>> = {
  providers: (form) => <AgentsSection form={form} />,
  quota: (form) => <QuotaSection form={form} />,
  autopilot: (form) => <FinishedWorkSection form={form} />,
  checks: (form) => <ChecksSection form={form} />,
  routing: (form) => <RoutingSection form={form} />,
  mcp_plugins: (form) => <McpPluginsSection form={form} />,
};

export function SettingsPage({
  theme,
  onChangeTheme,
  projects,
}: {
  theme: 'dark' | 'light';
  onChangeTheme: (theme: 'dark' | 'light') => void;
  projects?: Project[];
}) {
  // The section lives in the address, so coming back from a sign-in or install terminal returns to it.
  const [params] = useSearchParams();
  const [tab, , closeSection] = useOverlayParam('tab');
  const active = sectionOf(tab, params.get('view'));
  const label = SETTINGS_SECTIONS.find((s) => s.id === active)?.label;
  const { query, form, notice, error, unsaved, setNotice, setError } = useSettingsForm();
  const contentRef = useShownSetting(params.get('setting'), active);

  useEffect(() => {
    setNotice(null);
    setError(null);
  }, [active, setNotice, setError]);

  // On a phone the list of sections and an open section take turns.
  const sectionPage = useMediaQuery(SETTINGS_NARROW) && tab !== null;
  const pageRef = useScrollTurns(sectionPage);
  // Beside the list another section starts at its top; the setting an address names comes into view after.
  const shown = useRef(active);
  useLayoutEffect(() => {
    if (shown.current === active) return;
    shown.current = active;
    const scroller = pageRef.current?.closest('.content');
    if (scroller && !sectionPage && tab !== null) scroller.scrollTop = 0;
  }, [active, sectionPage, tab, pageRef]);

  const formSection = FORM_SECTIONS[active];
  return (
    <div ref={pageRef} className="settings-page" data-open={tab !== null}>
      <div className="settings-head">
        {sectionPage && (
          <button
            type="button"
            className="btn btn-sm btn-ghost turn-back"
            aria-label={t('Back to Settings')}
            onClick={() => closeSection(['view', 'setting'])}
          >
            <ArrowLeft className="icon" aria-hidden />
            {t('Settings')}
          </button>
        )}
        <PageHeader title={sectionPage ? label : t('Settings')} />
      </div>
      <div className="settings-layout">
        <SettingsNav active={active} unsaved={unsaved} />
        <div ref={contentRef} className="settings-content" role="region" aria-label={label}>
          {error && (
            <div className="banner banner-error" role="alert">
              {error}
            </div>
          )}
          <p className="settings-saved" role="status">
            {notice}
          </p>
          {active === 'general' && <GeneralSection theme={theme} onChangeTheme={onChangeTheme} />}
          {active === 'local-models' && <LocalModelsSection />}
          {active === 'assistant' && <AssistantSection />}
          {active === 'git' && <GitSection />}
          {active === 'servers' && <ServersSection />}
          {active === 'notifications' && <NotificationsSection />}
          {active === 'backups' && <BackupsSection />}
          {active === 'uploads' && <UploadsSection />}
          {active === 'sdks' && <SdksSection />}
          {active === 'certificates' && <CertificatesSection />}
          {active === 'docker' && <DockerPage projects={projects} />}
          {formSection && form && formSection(form)}
          {formSection && !form && (
            <SectionState
              loading={query.loading}
              error={query.error}
              onRetry={query.refresh}
              loadingText={t('Loading the settings…')}
              emptyText={t('There are no settings yet.')}
              errorPrefix={t('Could not load the settings')}
            />
          )}
        </div>
      </div>
    </div>
  );
}
