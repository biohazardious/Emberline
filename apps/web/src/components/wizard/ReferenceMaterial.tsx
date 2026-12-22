import { Upload } from 'lucide-react';
import { type ChangeEvent, type Dispatch, type DragEvent, useState } from 'react';
import { Disclosure } from '../ui/Disclosure';
import { MaterialList } from './MaterialList';
import {
  addMaterials,
  capLine,
  droppedFiles,
  filesToAddAgain,
  leavesDropZone,
  type MaterialCandidate,
  notKeptText,
  parseReferenceUrls,
} from './materials';
import type { WizardAction, WizardState } from './wizardLogic';
import { t } from '../../i18n';

export function ReferenceMaterial({
  state,
  dispatch,
}: {
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
}) {
  const [problems, setProblems] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [linksTouched, setLinksTouched] = useState(false);
  const links = parseReferenceUrls(state.referenceUrlsText);
  const linkProblems = [
    ...(state.linksError ? [state.linksError] : []),
    ...(linksTouched ? links.problems : []),
  ];
  const showLinkErrors = linkProblems.length > 0;
  const toAddAgain = filesToAddAgain(state.materialsNotKept, state.materials);
  const errors = [...(state.materialsError ? [state.materialsError] : []), ...problems];

  const add = (candidates: MaterialCandidate[]) => {
    const result = addMaterials(state.materials, candidates);
    setProblems(result.problems);
    if (result.added.length > 0) dispatch({ type: 'materialsAdded', materials: result.added });
  };
  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    add(files.map((file) => ({ file, name: file.name })));
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    add(droppedFiles(e.dataTransfer));
  };

  return (
    <>
      <div
        id="wizard-materials"
        className="field"
        tabIndex={-1}
        role="group"
        aria-labelledby="wizard-materials-label"
        aria-describedby={`wizard-materials-hint wizard-materials-cap${errors.length > 0 ? ' wizard-materials-errors' : ''}`}
      >
        <span id="wizard-materials-label" className="wizard-materials-label">
          {t('Files')}
        </span>
        <div
          className={`wizard-drop${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (leavesDropZone(e.currentTarget, e.relatedTarget)) setDragging(false);
          }}
          onDrop={onDrop}
        >
          <span className="muted small">{t('Drop files here or')}</span>
          <label className="btn btn-sm wizard-file">
            <Upload className="icon" aria-hidden />
            {t('Add files')}
            <input type="file" className="wizard-file-input" multiple onChange={onPick} />
          </label>
        </div>
        <p id="wizard-materials-hint" className="muted small">
          {t('Images, PDFs and design exports up to 10 MB each (committed to docs/reference/).')}
        </p>
        <p id="wizard-materials-cap" className="muted small wizard-char-count" aria-live="polite">
          {capLine(state.materials)}
        </p>
        {toAddAgain.length > 0 && (
          <div className="notice-box">
            <p>{notKeptText(toAddAgain)}</p>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => dispatch({ type: 'materialsNotKeptDismissed' })}
            >
              {t('Dismiss')}
            </button>
          </div>
        )}
        <MaterialList
          materials={state.materials}
          onRemove={(id) => {
            setProblems([]);
            dispatch({ type: 'materialRemoved', id });
          }}
        />
        {errors.length > 0 && (
          <ul id="wizard-materials-errors" className="form-error wizard-material-errors" role="alert">
            {errors.map((p, i) => (
              <li key={`${i}-${p}`}>{p}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="field">
        <label htmlFor="wizard-links">{t('Links (optional)')}</label>
        <textarea
          id="wizard-links"
          className="input wizard-textarea"
          rows={3}
          maxLength={50_000}
          value={state.referenceUrlsText}
          aria-describedby={showLinkErrors ? 'wizard-links-hint wizard-links-errors' : 'wizard-links-hint'}
          aria-invalid={showLinkErrors ? true : undefined}
          onBlur={() => setLinksTouched(true)}
          onChange={(e) => dispatch({ type: 'field', field: 'referenceUrlsText', value: e.target.value })}
        />
        <p id="wizard-links-hint" className="muted small">
          {t('One http(s):// link per line, with an optional note after a space.')}
        </p>
        <Disclosure label={t('Details')}>
          <p>{t('Example: https://example.com like this one. Emberline never opens these links.')}</p>
        </Disclosure>
        {showLinkErrors && (
          <ul id="wizard-links-errors" className="form-error" role="alert">
            {linkProblems.map((p, i) => (
              <li key={`${i}-${p}`}>{p}</li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
