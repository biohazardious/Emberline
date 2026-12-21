import type { FactoryRequestResponse, Project, Run } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { toastError, toastInfo } from '../toast';
import { FactoryRequestForm } from './projectStatus/FactoryRequestForm';
import { type AttachedFilePreview, parseAttachmentFiles } from './projectStatus/projectStatusHelpers';
import './projectStatus/project-status.css';
import { StartRunForm } from './StartRunForm';
import { Disclosure } from './ui/Disclosure';
import { Modal } from './ui/Modal';

/**
 * A task in any project: described here, split into tickets by the product owner. One agent can
 * also be started directly, on its own or with a prompt.
 */
export function NewTaskDialog({
  projects,
  initialProjectId,
  onClose,
  onCreated,
  onRunStarted,
}: {
  projects: readonly Project[];
  initialProjectId: string | null | undefined;
  onClose: () => void;
  onCreated: (projectId: string, ticketId: string) => void;
  onRunStarted: (run: Run) => void;
}) {
  const [projectId, setProjectId] = useState(initialProjectId ?? projects[0]?.id);
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<AttachedFilePreview[]>([]);
  const [start, setStart] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!project) return null;

  const submit = async () => {
    const names = attachments.map((a) => a.name).join(', ');
    const text =
      prompt.trim() ||
      (names &&
        `Inspect the attached file(s) (${names}) and implement the corresponding design/changes in the project.`);
    if (!text || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<FactoryRequestResponse>(`/api/projects/${project.id}/factory-request`, 'POST', {
        prompt: text,
        leadPersona: 'product_owner',
        permissionMode: 'auto',
        autoDispatch: start,
        attachments: attachments.length
          ? attachments.map(({ name, mimeType, dataBase64, sizeBytes }) => ({
              name,
              mimeType,
              dataBase64,
              sizeBytes,
            }))
          : undefined,
      });
      toastInfo(`Created ${res.ticket.key} in ${project.name}.`);
      onCreated(project.id, res.ticket.id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal id="new-task-dialog" title="New task" onClose={onClose}>
      {projects.length > 1 && (
        <label className="modal-field">
          Project
          <select className="input" value={project.id} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <FactoryRequestForm
        prompt={prompt}
        onPromptChange={setPrompt}
        attachments={attachments}
        onAddFiles={async (files) => {
          const added = await parseAttachmentFiles(files, attachments.length, toastError);
          if (added.length > 0) setAttachments((prev) => [...prev, ...added].slice(0, 10));
        }}
        onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
        autoDispatch={start}
        onAutoDispatchChange={setStart}
        submitting={busy}
        onSubmitNow={submit}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <Disclosure label="Start one agent without a task">
        <StartRunForm key={project.id} project={project} onStarted={onRunStarted} onCancel={onClose} />
      </Disclosure>
    </Modal>
  );
}
