import { sha256Hex } from '@/src/domain/transaction-intelligence/smsFingerprintHash';

/** Encode every UTF-16 code unit losslessly for the ASCII-only SHA-256 utility. */
export function stableDigest(value: string): string {
  return sha256Hex(
    value.replace(
      /[\\\u007f-\uffff]/g,
      char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ),
  );
}
