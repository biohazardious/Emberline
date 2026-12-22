import { useToolchainStatus } from '../../hooks/useSettingsQueries';
import { SectionState } from '../SectionState';
import { SdkToolchainPanel } from '../SdkToolchainPanel';

/** Languages and platform kits that projects build with. */
export function SdksSection() {
  const { data, loading, error, refresh } = useToolchainStatus(true);
  if (data) return <SdkToolchainPanel sdks={data.sdks} onChanged={refresh} />;
  return (
    <SectionState
      loading={loading}
      error={error}
      onRetry={refresh}
      loadingText="Loading project SDKs…"
      emptyText="No project SDKs are known."
      errorPrefix="Could not load project SDKs"
    />
  );
}
