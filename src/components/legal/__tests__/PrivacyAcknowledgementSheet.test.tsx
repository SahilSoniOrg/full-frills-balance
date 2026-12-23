import { Modal, Platform } from 'react-native';
import { render } from '@/src/testing/render';
import { PrivacyAcknowledgementSheet } from '../PrivacyAcknowledgementSheet';

it('covers the Android window including both system bars', () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const sheet = render(
      <PrivacyAcknowledgementSheet
        visible
        onClose={jest.fn()}
        onAcknowledge={jest.fn()}
        onOpenFullPolicy={jest.fn()}
      />,
    );
    expect(sheet.getByTestId('privacy-acknowledgement-scroll')).toBeOnTheScreen();
    expect(sheet.UNSAFE_getByType(Modal).props).toMatchObject({
      transparent: true,
      statusBarTranslucent: true,
      navigationBarTranslucent: true,
    });
  } finally {
    platform.restore();
  }
});
