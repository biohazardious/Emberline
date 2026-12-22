import { type KeyboardEvent as ReactKeyboardEvent, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ico } from '../SectionState';
import {
  searchSettings,
  SETTINGS_SECTIONS,
  type SettingsSection,
  settingsPath,
  type SettingsTab,
} from './sections';
import './settings-page.css';

const LEVELS = [
  { id: 'basic', label: 'Basic' },
  { id: 'advanced', label: 'Advanced' },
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
      {sections.map(({ id, label, icon }) => (
        <li key={id}>
          <Link href={settingsPath(id)} aria-current={active === id ? 'page' : undefined}>
            {ico(icon)} {label}
            {unsaved.includes(id) && <span className="settings-nav-unsaved">Not saved</span>}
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
          ? 'No setting has these words.'
          : `${hits.length} ${hits.length === 1 ? 'setting' : 'settings'}`}
      </p>
      <ul>
        {hits.map(({ section, label }) => (
          <li key={`${section.id} ${label}`}>
            <Link href={settingsPath(section.id, label)} onClick={onPick}>
              {label}
              {section.label !== label && <span className="muted">{section.label}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The sections, or what the search field finds in them. On a phone the sections are one select. */
export function SettingsNav({ active, unsaved }: { active: SettingsTab; unsaved: readonly SettingsTab[] }) {
  const [, navigate] = useLocation();
  const [query, setQuery] = useState('');
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') setQuery('');
    const first = searchSettings(query)[0];
    if (event.key === 'Enter' && first) {
      navigate(settingsPath(first.section.id, first.label));
      setQuery('');
    }
  };
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <input
        type="search"
        className="input"
        placeholder="Search settings"
        aria-label="Search settings"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {query.trim() ? (
        <SearchHits query={query} onPick={() => setQuery('')} />
      ) : (
        <>
          <select
            className="input settings-nav-select"
            aria-label="Section"
            value={active}
            onChange={(e) => navigate(settingsPath(e.target.value as SettingsTab))}
          >
            {LEVELS.map(({ id, label }) => (
              <optgroup key={id} label={label}>
                {SETTINGS_SECTIONS.filter((s) => s.level === id).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                    {unsaved.includes(s.id) ? ' (not saved)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <div className="settings-nav-list">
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
