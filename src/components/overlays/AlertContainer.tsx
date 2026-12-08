import { ConfirmDialog } from '@/src/components/overlays/ConfirmDialog';
import { AppText } from '@/src/components/core/AppText';
import { AppConfig } from '@/src/constants';
import {
  AlertPayload,
  clearAlertListener,
  clearConfirmListener,
  ConfirmPayload,
  setAlertListener,
  setConfirmListener,
} from '@/src/services/feedback/alerts';
import { useEffect, useRef, useState } from 'react';

type AlertState =
  | {
      type: 'alert';
      payload: AlertPayload;
    }
  | {
      type: 'confirm';
      payload: ConfirmPayload;
    }
  | null;

export function AlertContainer() {
  const [activeAlert, setActiveAlert] = useState<AlertState>(null);
  const activeAlertIdRef = useRef<string | null>(null);
  const pendingAlert = useRef<AlertPayload | null>(null);
  const pendingConfirm = useRef<ConfirmPayload | null>(null);

  useEffect(() => {
    setAlertListener(payload => {
      pendingAlert.current?.onClose?.();
      pendingConfirm.current?.onClose();
      pendingAlert.current = payload;
      pendingConfirm.current = null;
      activeAlertIdRef.current = payload.id;
      setActiveAlert({ type: 'alert', payload });
    });

    setConfirmListener(payload => {
      pendingAlert.current?.onClose?.();
      pendingConfirm.current?.onClose();
      pendingAlert.current = null;
      pendingConfirm.current = payload;
      activeAlertIdRef.current = payload.id;
      setActiveAlert({ type: 'confirm', payload });
    });

    return () => {
      pendingAlert.current?.onClose?.();
      pendingConfirm.current?.onClose();
      pendingAlert.current = null;
      pendingConfirm.current = null;
      clearAlertListener();
      clearConfirmListener();
    };
  }, []);

  if (!activeAlert) return null;

  if (activeAlert.type === 'alert') {
    const { payload } = activeAlert;
    const dismiss = (callback?: () => void) => {
      pendingAlert.current = null;
      const currentId = payload.id;
      try {
        callback?.();
      } finally {
        if (activeAlertIdRef.current === currentId) {
          setActiveAlert(null);
        }
      }
    };
    return (
      <ConfirmDialog
        visible={true}
        title={payload.title || AppConfig.strings.common.alert}
        onClose={() => dismiss(payload.onClose)}
        primaryAction={{
          label: payload.actionText || AppConfig.strings.common.ok,
          onPress: () => dismiss(payload.onAction),
          variant: 'primary',
        }}
        message={<AppText>{payload.message}</AppText>}
        useNativeModal={false}
      />
    );
  }

  if (activeAlert.type === 'confirm') {
    const { payload } = activeAlert;
    const dismissConfirm = (callback: () => void) => {
      pendingConfirm.current = null;
      const currentId = payload.id;
      try {
        callback();
      } finally {
        if (activeAlertIdRef.current === currentId) {
          setActiveAlert(null);
        }
      }
    };
    return (
      <ConfirmDialog
        visible={true}
        title={payload.title}
        onClose={() => dismissConfirm(payload.onClose)}
        secondaryAction={{
          label: payload.cancelText || AppConfig.strings.common.cancel,
          onPress: () => dismissConfirm(payload.onCancel),
          variant: payload.destructiveCancel ? 'destructive-outline' : 'ghost',
        }}
        primaryAction={{
          label: payload.confirmText || AppConfig.strings.common.confirm,
          onPress: () => dismissConfirm(payload.onConfirm),
          variant: payload.destructive ? 'destructive' : 'primary',
          disabled: payload.confirmDisabled,
        }}
        message={payload.messageContent ?? <AppText>{payload.message}</AppText>}
        requiredConfirmationValue={payload.requiredConfirmationValue}
        useNativeModal={false}
      />
    );
  }

  return null;
}
