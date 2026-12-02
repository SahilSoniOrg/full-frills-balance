import { privacyNavChrome } from '@/src/components/layout/privacyNavChrome';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { AuditLogView } from '@/src/features/audit/components/AuditLogView';
import { useAuditLogViewModel } from '@/src/features/audit/hooks/useAuditLogViewModel';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useMemo } from 'react';

function AuditLogScreen() {
  const { copyTone } = useCopyTone();
  const vm = useAuditLogViewModel();
  const chrome = useMemo<ScreenNavChrome>(
    () =>
      privacyNavChrome(
        vm.isFiltered
          ? getCopyCatalog(copyTone).ui.audit.editHistory
          : getCopyCatalog(copyTone).ui.audit.logTitle,
        AppNavigation.back,
      ),
    [vm.isFiltered, copyTone],
  );
  return <AuditLogView {...vm} chrome={chrome} />;
}

export default withPrivacyScope(AuditLogScreen);
