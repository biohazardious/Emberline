import type { ProjectBuildOutput } from '@emberline/protocol';

const KIND_BY_EXTENSION: Record<string, string> = {
  '.apk': 'Android app',
  '.aab': 'Android app',
  '.ipa': 'Installer',
  '.appimage': 'Installer',
  '.deb': 'Installer',
  '.rpm': 'Installer',
  '.snap': 'Installer',
  '.flatpak': 'Installer',
  '.exe': 'Installer',
  '.msi': 'Installer',
  '.dmg': 'Installer',
  '.pkg': 'Installer',
  '.elf': 'Firmware',
  '.hex': 'Firmware',
  '.uf2': 'Firmware',
  '.bin': 'Firmware',
};

/** What a file is, from its extension. */
export function outputKind(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot < 0 ? undefined : KIND_BY_EXTENSION[name.slice(dot).toLowerCase()]) ?? 'Other';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  // Rounding 1023.96 KB to one decimal gives 1024.0, which belongs in the next unit.
  while ((value >= 1024 || Number(value.toFixed(1)) >= 1024) && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** Quota sizes read better without a trailing ".0" ("5 GB", "512 MB"). */
function formatQuota(bytes: number): string {
  return formatBytes(bytes).replace(/\.0 /, ' ');
}

export function usageText(usedBytes: number, quotaBytes: number): string {
  return `${formatBytes(usedBytes)} of ${formatQuota(quotaBytes)}`;
}

/** Share of the quota in use for the bar, 0..1. */
export function usageFraction(usedBytes: number, quotaBytes: number): number {
  if (!(quotaBytes > 0)) return 0;
  return Math.max(0, Math.min(1, usedBytes / quotaBytes));
}

export interface OutputFilter {
  query: string;
  /** The filtered run and the rest of its handoff chain; null for no run filter. */
  runIds: readonly string[] | null;
}

export function filterOutputs(outputs: ProjectBuildOutput[], filter: OutputFilter): ProjectBuildOutput[] {
  const q = filter.query.trim().toLowerCase();
  return outputs.filter((o) => {
    if (filter.runIds && !filter.runIds.includes(o.runId)) return false;
    if (!q) return true;
    return [o.name, outputKind(o.name), o.ticketKey, o.ticketTitle].some((v) => v?.toLowerCase().includes(q));
  });
}

/** The quota field as GB between 0.5 and 1000 (anything unreadable counts as the 5 GB default). */
export function clampQuotaGb(value: string): number {
  const n = Number(value);
  if (value.trim() === '' || !Number.isFinite(n)) return 5;
  return Math.max(0.5, Math.min(1000, n));
}

/** The path to show and copy: on the host when core knows the host mapping, else in the container. */
export function outputPath(output: Pick<ProjectBuildOutput, 'hostPath' | 'containerPath'>): {
  path: string;
  where: 'host' | 'container';
} {
  return output.hostPath
    ? { path: output.hostPath, where: 'host' }
    : { path: output.containerPath, where: 'container' };
}
