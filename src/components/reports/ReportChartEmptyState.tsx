import { AppText } from '@/src/components/core/AppText';
import { EmptyStateView } from '@/src/components/shared/EmptyStateView';
import { AppConfig } from '@/src/constants';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';

type ReportChartEmptyStateProps =
  | { variant: 'centered'; message?: string }
  | { variant?: 'compact'; message?: string; style?: StyleProp<TextStyle> };

export function ReportChartEmptyState(props: ReportChartEmptyStateProps) {
  if (props.variant === 'centered') {
    return (
      <EmptyStateView
        title={props.message ?? AppConfig.strings.reports.noData}
        style={styles.centered}
      />
    );
  }

  return (
    <AppText variant="caption" color="secondary" style={props.style}>
      {props.message ?? AppConfig.strings.reports.chartNoData}
    </AppText>
  );
}

const styles = StyleSheet.create({ centered: { flex: 0, padding: 0 } });
