import { privacyNavChrome } from '@/src/components/layout/privacyNavChrome';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { ReportsView } from '@/src/features/reports/components/ReportsView';
import { useReportsViewModel } from '@/src/features/reports/hooks/useReportsViewModel';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useMemo } from 'react';

function ReportsScreen() {
  const { copyTone } = useCopyTone();
  const vm = useReportsViewModel();

  const chrome = useMemo<ScreenNavChrome>(
    () => privacyNavChrome(getCopyCatalog(copyTone).ui.reports.title, AppNavigation.back),
    [copyTone],
  );

  return <ReportsView vm={vm} chrome={chrome} />;
}

export default withPrivacyScope(ReportsScreen);
