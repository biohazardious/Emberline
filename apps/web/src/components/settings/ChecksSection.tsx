import { NumberRow, SettingsGroup, SwitchRow } from './fields';
import type { SettingsForm } from './useSettingsForm';

export function ChecksSection({ form: { settings, save } }: { form: SettingsForm }) {
  return (
    <>
      <SettingsGroup title="Checks" help="A project can turn each of these on or off for itself.">
        <SwitchRow
          label="Build, lint and test"
          summary="Runs the project's own build, lint and tests after each run and sends a failure back to the agent."
          details={
            <>
              Runs the <code>build</code> or <code>typecheck</code>, <code>lint</code> and <code>test</code>{' '}
              scripts with <code>CI=true</code>. It also asks the agent once to fix an invalid{' '}
              <code>.emberline/worktree.yml</code>. When this is off, such runs wait for you.
            </>
          }
          checked={settings.selfHealingBuildGate}
          onChange={(selfHealingBuildGate) => void save({ selfHealingBuildGate })}
        />
        <SwitchRow
          label="Look for unfinished code"
          summary="Finds placeholders, skipped tests and debug output in the changes and asks the agent once to clean up."
          details={
            <>
              Looks for <code>any</code> and <code>@ts-ignore</code>, <code>TODO</code> and <code>FIXME</code>
              , skipped tests, and leftover <code>console.log</code> or <code>debugger</code>. Text inside
              strings is not looked at.
            </>
          }
          checked={settings.antiSlopGate}
          onChange={(antiSlopGate) => void save({ antiSlopGate })}
        />
        <SwitchRow
          label="Look for secrets"
          summary="Stops a commit or merge that contains keys, private key files or an .env file."
          checked={settings.secretGuardGate}
          onChange={(secretGuardGate) => void save({ secretGuardGate })}
        />
        <SwitchRow
          label="Agent must say it is finished"
          summary="A run that only stops does not count as done."
          details={
            <>
              An agent that ends without calling <code>ticket_complete</code> is asked once. After that the
              task waits for you.
            </>
          }
          checked={settings.requireCompletionSignal}
          onChange={(requireCompletionSignal) => void save({ requireCompletionSignal })}
        />
      </SettingsGroup>

      <SettingsGroup title="Tasks that touch the same files">
        <SwitchRow
          label="Combine lines added at the same place"
          summary="Keeps both sides when main and the task only added lines, and builds the result before it is merged."
          checked={settings.autoResolveAdditiveConflicts}
          onChange={(autoResolveAdditiveConflicts) => void save({ autoResolveAdditiveConflicts })}
        />
        <SwitchRow
          label="One after the other on the same files"
          summary="A ready task waits while a running one changes the files it is about."
          checked={settings.serializeOverlappingTickets}
          onChange={(serializeOverlappingTickets) => void save({ serializeOverlappingTickets })}
        />
      </SettingsGroup>

      <SettingsGroup title="Automatic starts">
        <SwitchRow
          label="Start ready tasks automatically"
          summary="Lets a project start its ready tasks when the switch on its board is on."
          checked={settings.autoPickupReady}
          onChange={(autoPickupReady) => void save({ autoPickupReady })}
        />
        <SwitchRow
          label="Take from the backlog"
          summary="When no task is ready, the most urgent one in the backlog is started."
          checked={settings.autoPickupBacklog}
          onChange={(autoPickupBacklog) => void save({ autoPickupBacklog })}
        />
        <NumberRow
          label="Tasks per project at the same time"
          summary="Tasks that wait for another one never start early."
          value={settings.maxParallelTicketsPerProject}
          min={1}
          max={4}
          onSave={(maxParallelTicketsPerProject) => save({ maxParallelTicketsPerProject })}
        />
        <NumberRow
          label="Automatic starts per project and day"
          summary="0 means no limit, and tasks you start yourself do not count."
          value={settings.maxAutoRunsPerProjectPerDay}
          min={0}
          max={1000}
          onSave={(maxAutoRunsPerProjectPerDay) => save({ maxAutoRunsPerProjectPerDay })}
        />
        <NumberRow
          label="Tasks that agents add"
          summary="How many times a task added by an agent may lead to further ones."
          value={settings.maxTicketDepth}
          min={1}
          max={10}
          onSave={(maxTicketDepth) => save({ maxTicketDepth })}
        />
      </SettingsGroup>

      <SettingsGroup title="Storage">
        <NumberRow
          label="Space for build outputs"
          summary="Gigabytes per project; the oldest builds you have not pinned are deleted beyond it."
          value={settings.buildOutputsQuotaGb}
          min={0.5}
          max={1000}
          whole={false}
          onSave={(buildOutputsQuotaGb) => save({ buildOutputsQuotaGb })}
        />
      </SettingsGroup>
    </>
  );
}
