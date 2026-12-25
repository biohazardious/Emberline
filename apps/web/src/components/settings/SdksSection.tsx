import { useToolchainStatus } from '../../hooks/useSettingsQueries';
import { SectionState } from '../SectionState';
import { SdkToolchainPanel } from '../SdkToolchainPanel';
import { t } from '../../i18n';

/** Languages and platform kits that projects build with. */
export function SdksSection() {
  const { data, loading, error, refresh } = useToolchainStatus(true);
  if (data) return <SdkToolchainPanel sdks={data.sdks} suggested={data.suggestedSdks} onChanged={refresh} />;
  return (
    <SectionState
      loading={loading}
      error={error}
      onRetry={refresh}
      loadingText={t('Loading project SDKs…')}
      emptyText={t('No project SDKs are known.')}
      errorPrefix={t('Could not load project SDKs')}
    />
  );
}
