import type { AgentId } from '@emberline/protocol';
import { Globe, Zap } from 'lucide-react';
import { ico } from '../../SectionState';
import { MoreMenu, type MoreMenuItem } from '../../ui/MoreMenu';
import type { CapabilityPreset } from '../settingsMeta';

export interface PresetMenuProps {
  enabledProviders: readonly AgentId[];
  onSelectPreset: (preset: CapabilityPreset) => void;
}

export function PresetMenu({ enabledProviders, onSelectPreset }: PresetMenuProps) {
  const items: MoreMenuItem[] = [
    {
      id: 'auto-rank',
      label: 'Match each persona',
      description: 'The model each persona is recommended, on the agent it has now',
      icon: ico(Zap),
      onSelect: () => onSelectPreset('auto-rank'),
    },
    {
      id: 'multi-provider',
      label: 'Split over my agents',
      description: 'UI and QA go to other agents than the code',
      icon: ico(Globe),
      disabled: enabledProviders.length <= 1,
      onSelect: () => onSelectPreset('multi-provider'),
    },
  ];

  return <MoreMenu label="Apply preset" ariaLabel="Apply preset" items={items} />;
}
