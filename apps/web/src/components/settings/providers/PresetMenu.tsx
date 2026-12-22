import type { AgentId } from '@emberline/protocol';
import { Globe, Zap } from 'lucide-react';
import { ico } from '../../SectionState';
import { MoreMenu, type MoreMenuItem } from '../../ui/MoreMenu';
import type { CapabilityPreset } from '../settingsMeta';
import { t } from '../../../i18n';

export interface PresetMenuProps {
  enabledProviders: readonly AgentId[];
  onSelectPreset: (preset: CapabilityPreset) => void;
}

export function PresetMenu({ enabledProviders, onSelectPreset }: PresetMenuProps) {
  const items: MoreMenuItem[] = [
    {
      id: 'auto-rank',
      label: t('Match each persona'),
      description: t('The model each persona is recommended, on the agent it has now'),
      icon: ico(Zap),
      onSelect: () => onSelectPreset('auto-rank'),
    },
    {
      id: 'multi-provider',
      label: t('Split over my agents'),
      description: t('UI and QA go to other agents than the code'),
      icon: ico(Globe),
      disabled: enabledProviders.length <= 1,
      onSelect: () => onSelectPreset('multi-provider'),
    },
  ];

  return <MoreMenu label={t('Apply preset')} ariaLabel={t('Apply preset')} items={items} />;
}
