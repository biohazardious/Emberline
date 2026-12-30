import { Paperclip } from 'lucide-react';
import { t } from '../../i18n';
import type { MaterialCandidate } from '../wizard/materials';

/** The button that chooses files for a task. */
export function AttachFiles({
  disabled,
  onFiles,
}: {
  disabled: boolean;
  onFiles: (files: MaterialCandidate[]) => void;
}) {
  return (
    <label className="btn btn-sm btn-ghost wizard-file">
      <Paperclip className="icon" aria-hidden /> {t('Attach files')}
      <input
        type="file"
        className="wizard-file-input"
        multiple
        disabled={disabled}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])].map((file) => ({ file, name: file.name })));
          e.target.value = '';
        }}
      />
    </label>
  );
}
