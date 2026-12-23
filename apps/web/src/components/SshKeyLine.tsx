import type { ReactNode } from 'react';
import { CopyLine } from './CopyLine';
import { t } from '../i18n';

/** A public key's OpenSSH line, with Copy and any other actions beside it (Replace key, Delete). */
export function SshKeyLine({
  publicKey,
  copyLabel = t('Copy public key'),
  children,
}: {
  publicKey: string;
  copyLabel?: string;
  /** More buttons in the same row, after Copy. */
  children?: ReactNode;
}) {
  return (
    <CopyLine text={publicKey} what={t('public key')} copyLabel={copyLabel}>
      {children}
    </CopyLine>
  );
}
