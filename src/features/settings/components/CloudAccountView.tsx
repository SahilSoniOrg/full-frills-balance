import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';
import { usePersonalizationViewModel } from '../hooks/usePersonalizationViewModel';
import { PersonalizationSettingsView } from './PersonalizationSettingsView';

/** The legacy deep link renders the same account screen and keeps its route intents. */
export function CloudAccountView({ vm }: { vm: CloudAccountViewModel }) {
  return <PersonalizationSettingsView vm={usePersonalizationViewModel()} cloudVm={vm} />;
}

export default function CloudAccountScreen() {
  return <CloudAccountView vm={useCloudAccountViewModel()} />;
}
