import { ChevronRight, CircleHelp } from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { overlayState } from '../../hooks/navigation';
import { ico } from '../SectionState';
import {
  searchSettings,
  SETTINGS_SECTIONS,
  type SettingsSection,
  settingsPath,
  type SettingsTab,
} from './sections';
import './settings-page.css';
import { t } from '../../i18n';

/** So that Back returns from a section to the list of them. */
const OPENED = overlayState('tab');

const LEVELS = [
  { id: 'basic', label: t('Basic') },
  { id: 'advanced', label: t('Advanced') },
] as const;

function SectionLinks({
  sections,
  active,
  unsaved,
}: {
  sections: readonly SettingsSection[];
  active: SettingsTab;
  unsaved: readonly SettingsTab[];
}) {
  return (
    <ul>
      {sections.map(({ id, label, icon, settings }) => (
        <li key={id}>
          <Link href={settingsPath(id)} state={OPENED} aria-current={active === id ? 'page' : undefined}>
            {ico(icon)}
            <span className="settings-nav-label">
              {label}
              {settings[0]?.label !== label && (
                <span className="muted settings-nav-hint">{settings.map((s) => s.label).join(', ')}</span>
              )}
            </span>
            {unsaved.includes(id) && <span className="settings-nav-unsaved">{t('Not saved')}</span>}
            <ChevronRight className="icon settings-nav-go" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SearchHits({ query, onPick }: { query: string; onPick: () => void }) {
  const hits = searchSettings(query);
  return (
    <div className="settings-hits">
      <p className="muted" role="status">
        {hits.length === 0
          ? t('No setting has these words.')
          : hits.length === 1
            ? t('{count} setting', { count: hits.length })
            : t('{count} settings', { count: hits.length })}
      </p>
      <ul>
        {hits.map(({ section, label }) => (
          <li key={`${section.id} ${label}`}>
            <Link href={settingsPath(section.id, label)} state={OPENED} onClick={onPick}>
              {label}
              {section.label !== label && <span className="muted">{section.label}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The sections, or what the search field finds in them. On a phone they are the page, and a section opens over them. */
export function SettingsNav({ active, unsaved }: { active: SettingsTab; unsaved: readonly SettingsTab[] }) {
  const [, navigate] = useLocation();
  const [query, setQuery] = useState('');
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') setQuery('');
    const first = searchSettings(query)[0];
    if (event.key === 'Enter' && first) {
      navigate(settingsPath(first.section.id, first.label), { state: OPENED });
      setQuery('');
    }
  };
  return (
    <nav className="settings-nav" aria-label={t('Settings sections')}>
      <input
        type="search"
        className="input"
        placeholder={t('Search settings')}
        aria-label={t('Search settings')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {query.trim() ? (
        <SearchHits query={query} onPick={() => setQuery('')} />
      ) : (
        <>
          <div className="settings-nav-list">
            {/* A phone has no sidebar, where Help stands otherwise. */}
            <Link href="/help" className="settings-nav-phone-help">
              {ico(CircleHelp)}
              <span className="settings-nav-label">
                {t('Help')}
                <span className="muted settings-nav-hint">{t('What each part is for')}</span>
              </span>
              <ChevronRight className="icon settings-nav-go" aria-hidden />
            </Link>
            {LEVELS.map(({ id, label }) => (
              <section key={id} aria-label={label}>
                <h2>{label}</h2>
                <SectionLinks
                  sections={SETTINGS_SECTIONS.filter((s) => s.level === id)}
                  active={active}
                  unsaved={unsaved}
                />
              </section>
            ))}
          </div>
        </>
      )}
    </nav>
  );
}
