import { Modal } from 'react-native';
import type { ModalHostProps } from './ModalHost.types';

export function ModalHost({
  useNativeModal: _useNativeModal,
  dialogTitle,
  animationType,
  accessibilityLabel,
  ...props
}: ModalHostProps) {
  return (
    <Modal
      {...props}
      accessibilityLabel={dialogTitle ?? accessibilityLabel}
      // Start the browser focus trap immediately for interactive dialogs.
      animationType={dialogTitle === undefined ? animationType : 'none'}
    />
  );
}
