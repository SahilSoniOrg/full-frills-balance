import { AppText } from '@/src/components/core';
import { Typography } from '@/src/constants';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';

export function CenteredHeading({
  variant = 'standard',
  eyebrow,
  title,
  subtitle,
  eyebrowTestID,
  titleStyle,
  subtitleStyle,
}: {
  variant?: 'standard' | 'hero';
  eyebrow?: string;
  title: string;
  subtitle: string;
  eyebrowTestID?: string;
  titleStyle?: StyleProp<TextStyle>;
  subtitleStyle?: StyleProp<TextStyle>;
}) {
  return (
    <>
      {eyebrow !== undefined ? (
        <AppText
          testID={eyebrowTestID}
          variant="caption"
          color="primary"
          weight="semibold"
          style={styles.eyebrow}
        >
          {eyebrow}
        </AppText>
      ) : null}
      <AppText
        variant={variant === 'hero' ? 'hero' : 'title'}
        style={[styles.centered, variant === 'hero' && styles.heroTitle, titleStyle]}
      >
        {title}
      </AppText>
      <AppText
        variant="body"
        color="secondary"
        style={[styles.centered, variant === 'hero' && styles.heroSubtitle, subtitleStyle]}
      >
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
  centered: { textAlign: 'center' },
  heroTitle: {
    maxWidth: 350,
    fontSize: Typography.sizes.jumbo,
    lineHeight: Typography.sizes.jumbo * 1.04,
    letterSpacing: Typography.letterSpacing.tight,
  },
  heroSubtitle: {
    maxWidth: 330,
    lineHeight: Typography.sizes.base * Typography.lineHeights.normal,
  },
});
