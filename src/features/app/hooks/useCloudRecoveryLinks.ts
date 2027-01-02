import { captureRecoveryLink } from '@/src/services/sync/recoveryLink';
import { getSharedInitialURL } from '../initialUrl';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect } from 'react';

export function useCloudRecoveryLinks(): void {
  useEffect(() => {
    void getSharedInitialURL()
      .then(captureRecoveryLink)
      .catch(() => {});
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (captureRecoveryLink(url)) router.replace('/reset-password');
    });
    return () => subscription.remove();
  }, []);
}
