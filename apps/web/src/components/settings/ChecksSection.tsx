import { NumberRow, SettingsGroup, SwitchRow, TypedForm, useTypedFields } from './fields';
import type { SettingsForm } from './useSettingsForm';
import { t, tx } from '../../i18n';

export function ChecksSection({ form: { settings, save, error } }: { form: SettingsForm }) {
  const fields = useTypedFields(
    'settings/checks/limits',
    {
      maxParallelTicketsPerProject: String(settings.maxParallelTicketsPerProject),
      maxAutoRunsPerProjectPerDay: String(settings.maxAutoRunsPerProjectPerDay),
      maxTicketDepth: String(settings.maxTicketDepth),
      buildOutputsQuotaGb: String(settings.buildOutputsQuotaGb),
    },
    (changed) =>
      save(Object.fromEntries(Object.entries(changed).map(([name, typed]) => [name, Number(typed)]))),
  );
  return (
    <TypedForm fields={fields} error={error}>
      <SettingsGroup title={t('Checks')} help={t('A project can turn each of these on or off for itself.')}>
        <SwitchRow
          label={t('Build, lint and test')}
          summary={t(
            "Runs the project's own build, lint and tests after each run and sends a failure back to the agent.",
          )}
          details={
            <>
              {tx(
                'Runs the <code>build</code> or <code>typecheck</code>, <code>lint</code> and <code>test</code> scripts with <code>CI=true</code>. It also asks the agent once to fix an invalid <code>.emberline/worktree.yml</code>. When this is off, such runs wait for you.',
                { code: <code /> },
              )}
            </>
          }
          checked={settings.selfHealingBuildGate}
          onChange={(selfHealingBuildGate) => void save({ selfHealingBuildGate })}
        />
        <SwitchRow
          label={t('Wait when nothing was checked')}
          summary={t(
            'A task that changed code waits for you when the project has no build, lint or test for it.',
          )}
          details={
            <>
              {tx(
                'Changes to texts, styles, data and pictures merge as before. To have code checked, name the commands under <code>checks</code> in <code>.emberline/worktree.yml</code>.',
                { code: <code /> },
              )}
            </>
          }
          checked={settings.holdUncheckedWork}
          onChange={(holdUncheckedWork) => void save({ holdUncheckedWork })}
        />
        <SwitchRow
          label={t('Look for unfinished code')}
          summary={t(
            'Finds placeholders, skipped tests and debug output in the changes and asks the agent once to clean up.',
          )}
          details={
            <>
              {tx(
                'Looks for <code>any</code> and <code>@ts-ignore</code>, <code>TODO</code> and <code>FIXME</code>, skipped tests, and leftover <code>console.log</code> or <code>debugger</code>. Text inside strings is not looked at.',
                { code: <code /> },
              )}
            </>
          }
          checked={settings.antiSlopGate}
          onChange={(antiSlopGate) => void save({ antiSlopGate })}
        />
        <SwitchRow
          label={t('Look for secrets')}
          summary={t('Stops a commit or merge that contains keys, private key files or an .env file.')}
          checked={settings.secretGuardGate}
          onChange={(secretGuardGate) => void save({ secretGuardGate })}
        />
        <SwitchRow
          label={t('Agent must say it is finished')}
          summary={t('A run that only stops does not count as done.')}
          details={
            <>
              {tx(
                'An agent that ends without calling <code>ticket_complete</code> is asked once. After that the task waits for you.',
                { code: <code /> },
              )}
            </>
          }
          checked={settings.requireCompletionSignal}
          onChange={(requireCompletionSignal) => void save({ requireCompletionSignal })}
        />
      </SettingsGroup>

      <SettingsGroup title={t('Tasks that touch the same files')}>
        <SwitchRow
          label={t('Combine lines added at the same place')}
          summary={t(
            'Keeps both sides when main and the task only added lines, and builds the result before it is merged.',
          )}
          checked={settings.autoResolveAdditiveConflicts}
          onChange={(autoResolveAdditiveConflicts) => void save({ autoResolveAdditiveConflicts })}
        />
        <SwitchRow
          label={t('One after the other on the same files')}
          summary={t('A ready task waits while a running one changes the files it is about.')}
          checked={settings.serializeOverlappingTickets}
          onChange={(serializeOverlappingTickets) => void save({ serializeOverlappingTickets })}
        />
      </SettingsGroup>

      <SettingsGroup title={t('Automatic starts')}>
        <SwitchRow
          label={t('Pause all automatic starts')}
          summary={t('Stops the switch on every board at once; schedules and tasks with a start time go on.')}
          checked={!settings.autoPickupReady}
          onChange={(paused) => void save({ autoPickupReady: !paused })}
        />
        <SwitchRow
          label={t('Take from the backlog')}
          summary={t('When no task is ready, the most urgent one in the backlog is started.')}
          checked={settings.autoPickupBacklog}
          onChange={(autoPickupBacklog) => void save({ autoPickupBacklog })}
        />
        <NumberRow
          label={t('Tasks per project at the same time')}
          summary={t('Tasks that wait for another one never start early.')}
          field={fields.field('maxParallelTicketsPerProject')}
          min={1}
          max={4}
        />
        <NumberRow
          label={t('Automatic starts per project and day')}
          summary={t(
            '0 means no limit, every start of the last 24 hours counts, and you can always start tasks yourself.',
          )}
          field={fields.field('maxAutoRunsPerProjectPerDay')}
          min={0}
          max={1000}
        />
        <NumberRow
          label={t('Tasks that agents add')}
          summary={t('How many times a task added by an agent may lead to further ones.')}
          field={fields.field('maxTicketDepth')}
          min={1}
          max={10}
        />
      </SettingsGroup>

      <SettingsGroup title={t('Storage')}>
        <NumberRow
          label={t('Space for build outputs')}
          summary={t('Gigabytes per project; the oldest builds you have not pinned are deleted beyond it.')}
          field={fields.field('buildOutputsQuotaGb')}
          min={0.5}
          max={1000}
          whole={false}
        />
      </SettingsGroup>
    </TypedForm>
  );
}
