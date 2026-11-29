import { EmptyStateView } from '@/src/components/shared/EmptyStateView';
import { AppConfig } from '@/src/constants';
import { StyleSheet } from 'react-native';

export function ReportNoData() {
  return <EmptyStateView title={AppConfig.strings.reports.noData} style={styles.empty} />;
}

const styles = StyleSheet.create({
  empty: {
    flex: 0,
    padding: 0,
  },
});
