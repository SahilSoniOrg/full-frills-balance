import {
  asJournalId,
  type JournalId,
  type PlannedPaymentId,
  type WorkplaceId,
} from '@/src/types/ids';

// This namespace is part of the persisted UUID derivation.
const namespace = [
  0xe7, 0x1a, 0xee, 0x81, 0x91, 0x50, 0x45, 0x90, 0xad, 0x02, 0x34, 0x42, 0x14, 0xfb, 0x81, 0x25,
];
const rotate = (value: number, bits: number) => (value << bits) | (value >>> (32 - bits));

export function plannedOccurrenceJournalId(
  workplaceId: WorkplaceId,
  plannedPaymentId: PlannedPaymentId,
  occurrenceDayMs: number,
): JournalId {
  const name = encodeURIComponent(JSON.stringify([workplaceId, plannedPaymentId, occurrenceDayMs]));
  const bytes = [...namespace, ...Array.from(name, character => character.charCodeAt(0))];
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  bytes.push(
    0,
    0,
    0,
    0,
    bitLength >>> 24,
    (bitLength >>> 16) & 255,
    (bitLength >>> 8) & 255,
    bitLength & 255,
  );

  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const words = new Int32Array(80);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let index = 0; index < 16; index++) {
      const at = offset + index * 4;
      words[index] =
        (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    }
    for (let index = 16; index < 80; index++) {
      words[index] = rotate(
        words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16],
        1,
      );
    }
    let [a, b, c, d, e] = state;
    for (let index = 0; index < 80; index++) {
      let mix = b ^ c ^ d;
      let constant = 0x6ed9eba1;
      if (index < 20) {
        mix = (b & c) | (~b & d);
        constant = 0x5a827999;
      } else if (index < 60 && index >= 40) {
        mix = (b & c) | (b & d) | (c & d);
        constant = 0x8f1bbcdc;
      } else if (index >= 60) constant = 0xca62c1d6;
      [a, b, c, d, e] = [
        (rotate(a, 5) + mix + e + constant + words[index]) | 0,
        a,
        rotate(b, 30),
        c,
        d,
      ];
    }
    [a, b, c, d, e].forEach((word, index) => {
      state[index] = (state[index] + word) | 0;
    });
  }
  const hex = state
    .slice(0, 4)
    .map(word => (word >>> 0).toString(16).padStart(8, '0'))
    .join('');
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return asJournalId(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`,
  );
}
