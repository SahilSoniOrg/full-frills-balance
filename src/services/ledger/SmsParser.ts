import { SmsMessage } from '@/modules/expo-sms-inbox';
import { InboxParseStatus, TransactionDirection } from '@/src/types/enums';
import { SmsExtractor } from '@/src/services/ledger/SmsExtractor';
import { resolveMessageTransactionAmount } from '@/src/services/transaction-intelligence/messageAmountEvidence';

export function toTransactionDirection(type: 'debit' | 'credit' | 'unknown'): TransactionDirection {
  if (type === 'debit') return TransactionDirection.DEBIT;
  if (type === 'credit') return TransactionDirection.CREDIT;
  return TransactionDirection.UNKNOWN;
}

export interface ParsedTransaction {
  id: string;
  amount?: number;
  merchant?: string;
  type: 'debit' | 'credit' | 'unknown';
  date: number;
  rawBody: string;
  address: string;
  accountSource?: string;
  referenceNumber?: string;
  currencyCode?: string;
  amountReliableForCapture?: boolean;
  confidence: number;
  parseStatus: InboxParseStatus;
  parseReason: string;
}

const smsExtractor = new SmsExtractor();
const TRANSACTION_CONTEXT =
  /\b(?:amount|debited|credited|refund(?:ed)?|withdraw(?:al|n)?|purchase|payment|paybill|txn|upi|neft|imps|rtgs)\b/i;
const VERIFICATION_CODE_LABEL = '(?:otp|verification code|one[- ]time (?:password|code))';
const VERIFICATION_CODE = new RegExp(
  String.raw`\b${VERIFICATION_CODE_LABEL}\b\s*(?:is\s*)?[:=-]?\s*\d{4,8}\b|` +
    String.raw`\b\d{4,8}\s+is\s+your\s+${VERIFICATION_CODE_LABEL}\b`,
  'i',
);

export class SmsParser {
  static async parse(sms: SmsMessage): Promise<ParsedTransaction> {
    const info = await smsExtractor.extract({
      channel: 'sms',
      id: sms.id,
      rawText: sms.body,
      date: sms.date,
      senderAddress: sms.address,
    });

    const isPhoneNumber = /^\+?\d{10,14}$/.test(sms.address);
    if (isPhoneNumber && info.direction === 'unknown') {
      return {
        id: sms.id,
        type: 'unknown',
        date: sms.date,
        rawBody: sms.body,
        address: sms.address,
        confidence: 0,
        parseStatus: InboxParseStatus.IGNORED,
        parseReason: 'Personal sender address',
      };
    }

    const hasTransactionContext =
      info.currencyCode ||
      info.sourceAccountHint ||
      TRANSACTION_CONTEXT.test(sms.body) ||
      (info.amount && /\b(?:paid|spent)\b/i.test(sms.body));
    if (
      info.direction === 'unknown' ||
      !hasTransactionContext ||
      VERIFICATION_CODE.test(sms.body)
    ) {
      return {
        id: sms.id,
        type: 'unknown',
        date: sms.date,
        rawBody: sms.body,
        address: sms.address,
        accountSource: info.sourceAccountHint,
        referenceNumber: info.referenceNumber,
        confidence: 0.2,
        parseStatus: InboxParseStatus.IGNORED,
        parseReason: 'Not classified as transaction-like',
      };
    }

    if (!info.amount) {
      return {
        id: sms.id,
        merchant: info.merchantName,
        type: info.direction === 'debit' ? 'debit' : 'credit',
        date: sms.date,
        rawBody: sms.body,
        address: sms.address,
        accountSource: info.sourceAccountHint,
        referenceNumber: info.referenceNumber,
        confidence: 0.45,
        parseStatus: InboxParseStatus.PARSE_FAILED,
        parseReason: 'Could not find a supported amount',
      };
    }

    const monetary = await resolveMessageTransactionAmount(
      { channel: 'sms', id: sms.id, receivedAt: sms.date, text: sms.body },
      info,
    );
    return {
      id: sms.id,
      amount: monetary.amount,
      merchant: info.merchantName,
      type: info.direction === 'debit' ? 'debit' : 'credit',
      date: sms.date,
      rawBody: sms.body,
      address: sms.address,
      accountSource: info.sourceAccountHint,
      referenceNumber: info.referenceNumber,
      currencyCode: monetary.currencyCode,
      amountReliableForCapture: monetary.reliable,
      confidence: info.merchantName ? 0.92 : 0.82,
      parseStatus: InboxParseStatus.PARSED,
      parseReason: info.currencyCode
        ? 'Parsed transaction and currency hint'
        : 'Parsed transaction amount',
    };
  }
}
