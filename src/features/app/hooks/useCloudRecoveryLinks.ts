import { captureRecoveryLink } from '@/src/services/sync/recoveryLink';
import * as Linking from 'expo-linking';
import { useEffect } from 'react';

export function useCloudRecoveryLinks(): void {
  useEffect(() => {
    void Linking.getInitialURL()
      .then(captureRecoveryLink)
      .catch(() => {});
    const subscription = Linking.addEventListener('url', ({ url }) => captureRecoveryLink(url));
    return () => subscription.remove();
  }, []);
}
