import { clampQuotaGb } from '../../../buildOutputs';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import type { AutopilotDraft } from '../settingsMeta';

export function MergingAndCommitSection({
  draft,
  onChangeDraft,
}: {
  draft: AutopilotDraft;
  onChangeDraft: (patch: Partial<AutopilotDraft>) => void;
}) {
  const mergingOnCount =
    Number(draft.mergeWhenChecksPass) +
    Number(draft.autoResolveAdditiveConflicts) +
    Number(draft.serializeOverlappingTickets);

  return (
    <>
      <section className="settings-group" aria-labelledby="automation-merging-heading">
        <header className="settings-group-head">
          <h2 id="automation-merging-heading">Merging</h2>
          <span className="badge mono">{mergingOnCount} of 3 on</span>
        </header>
        <div className="settings-group-rows">
          <SettingRow
            label="Merge when checks pass"
            summary="Finished work that passes every check is merged into main and its task is done, without waiting for you."
            details="Off: finished work waits in Ready to review until you merge it. On: work with conflicts, blocking comments or a failed check still waits for you."
            control={
              <Switch
                checked={draft.mergeWhenChecksPass}
                onChange={(mergeWhenChecksPass) => onChangeDraft({ mergeWhenChecksPass })}
                ariaLabel="Merge when checks pass"
              />
            }
          />

          <SettingRow
            label="Auto-resolve additive conflicts"
            summary="Merges both sides when main and the ticket branch only added lines at the same spot."
            details="Requires the build gate to pass after uniting the additive hunks before landing in main."
            control={
              <Switch
                checked={draft.autoResolveAdditiveConflicts}
                onChange={(autoResolveAdditiveConflicts) => onChangeDraft({ autoResolveAdditiveConflicts })}
                ariaLabel="Auto-resolve additive conflicts"
              />
            }
          />

          <SettingRow
            label="Serialize overlapping tickets"
            summary="Defers a Ready ticket whose target files overlap an active run."
            details="Waits until the active run with overlapping target or changed files merges or is held."
            control={
              <Switch
                checked={draft.serializeOverlappingTickets}
                onChange={(serializeOverlappingTickets) => onChangeDraft({ serializeOverlappingTickets })}
                ariaLabel="Serialize overlapping tickets"
              />
            }
          />
        </div>
      </section>

      <section className="settings-group" aria-labelledby="automation-storage-heading">
        <header className="settings-group-head">
          <h2 id="automation-storage-heading">Storage</h2>
        </header>
        <div className="settings-group-rows">
          <SettingRow
            label="Build outputs archive (GB)"
            htmlFor="setting-build-outputs-quota"
            summary="Per-project archive size limit for build outputs on the workspaces volume."
            details="Clamped between 0.5 and 1000 GB on blur. Beyond this size, the oldest unpinned APKs, installers and firmware images are deleted while pinned outputs stay. A lower value applies on save; nothing is copied while the volume has less than 1 GB free."
            control={
              <input
                id="setting-build-outputs-quota"
                type="number"
                className="input mono settings-number-input"
                min={0.5}
                max={1000}
                step="any"
                value={draft.buildOutputsQuotaGb}
                onChange={(e) => onChangeDraft({ buildOutputsQuotaGb: e.target.value })}
                onBlur={() =>
                  onChangeDraft({ buildOutputsQuotaGb: String(clampQuotaGb(draft.buildOutputsQuotaGb)) })
                }
              />
            }
          />
        </div>
      </section>

      <section className="settings-group" aria-labelledby="automation-commit-heading">
        <header className="settings-group-head">
          <h2 id="automation-commit-heading">Commit identity</h2>
        </header>
        <p className="settings-group-help muted">
          Emberline merges and agent commits use this author unless overridden in Project settings.
        </p>
        <div className="settings-commit-grid">
          <label className="field">
            Name
            <input
              className="input"
              value={draft.commitName}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => onChangeDraft({ commitName: e.target.value })}
            />
          </label>
          <label className="field">
            Email
            <input
              className="input mono"
              type="email"
              value={draft.commitEmail}
              maxLength={254}
              autoComplete="off"
              onChange={(e) => onChangeDraft({ commitEmail: e.target.value })}
            />
          </label>
        </div>
      </section>
    </>
  );
}
