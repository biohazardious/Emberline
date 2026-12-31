import type { SkillPluginCategory, SkillPluginEntry } from '@emberline/protocol';
import { useState } from 'react';
import { useKeptForm } from '../../keptDrafts';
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
  const form = useKeptForm('settings/mcp_plugins/new-skill', {
    skillName: '',
    skillDesc: '',
    skillCategory: 'custom' as SkillPluginCategory,
    skillInstructions: '',
  });
  const { skillName, skillDesc, skillCategory, skillInstructions } = form.values;
  const [showAddSkill, setShowAddSkill] = useState(form.dirty);
  const closeAdd = () => {
    form.forget();
    setShowAddSkill(false);
  };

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
      projects: [],
    };

    onChangeSkillPlugins([...skills.filter((s) => s.id !== slug), entry]);
    closeAdd();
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
              'Rules that every agent is told when it starts a task, for the personas and projects you choose.',
            )}
          </HelpHint>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={showAddSkill}
          onClick={() => (showAddSkill ? closeAdd() : setShowAddSkill(true))}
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
                onChange={(e) => form.set({ skillName: e.target.value })}
              />
            </label>
            <label className="field">
              <span>{t('Category')}</span>
              <Select
                className="input"
                value={skillCategory}
                onChange={(chosen) => form.set({ skillCategory: chosen as SkillPluginCategory })}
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
                onChange={(e) => form.set({ skillDesc: e.target.value })}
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
              onChange={(e) => form.set({ skillInstructions: e.target.value })}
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
