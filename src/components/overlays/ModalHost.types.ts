import type { ModalProps } from 'react-native';

export type ModalHostProps = Omit<ModalProps, 'onRequestClose'> & {
  visible: boolean;
  useNativeModal?: boolean;
  dialogTitle?: string;
  onRequestClose?: () => void;
};
