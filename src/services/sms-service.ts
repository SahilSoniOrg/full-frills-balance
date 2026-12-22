import type { InboxRecordSnapshot, SmsInboxCursor } from '@/src/types/smsInbox';
import { smsInboxBridge } from '@/src/services/sms/SmsInboxBridge';
import { SmsMessage } from '@/modules/expo-sms-inbox';
import { AppConfig } from '@/src/constants';
import { toPlainInboxRecord } from '@/src/data/models/TransactionInboxRecord';
import { InboxProcessingStatus } from '@/src/types/enums';
import { JournalId, WorkplaceId } from '@/src/types/ids';
import { transactionInboxRepository } from '@/src/data/repositories/TransactionInboxRepository';
import { ParsedTransaction, SmsParser } from '@/src/services/ledger/SmsParser';
import { smsPrivacyService } from '@/src/services/sms/SmsPrivacyService';
import { repairLegacyUpiMerchants } from '@/src/services/sms/repairLegacyUpiMerchants';
import { smsSyncPipeline } from '@/src/services/sms/pipeline/smsSyncPipeline';
import { map, Observable } from 'rxjs';

export type SmsInboxFilterStatus =
  'pending' | 'processed' | 'auto_posted' | 'duplicates' | 'failed' | 'dismissed';

export interface SmsInboxFilterOptions {
  status?: SmsInboxFilterStatus;
}

export interface SmsSyncResult {
  cursor: SmsInboxCursor | null;
  hasMore: boolean;
  importedCount: number;
}

const FILTER_STATUSES: Record<SmsInboxFilterStatus | 'all', InboxProcessingStatus[]> = {
  all: [],
  pending: [InboxProcessingStatus.PENDING],
  processed: [InboxProcessingStatus.IMPORTED, InboxProcessingStatus.AUTO_POSTED],
  auto_posted: [InboxProcessingStatus.AUTO_POSTED],
  duplicates: [InboxProcessingStatus.DUPLICATE_FLAGGED],
  failed: [InboxProcessingStatus.PARSE_FAILED],
  dismissed: [InboxProcessingStatus.DISMISSED],
};

class SmsService {
  async scanRecentSmsPage(
    workplaceId: WorkplaceId,
    pageSize: number = AppConfig.pagination.smsImportScanLimit,
  ): Promise<SmsSyncResult> {
    await smsPrivacyService.cleanupLegacyContent();
    const messages = await smsInboxBridge.getLatestMessages(pageSize);
    const importedCount = await smsSyncPipeline.scanMessages(workplaceId, messages);
    const last = messages[messages.length - 1];
    return {
      cursor: last ? { date: last.date, id: last.id } : null,
      importedCount,
      hasMore: messages.length === pageSize,
    };
  }

  async scanOlderSmsPage(
    cursor: SmsInboxCursor | null,
    workplaceId: WorkplaceId,
    pageSize: number = AppConfig.pagination.smsImportScanLimit,
  ): Promise<SmsSyncResult> {
    if (!cursor) return { cursor: null, importedCount: 0, hasMore: false };
    await smsPrivacyService.cleanupLegacyContent();
    const messages = await smsInboxBridge.getOlderMessages(cursor, pageSize);
    const importedCount = await smsSyncPipeline.scanMessages(workplaceId, messages);
    const last = messages[messages.length - 1];
    return {
      cursor: last ? { date: last.date, id: last.id } : cursor,
      importedCount,
      hasMore: messages.length === pageSize,
    };
  }

  async findInboxRecord(workplaceId: WorkplaceId, id: string) {
    const record = await transactionInboxRepository.find(workplaceId, id);
    return record ? toPlainInboxRecord(record) : null;
  }

  async findEmail(workplaceId: WorkplaceId, id: string) {
    return transactionInboxRepository.findEmail(workplaceId, id);
  }

  observeInbox(workplaceId: WorkplaceId, limit: number, filter?: SmsInboxFilterOptions) {
    return transactionInboxRepository
      .observeInbox(workplaceId, limit, this.getProcessingStatusesForFilter(filter?.status))
      .pipe(map(records => records.map(toPlainInboxRecord)));
  }

  observeUnprocessedCount(workplaceId: WorkplaceId): Observable<number> {
    return transactionInboxRepository.observePendingCount(workplaceId);
  }

  async findAllByLinkedJournalId(
    workplaceId: WorkplaceId,
    journalId: JournalId,
  ): Promise<InboxRecordSnapshot[]> {
    return transactionInboxRepository.findAllByLinkedJournalId(workplaceId, journalId);
  }

  observeAllByLinkedJournalId(
    workplaceId: WorkplaceId,
    journalId: JournalId,
  ): Observable<InboxRecordSnapshot[]> {
    return transactionInboxRepository.observeByLinkedJournalId(workplaceId, journalId);
  }

  async markInboxRecordStatus(
    workplaceId: WorkplaceId,
    id: string,
    status: InboxProcessingStatus,
  ): Promise<void> {
    await transactionInboxRepository.persistStatus(workplaceId, id, status);
  }

  async linkSmsToJournal(
    workplaceId: WorkplaceId,
    recordId: string,
    journalId: JournalId,
    disposition: InboxProcessingStatus.IMPORTED | InboxProcessingStatus.AUTO_POSTED,
  ): Promise<void> {
    await transactionInboxRepository.persistLink(workplaceId, recordId, journalId, disposition);
  }

  async finalizeManualImport(
    workplaceId: WorkplaceId,
    recordId: string,
    journalId: JournalId,
  ): Promise<void> {
    await this.linkSmsToJournal(workplaceId, recordId, journalId, InboxProcessingStatus.IMPORTED);
  }

  async unlinkFromJournal(workplaceId: WorkplaceId, recordId: string): Promise<void> {
    await transactionInboxRepository.persistUnlink(workplaceId, recordId);
  }

  parseTransactionMessageAsync(sms: SmsMessage): Promise<ParsedTransaction> {
    return Promise.resolve(SmsParser.parse(sms));
  }

  repairLegacyUpiMerchants(workplaceId: WorkplaceId): Promise<number> {
    return repairLegacyUpiMerchants(workplaceId);
  }

  private getProcessingStatusesForFilter(
    statusFilter?: SmsInboxFilterStatus,
  ): InboxProcessingStatus[] {
    return FILTER_STATUSES[statusFilter ?? 'all'] ?? [];
  }
}

export const smsService = new SmsService();
