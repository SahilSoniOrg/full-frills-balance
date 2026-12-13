/**
 * Unified Alert Service
 *
 * Provides consistent alert patterns across the app:
 * - Toast: Non-blocking notifications (auto-dismiss)
 * - Alert: Simple dialogs for errors/warnings
 * - Confirm: Confirmation dialogs for destructive actions
 *
 * Usage:
 *   toast.success('Saved!')
 *   toast.error('Failed to save')
 *   alert.show({ title: 'Error', message: 'Something went wrong' })
 *   confirm.show({ title: 'Delete?', message: 'This cannot be undone', onConfirm: () => {} })
 */

import { AppConfig } from '@/src/constants';
import { handleError } from '@/src/utils/errors';
import { logger } from '@/src/services/observability/logger';
import type { ReactNode } from 'react';
import { Alert, Platform } from 'react-native';

// Toast configuration
export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  onPress: () => void;
}

export interface ToastOptions {
  retainOnRemount?: boolean;
  /** Replace an existing notice about the same subject without treating it as dismissed. */
  key?: string;
  duration?: number; // milliseconds, default AppConfig.timing.toastDurationMs
  type?: ToastType;
  action?: ToastAction;
  onDismiss?: () => void;
  dismissible?: boolean;
}

export interface ToastPayload {
  key?: string;
  message: string;
  type: ToastType;
  duration: number;
  action?: ToastAction;
  onDismiss?: () => void;
  dismissible?: boolean;
}

// Alert configuration
export interface AlertOptions {
  title?: string;
  message: string;
  type?: 'error' | 'warning' | 'info';
  actionText?: string;
  onAction?: () => void;
  onClose?: () => void;
}

export interface AlertPayload extends AlertOptions {
  id: string;
}

// Confirm configuration
export interface ConfirmOptions {
  title: string;
  message: string;
  messageContent?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void;
  onCancel?: () => void;
  onClose?: () => void;
  destructive?: boolean; // If true, confirm button is red/destructive
  destructiveCancel?: boolean; // If true, cancel button is red/destructive
  confirmDisabled?: boolean;
  requiredConfirmationValue?: string; // If provided, user must type this value to confirm
}

export interface ConfirmPayload extends Omit<ConfirmOptions, 'onConfirm' | 'onCancel'> {
  id: string;
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
  requiredConfirmationValue?: string;
}

// Event emitters for notifications
type ToastListener = (payload: ToastPayload) => void;
let toastListener: ToastListener | null = null;
let transitionNotice: { payload: ToastPayload; expiresAt: number } | undefined;

export const setToastListener = (listener: ToastListener) => {
  toastListener = listener;
  if (!transitionNotice) return;
  const remaining = transitionNotice.expiresAt - Date.now();
  if (remaining > 0) listener({ ...transitionNotice.payload, duration: remaining });
  else transitionNotice = undefined;
};

export const clearToastListener = () => {
  toastListener = null;
};

type AlertListener = (payload: AlertPayload) => void;
let alertListener: AlertListener | null = null;

export const setAlertListener = (listener: AlertListener) => {
  alertListener = listener;
};

export const clearAlertListener = () => {
  alertListener = null;
};

type ConfirmListener = (payload: ConfirmPayload) => void;
let confirmListener: ConfirmListener | null = null;

export const setConfirmListener = (listener: ConfirmListener) => {
  confirmListener = listener;
};

export const clearConfirmListener = () => {
  confirmListener = null;
};

// === TOAST API ===

export const toast = {
  success: (message: string, options?: ToastOptions) => showToast(message, 'success', options),
  error: (message: string, options?: ToastOptions) => showToast(message, 'error', options),
  warning: (message: string, options?: ToastOptions) => showToast(message, 'warning', options),
  info: (message: string, options?: ToastOptions) => showToast(message, 'info', options),
};

function showToast(message: string, type: ToastType, options: ToastOptions = {}) {
  const {
    duration = AppConfig.timing.toastDurationMs,
    action,
    onDismiss,
    dismissible,
    key,
  } = options;
  const payload: ToastPayload = { key, message, type, duration, action, onDismiss, dismissible };
  if (options.retainOnRemount) {
    // Removing the last Space can replace the toast host before the result is visible.
    const notice = { payload, expiresAt: Date.now() + duration };
    transitionNotice = notice;
    const forget = () => {
      if (transitionNotice === notice) transitionNotice = undefined;
    };
    setTimeout(forget, duration);
    payload.onDismiss = () => {
      forget();
      onDismiss?.();
    };
    toastListener?.(payload);
    return;
  }
  if (toastListener) toastListener(payload);
  else {
    logger.warn('Toast listener not registered, falling back to Alert');
    Alert.alert(typeToTitle(type), message);
  }
}

