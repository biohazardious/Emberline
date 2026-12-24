import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

/** Monaco's name for its own worker, the one that compares two files. */
const EDITOR_WORKER = 'editorWorkerService';

/**
 * The editor's own worker is real: Monaco computes a diff nowhere else, and without an answer it
 * marks no line as changed. The language services (type checks, completions) are left out, so theirs
 * is a worker that never answers.
 */
export function createMonacoWorker(label: string): Worker {
  if (label === EDITOR_WORKER) return new EditorWorker();
  const blob = new Blob(['self.onmessage = function() {};'], { type: 'application/javascript' });
  return new Worker(URL.createObjectURL(blob));
}
