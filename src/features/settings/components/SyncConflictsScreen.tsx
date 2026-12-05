import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { SyncConflictsView } from '@/src/features/settings/components/SyncConflictsView';
import { useSyncConflictsViewModel } from '@/src/features/settings/hooks/useSyncConflictsViewModel';

function WorkplaceSyncConflicts() {
  const vm = useSyncConflictsViewModel();
  return <SyncConflictsView vm={vm} />;
}

export default function SyncConflictsScreen() {
  const { workplaceId } = useWorkplace();
  return <WorkplaceSyncConflicts key={workplaceId} />;
}