function typeToTitle(type: ToastType): string {
  switch (type) {
    case 'success':
      return AppConfig.strings.alerts.success;
    case 'error':
      return AppConfig.strings.alerts.error;
    case 'warning':
      return AppConfig.strings.alerts.warning;
    case 'info':
      return AppConfig.strings.alerts.info;
  }
}

// === ALERT API ===

let nextAlertId = 0;
function createAlertId(): string {
  nextAlertId += 1;
  return `alert-${nextAlertId}`;
}

export const alert = {
  show: (options: AlertOptions) => {
    if (alertListener) {
      alertListener({
        ...options,
        id: createAlertId(),
      });
      return;
    }

    const title = options.title || typeToTitle(options.type || 'info');
    const message = options.message;

    if (Platform.OS === 'web') {
      window.alert(`${title}\n\n${message}`);
      options.onAction?.();
    } else {
      Alert.alert(
        title,
        message,
        [{ text: options.actionText || AppConfig.strings.common.ok, onPress: options.onAction }],
        { cancelable: false },
      );
    }
  },
};

// === ERROR HANDLING ===

export const showErrorAlert = (
  error: unknown,
  customTitle?: string,
  useSameErrorMessage?: boolean,
) => {
  const appError = handleError(error);

  if (appError.code === 'PERMISSION_DENIED') {
    logger.warn('Permission Denied', {
      message: appError.message,
      code: appError.code,
    });
  } else {
    logger.error('App Error', error, {
      message: appError.message,
      code: appError.code,
      statusCode: appError.statusCode,
    });
  }

  let title = customTitle || AppConfig.strings.alerts.error;
  let message = appError.message;

  // Map codes to titles if no custom title provided
  if (!customTitle) {
    switch (appError.code) {
      case 'VALIDATION_ERROR':
        title = AppConfig.strings.alerts.validationError;
        break;
      case 'DATABASE_ERROR':
        title = AppConfig.strings.alerts.databaseError;
        break;
      case 'NETWORK_ERROR':
        title = AppConfig.strings.alerts.connectionError;
        break;
      case 'PERMISSION_DENIED':
        title = 'Permission Denied';
        break;
    }
  }

  // If message is missing or just the name of the error class, provide a fallback
  const isGenericMessage =
    !message || message === 'AppError' || message === 'DatabaseError' || message === 'Error';
  if (isGenericMessage && !useSameErrorMessage) {
    switch (appError.code) {
      case 'DATABASE_ERROR':
        message = AppConfig.strings.alerts.databaseErrorMessage;
        break;
      case 'NETWORK_ERROR':
        message = AppConfig.strings.alerts.networkErrorMessage;
        break;
      default:
        message = AppConfig.strings.alerts.genericError;
    }
  }

  // Final override if explicitly requested to show the raw error
  if (useSameErrorMessage) {
    message = appError.message;
  }

  alert.show({ title, message, type: 'error' });
};

// === CONFIRMATION DIALOGS ===

export const confirm = {
  show: (options: ConfirmOptions) => {
    if (confirmListener) {
      confirmListener({
        ...options,
        id: createAlertId(),
        // Wrap callbacks to ensure listener can handle them
        onConfirm: options.onConfirm,
        onCancel: options.onCancel || (() => {}),
        onClose: options.onClose || options.onCancel || (() => {}),
      });
      return;
    }

    const {
      title,
      message,
      confirmText = AppConfig.strings.common.confirm,
      cancelText = AppConfig.strings.common.cancel,
      onConfirm,
      onCancel,
      destructive = false,
    } = options;

    if (Platform.OS === 'web') {
      const confirmed = window.confirm(`${title}\n\n${message}`);
      if (confirmed) {
        onConfirm();
      } else {
        onCancel?.();
      }
    } else {
      Alert.alert(title, message, [
        {
          text: cancelText,
          style: 'cancel',
          onPress: onCancel,
        },
        {
          text: confirmText,
          style: destructive ? 'destructive' : 'default',
          onPress: onConfirm,
        },
      ]);
    }
  },
};

// Backwards compatibility - redirect to new API
export const showConfirmationAlert = (
  title: string,
  message: string,
  onConfirm: () => void,
  onCancel?: () => void,
) => {
  confirm.show({ title, message, onConfirm, onCancel });
};
