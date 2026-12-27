/**
 * Build only (vite.config.ts): everything the first page loads, in three chunks: `vendor` (React's
 * renderer and zod), `protocol` and `app`. Left to itself, Rollup gives every part that a lazy page
 * shares with the first one a file of its own: about a hundred requests before anything shows.
 *
 * A module that the entry does not reach through static imports is left to Rollup: it stays with the
 * lazy pages that use it (an icon of the Settings page, the Board's useMutation).
 */
import type { Rollup } from 'vite';

/** npm packages in `vendor`: they change less often than the app. */
export const FIRST_PAGE_LIBRARIES = new Set(['react', 'react-dom', 'scheduler', 'zod']);

const packageOf = (id: string) =>
  /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(id.slice(id.lastIndexOf('/node_modules/')))?.[1];

/** The modules an entry loads before any lazy import: its static imports, all the way down. */
function eagerModules(meta: Rollup.ManualChunkMeta): Set<string> {
  const eager = new Set<string>();
  const queue = [...meta.getModuleIds()].filter((id) => meta.getModuleInfo(id)?.isEntry);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (eager.has(id)) continue;
    eager.add(id);
    queue.push(...(meta.getModuleInfo(id)?.importedIds ?? []));
  }
  return eager;
}

/** A `manualChunks` for Rollup. */
export function eagerSharedChunks(): (id: string, meta: Rollup.ManualChunkMeta) => string | undefined {
  // Read once per build: the module graph is complete when chunks are assigned.
  let eager: { for: Rollup.ManualChunkMeta['getModuleInfo']; ids: Set<string> } | null = null;
  return (id, meta) => {
    const pkg = packageOf(id);
    const group = id.includes('/packages/protocol/')
      ? 'protocol'
      : pkg && FIRST_PAGE_LIBRARIES.has(pkg)
        ? 'vendor'
        : 'app';
    if (eager?.for !== meta.getModuleInfo) eager = { for: meta.getModuleInfo, ids: eagerModules(meta) };
    return eager.ids.has(id) ? group : undefined;
  };
}
