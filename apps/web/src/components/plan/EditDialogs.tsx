import type { RoadmapItem, RoadmapMilestone } from '@emberline/protocol';
import { type ReactNode, useState } from 'react';
import type { Plan } from '../../hooks/usePlan';
import { t } from '../../i18n';
import { milestoneTitle } from '../../planFilter';
import { personaList } from '../PersonaBadge';
import { Modal } from '../ui/Modal';
import { PickList } from '../ui/PickList';
import { Select } from '../ui/Select';

function EditForm({
  title,
  ready,
  save,
  error,
  changed,
  onClose,
  children,
}: {
  title: string;
  ready: boolean;
  /** Whether it worked. */
  save: () => Promise<boolean>;
  error: string | undefined;
  changed: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = () => {
    if (saving) return;
    if (!changed || window.confirm(t('Close without saving? Your changes are lost.'))) onClose();
  };
  const submit = async () => {
    if (!ready || saving) return;
    if (!changed) return onClose();
    setSaving(true);
    setFailed(false);
    if (await save()) return onClose();
    setSaving(false);
    setFailed(true);
  };
  return (
    <Modal id="plan-edit" title={title} onClose={close}>
      <form
        className="plan-edit-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {children}
        {failed && (
          <p className="form-error" role="alert">
            {error ?? t('The plan is being changed right now. Try again in a moment.')}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={saving} onClick={close}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready || saving}>
            {saving ? t('Saving…') : t('Save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function EditMilestone({
  plan,
  milestone,
  onClose,
}: {
  plan: Plan;
  milestone: RoadmapMilestone;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(milestone.title);
  return (
    <EditForm
      title={t('Rename milestone')}
      ready={title.trim() !== ''}
      changed={title.trim() !== milestone.title}
      error={plan.error}
      save={() => plan.renameMilestone(milestone.id, title.trim())}
      onClose={onClose}
    >
      <label className="field">
        <span>{t('Name')}</span>
        <input
          className="input"
          autoFocus
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
    </EditForm>
  );
}

/** What a planned task says and where it stands. Once it is on the board, its task has the text. */
export function EditPlanItem({
  plan,
  item,
  onClose,
}: {
  plan: Plan;
  item: RoadmapItem;
  onClose: () => void;
}) {
  const milestones = plan.plan?.milestones ?? [];
  // As the row was given: an agent can write the plan anew while this is open.
  const [from] = useState(() => milestones.find((m) => m.items.some((i) => i.id === item.id))?.id ?? '');
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description);
  const [persona, setPersona] = useState(item.persona);
  const [milestoneId, setMilestoneId] = useState(from);
  const needs = item.dependsOn ?? [];
  const [dependsOn, setDependsOn] = useState<readonly string[]>(needs);
  const others = milestones.flatMap((m) => m.items).filter((i) => i.id !== item.id && i.status !== 'done');
  const onBoard = item.ticketId !== null;
  const body = {
    ...(title.trim() === item.title ? {} : { title: title.trim() }),
    ...(description.trim() === item.description.trim() ? {} : { description: description.trim() }),
    ...(persona === item.persona ? {} : { persona }),
    ...(milestoneId === from ? {} : { milestoneId }),
    ...(dependsOn.join() === needs.join() ? {} : { dependsOn: [...dependsOn] }),
  };
  return (
    <EditForm
      title={onBoard ? t('Move to another milestone') : t('Edit planned task')}
      ready={title.trim() !== ''}
      changed={Object.keys(body).length > 0}
      error={plan.error}
      save={() => plan.editItem(item.id, body)}
      onClose={onClose}
    >
      {onBoard ? (
        <p className="muted">
          {t('“{title}” is on the board already. Its text is changed there.', { title: item.title })}
        </p>
      ) : (
        <>
          <label className="field">
            <span>{t('Title')}</span>
            <input
              className="input"
              autoFocus
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('What the agent is told')}</span>
            <textarea
              className="input"
              rows={8}
              maxLength={10_000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('Who does it')}</span>
            <Select
              className="input"
              aria-label={t('Who does it')}
              value={persona}
              onChange={(next) => setPersona(next)}
            >
              {personaList().map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </label>
          {(others.length > 0 || needs.length > 0) && (
            <PickList
              id="plan-after"
              label={t('Starts after')}
              prompt={t('Choose a task…')}
              choices={others.map((i) => ({ id: i.id, label: i.title }))}
              chosen={dependsOn.filter((id) => others.some((i) => i.id === id))}
              onChange={setDependsOn}
            />
          )}
        </>
      )}
      <label className="field">
        <span>{t('Milestone')}</span>
        <Select
          className="input"
          aria-label={t('Milestone')}
          value={milestoneId}
          onChange={(next) => setMilestoneId(next)}
        >
          {milestones.map((m) => (
            <option key={m.id} value={m.id}>
              {milestoneTitle(m)}
            </option>
          ))}
        </Select>
      </label>
    </EditForm>
  );
}
