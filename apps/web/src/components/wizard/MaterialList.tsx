import { File as FileIcon, FileText, Image as ImageIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { materialDetail, ThumbnailUrls, type WizardMaterial } from './materials';
import { t } from '../../i18n';

/** Object URLs for the thumbnails, revoked when a file leaves the list and on unmount. */
export function useThumbnailUrls(materials: readonly WizardMaterial[]): ReadonlyMap<string, string> {
  const registry = useMemo(
    () => new ThumbnailUrls({ create: (b) => URL.createObjectURL(b), revoke: (u) => URL.revokeObjectURL(u) }),
    [],
  );
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => setUrls(registry.sync(materials)), [registry, materials]);
  useEffect(() => () => registry.revokeAll(), [registry]);
  return urls;
}

export function MaterialList({
  materials,
  paths,
  notes,
  onOpen,
  onRemove,
}: {
  materials: readonly WizardMaterial[];
  /** Where each file is committed (Summary, from the preview). */
  paths?: readonly (string | undefined)[];
  /** More about each file. */
  notes?: readonly (string | undefined)[];
  /** Shows a file, where it can be shown. */
  onOpen?: (material: WizardMaterial) => (() => void) | undefined;
  onRemove?: (id: string) => void;
}) {
  const thumbnails = useThumbnailUrls(materials);
  if (materials.length === 0) return null;
  return (
    <ul className="wizard-materials">
      {materials.map((m, i) => {
        const url = thumbnails.get(m.id);
        const open = onOpen?.(m);
        const Icon = m.kind === 'pdf' ? FileText : m.kind === 'image' ? ImageIcon : FileIcon;
        return (
          <li key={m.id} className="wizard-material">
            {url ? (
              <img className="wizard-material-thumb" src={url} alt="" />
            ) : (
              <span className="wizard-material-icon" aria-hidden>
                <Icon className="icon" />
              </span>
            )}
            <span className="wizard-material-text">
              {open ? (
                <button type="button" className="wizard-material-name wizard-material-open" onClick={open}>
                  {m.name}
                </button>
              ) : (
                <span className="wizard-material-name">{m.name}</span>
              )}
              <span className="muted small">
                {materialDetail(m)}
                {notes?.[i] && `, ${notes[i]}`}
                {paths?.[i] && (
                  <>
                    {', '}
                    <span className="mono">{paths[i]}</span>
                  </>
                )}
              </span>
            </span>
            {onRemove && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={t('Remove {name}', { name: m.name })}
                onClick={() => onRemove(m.id)}
              >
                {t('Remove')}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
