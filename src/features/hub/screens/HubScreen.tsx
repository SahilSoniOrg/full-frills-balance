import { privacyNavChrome } from '@/src/components/layout/privacyNavChrome';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { HubView } from '@/src/features/hub/components/HubView';
import { useHubViewModel } from '@/src/features/hub/hooks/useHubViewModel';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useMemo } from 'react';

function HubScreen() {
  const vm = useHubViewModel();
  const title = vm.strings.title;

  const chrome = useMemo<ScreenNavChrome>(
    () => privacyNavChrome(title, AppNavigation.back),
    [title],
  );

  return <HubView {...vm} chrome={chrome} />;
}

export default withPrivacyScope(HubScreen);
