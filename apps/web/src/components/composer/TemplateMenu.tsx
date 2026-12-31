import type { TaskTemplate } from '@emberline/protocol';
import { t } from '../../i18n';
import { personaMeta } from '../PersonaBadge';
import { MoreMenu } from '../ui/MoreMenu';

/** The texts a new task can begin with, and the way to the person's own. */
export function TemplateMenu({
  templates,
  disabled,
  onUse,
  onManage,
}: {
  templates: readonly TaskTemplate[];
  /** While the task is sent its text stays as it is. */
  disabled: boolean;
  onUse: (template: TaskTemplate) => void;
  onManage: () => void;
}) {
  return (
    <MoreMenu
      label={t('Templates')}
      ariaLabel={t('Task templates')}
      align="left"
      items={[
        ...templates.map((template) => ({
          id: template.id,
          label: template.label,
          disabled,
          description: template.own
            ? t('Yours, {persona}', { persona: personaMeta(template.persona).label })
            : personaMeta(template.persona).label,
          onSelect: () => onUse(template),
        })),
        {
          id: 'own-templates',
          label: t('My templates…'),
          description: t('Save this task as a template, rename or delete one'),
          onSelect: onManage,
        },
      ]}
    />
  );
}
