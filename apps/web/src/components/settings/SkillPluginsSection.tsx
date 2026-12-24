import type { SkillPluginCategory, SkillPluginEntry } from '@emberline/protocol';
import { useState } from 'react';
import { HelpHint } from '../ui/HelpHint';
import { SkillPluginRow } from './automation/SkillPluginRow';
import './settings-sections.css';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

export function SkillPluginsSection({
  skills,
  onChangeSkillPlugins,
}: {
  skills: SkillPluginEntry[];
  onChangeSkillPlugins: (next: SkillPluginEntry[]) => void;
}) {
  const [showAddSkill, setShowAddSkill] = useState(false);
  const [skillName, setSkillName] = useState('');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillCategory, setSkillCategory] = useState<SkillPluginCategory>('custom');
  const [skillInstructions, setSkillInstructions] = useState('');

  const toggleSkillEnabled = (id: string) => {
    onChangeSkillPlugins(skills.map((sk) => (sk.id === id ? { ...sk, enabled: !sk.enabled } : sk)));
  };

  const updateSkill = (id: string, patch: Partial<SkillPluginEntry>) => {
    onChangeSkillPlugins(skills.map((sk) => (sk.id === id ? { ...sk, ...patch } : sk)));
  };

  const removeCustomSkill = (id: string) => {
    onChangeSkillPlugins(skills.filter((sk) => sk.id !== id));
  };

  const handleCreateCustomSkill = () => {
    const cleanName = skillName.trim();
    const cleanInst = skillInstructions.trim();
    if (!cleanName || !cleanInst) return;
    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || `skill-${Date.now()}`;

    const entry: SkillPluginEntry = {
      id: slug,
      name: cleanName,
      description: skillDesc.trim() || t('Custom skill plugin.'),
      icon: '🧩',
      category: skillCategory,
      instructions: cleanInst,
      enabled: true,
      builtIn: false,
      personas: [],
    };

    onChangeSkillPlugins([...skills.filter((s) => s.id !== slug), entry]);
    setSkillName('');
    setSkillDesc('');
    setSkillInstructions('');
    setShowAddSkill(false);
  };

  const activeSkillCount = skills.filter((s) => s.enabled).length;

  return (
    <section className="settings-group" aria-labelledby="skills-heading">
      <header className="settings-group-head settings-group-head-split">
        <div className="settings-group-title-row">
          <h2 id="skills-heading">{t('Skills')}</h2>
          <span className="badge">
            {t('{activeSkillCount} of {count} on', { activeSkillCount, count: skills.length })}
          </span>
          <HelpHint topic={t('skills')}>
            {t(
              'Enabled domain skills and coding rules are injected into matching specialist personas on launch.',
            )}
          </HelpHint>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={showAddSkill}
          onClick={() => setShowAddSkill((v) => !v)}
        >
          {showAddSkill ? t('Cancel') : t('Add skill')}
        </button>
      </header>

      {showAddSkill && (
        <div className="settings-add-box">
          <div className="settings-field-grid">
            <label className="field">
              <span>{t('Skill name')}</span>
              <input
                type="text"
                className="input"
                placeholder={t('Hexagonal domain architecture')}
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('Category')}</span>
              <Select
                className="input"
                value={skillCategory}
                onChange={(chosen) => setSkillCategory(chosen as SkillPluginCategory)}
              >
                <option value="custom">{t('Custom')}</option>
                <option value="ui_ux">{t('UI and design')}</option>
                <option value="architecture">{t('Architecture and types')}</option>
                <option value="security">{t('Security')}</option>
                <option value="qa">{t('QA and testing')}</option>
                <option value="workflow">{t('Workflow')}</option>
              </Select>
            </label>
            <label className="field">
              <span>{t('Description')}</span>
              <input
                type="text"
                className="input"
                placeholder={t('One-line summary')}
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
              />
            </label>
          </div>

          <label className="field">
            <span>{t('Rule text')}</span>
            <textarea
              className="input mono"
              rows={3}
              placeholder={t('Write engineering or design rules for agents to follow…')}
              value={skillInstructions}
              onChange={(e) => setSkillInstructions(e.target.value)}
            />
          </label>

          <div className="settings-form-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleCreateCustomSkill}
              disabled={!skillName.trim() || !skillInstructions.trim()}
            >
              {t('Add skill')}
            </button>
          </div>
        </div>
      )}

      {skills.length === 0 ? (
        <p className="muted small">{t('No skill plugins configured yet.')}</p>
      ) : (
        <div className="settings-group-rows">
          {skills.map((sk) => (
            <SkillPluginRow
              key={sk.id}
              skill={sk}
              onToggleEnabled={toggleSkillEnabled}
              onUpdate={updateSkill}
              onRemove={removeCustomSkill}
            />
          ))}
        </div>
      )}
    </section>
  );
}
