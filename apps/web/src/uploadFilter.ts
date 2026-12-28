/** Finding uploads under Settings: the search words and one choice of each kind, where an empty text means any. */
import type { Upload } from '@emberline/protocol';
import { fold, t } from './i18n';

export interface UploadFilter {
  query: string;
  kind: string;
  from: string;
  project: string;
  use: string;
}
export type UploadChoice = Exclude<keyof UploadFilter, 'query'>;

export const NO_UPLOAD_FILTER: UploadFilter = { query: '', kind: '', from: '', project: '', use: '' };

/** The project of the chat about all projects. */
const ALL_PROJECTS = 'all';
const GROUP = 'group:';
const DOCUMENT = /^(text\/|application\/(pdf|json|xml|rtf|msword|vnd\.(ms-|oasis|openxmlformats)))/;
/** What the server knows no type for, but a person calls a document. */
const DOCUMENT_NAME = /\.(docx?|xlsx?|pptx?|od[tsp]|rtf|csv|ya?ml|xml|toml|log)$/i;

export const isNeeded = (upload: Upload): boolean => upload.neededBy.length > 0 || upload.proposed;

const kindOf = ({ mimeType, name }: Upload): string =>
  mimeType.startsWith('image/')
    ? 'picture'
    : DOCUMENT.test(mimeType) || DOCUMENT_NAME.test(name)
      ? 'document'
      : 'other';

const VALUE_OF: Readonly<Record<UploadChoice, (upload: Upload) => string>> = {
  kind: kindOf,
  from: (upload) => upload.from.kind,
  project: (upload) => upload.project?.id ?? (upload.group ? `${GROUP}${upload.group.id}` : ALL_PROJECTS),
  use: (upload) => (isNeeded(upload) ? 'needed' : 'free'),
};
const CHOICES = Object.keys(VALUE_OF) as UploadChoice[];

export const isFilteringUploads = (filter: UploadFilter): boolean =>
  filter.query.trim() !== '' || CHOICES.some((name) => filter[name] !== '');

export function matchingUploads(uploads: readonly Upload[], filter: UploadFilter): Upload[] {
  const words = fold(filter.query).split(/\s+/).filter(Boolean);
  return uploads.filter((upload) => {
    if (CHOICES.some((name) => filter[name] && VALUE_OF[name](upload) !== filter[name])) return false;
    const { name, project, group, from } = upload;
    const tasks = from.kind === 'task' ? from.tickets.flatMap(({ key, title }) => [key, title]) : [];
    const text = fold([name, project?.name ?? group?.name ?? t('All projects'), ...tasks].join(' '));
    return words.every((word) => text.includes(word));
  });
}

/** The choices that the list has files for, and the chosen one; needed or not can always be asked. */
export function uploadFilterFields(uploads: readonly Upload[], filter: UploadFilter) {
  const projects = new Map(
    uploads.flatMap(({ project, group }) =>
      project
        ? [[project.id, project.name]]
        : group
          ? [[`${GROUP}${group.id}`, t('Group {name}', { name: group.name })]]
          : [],
    ),
  );
  const options = (name: UploadChoice, all: readonly { value: string; label: string }[]) => {
    const there = new Set(uploads.map(VALUE_OF[name]));
    return all.filter(({ value }) => there.has(value) || value === filter[name]);
  };
  return [
    {
      name: 'kind' as const,
      any: t('Any kind of file'),
      label: t('Filter by kind of file'),
      options: options('kind', [
        { value: 'picture', label: t('Pictures') },
        { value: 'document', label: t('Documents') },
        { value: 'other', label: t('Other files') },
      ]),
    },
    {
      name: 'from' as const,
      any: t('Chats and tasks'),
      label: t('Filter by where a file was given'),
      options: options('from', [
        { value: 'chat', label: t("Assistant's chat") },
        { value: 'task', label: t('Tasks') },
      ]),
    },
    {
      name: 'project' as const,
      any: t('Any project'),
      label: t('Filter by project'),
      options: options('project', [
        { value: ALL_PROJECTS, label: t('Chat about all projects') },
        ...[...projects]
          .map(([value, label]) => ({ value, label }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      ]),
    },
    {
      name: 'use' as const,
      any: t('Needed or not'),
      label: t('Filter by whether a file is still needed'),
      // Both always: that nothing is needed any more is an answer too.
      options: [
        { value: 'needed', label: t('Only needed') },
        { value: 'free', label: t('Only not needed') },
      ],
    },
  ];
}
