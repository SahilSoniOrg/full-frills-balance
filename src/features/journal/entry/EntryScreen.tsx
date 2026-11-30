import { withArchiveVisibilityScope } from '@/src/contexts/ArchiveVisibilityScope';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { JournalEntryView } from '@/src/features/journal/entry/components/JournalEntryView';
import {
  journalLaunchIdentity,
  parseJournalLaunch,
} from '@/src/features/journal/entry/journalLaunch';
import { useJournalComposer } from '@/src/features/journal/entry/hooks/useJournalComposer';
import { useLocalSearchParams } from 'expo-router';

/** Route adapter: normalize legacy params, then let the launch identity own remounts. */
function EntryScreenContent({ launch }: { launch: ReturnType<typeof parseJournalLaunch> }) {
  const { state, dispatch } = useJournalComposer({ launch });
  return <JournalEntryView state={state} dispatch={dispatch} />;
}

function EntryScreen() {
  const params = useLocalSearchParams();
  const { workplaceId } = useWorkplace();
  const launch = parseJournalLaunch(params);
  return <EntryScreenContent key={journalLaunchIdentity(launch, workplaceId)} launch={launch} />;
}

export default withArchiveVisibilityScope(EntryScreen);
