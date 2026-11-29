import { AppText } from '@/src/components/core';
import { Typography } from '@/src/constants';
import { StyleSheet } from 'react-native';

export function WelcomeHeroCopy({
  eyebrow,
  title,
  subtitle,
  eyebrowTestID,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  eyebrowTestID?: string;
}) {
  return (
    <>
      <AppText
        testID={eyebrowTestID}
        variant="caption"
        color="primary"
        weight="semibold"
        style={styles.eyebrow}
      >
        {eyebrow}
      </AppText>
      <AppText variant="hero" style={styles.title}>
        {title}
      </AppText>
      <AppText variant="body" color="secondary" style={styles.subtitle}>
        {subtitle}
      </AppText>
    </>
  );
}

const styles = StyleSheet.create({
  eyebrow: {
    letterSpacing: Typography.letterSpacing.wide,
    textAlign: 'center',
  },
  title: {
    maxWidth: 350,
    fontSize: Typography.sizes.jumbo,
    lineHeight: Typography.sizes.jumbo * 1.04,
    letterSpacing: Typography.letterSpacing.tight,
    textAlign: 'center',
  },
  subtitle: {
    maxWidth: 330,
    lineHeight: Typography.sizes.base * Typography.lineHeights.normal,
    textAlign: 'center',
  },
});
