import { t } from '../../i18n';

/** The files a deploy leaves out, because the commit holds only a reference to them. */
export function MissingFiles({ files, before = false }: { files: readonly string[]; before?: boolean }) {
  if (files.length === 0) return null;
  return (
    <details className="deploy-missing">
      <summary>
        {before
          ? files.length === 1
            ? t('Incomplete: 1 file will be missing there')
            : t('Incomplete: {count} files will be missing there', { count: files.length })
          : files.length === 1
            ? t('Incomplete: 1 file is missing there')
            : t('Incomplete: {count} files are missing there', { count: files.length })}
      </summary>
      <p className="muted small">
        {t(
          'The commit holds only a reference to them, as with Git LFS and submodules. Put them on the server yourself if the app needs them.',
        )}
      </p>
      <ul>
        {files.map((file) => (
          <li key={file}>
            <code>{file}</code>
          </li>
        ))}
      </ul>
    </details>
  );
}
