import { type CustomSdk, customSdkId } from '@emberline/protocol';
import { Trash2 } from 'lucide-react';
import { api } from '../../api';
import { t } from '../../i18n';
import { useAct } from './notifications/useAct';

/** What a person approved for an SDK they added, and the way to take it away again. */
export function CustomSdkDetails({
  sdk,
  disabled,
  onRemoved,
}: {
  sdk: CustomSdk;
  disabled: boolean;
  onRemoved: () => Promise<void> | void;
}) {
  const { act, busy, message } = useAct();
  const remove = () => {
    if (!window.confirm(t('Remove {name} and delete its files from the runner?', { name: sdk.name }))) return;
    void act(async () => {
      await api(`/api/toolchain/custom-sdks/${customSdkId(sdk.name)}`, 'DELETE');
      await onRemoved();
      return null;
    });
  };
  return (
    <div className="sdk-details-body">
      <dl className="sdk-facts">
        <dt>{t('Archive address')}</dt>
        <dd className="mono">{sdk.url}</dd>
        <dt>{t('SHA-256 checksum')}</dt>
        <dd className="mono">{sdk.sha256}</dd>
        <dt>{t('Program folder')}</dt>
        <dd className="mono">{sdk.programs}</dd>
        {sdk.variables.length > 0 && (
          <>
            <dt>{t('Variables')}</dt>
            <dd className="mono">
              {sdk.variables.map(({ name, value }) => (
                <div key={name}>{`${name}=${value}`}</div>
              ))}
            </dd>
          </>
        )}
      </dl>
      <div>
        <button
          type="button"
          className="btn btn-sm btn-ghost danger"
          disabled={disabled || busy}
          onClick={remove}
        >
          <Trash2 className="icon" aria-hidden="true" /> {t('Remove')}
        </button>
      </div>
      {message}
    </div>
  );
}
