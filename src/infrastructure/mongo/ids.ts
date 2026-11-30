import { randomBytes } from 'node:crypto';

/**
 * UUIDv7 string id (RFC 9562): 48-bit unix millisecond prefix, 12-bit sequence in rand_a so ids created
 * within the same millisecond by this process still sort in creation order (FIFO tie-break).
 */
let lastMs = -1;
let lastSeq = -1;

const MAX_SEQ = 0xfff;

function randomSeq(): number {
  return randomBytes(2).readUInt16BE(0) & MAX_SEQ;
}

export function uuidV7(nowMs: number = Date.now()): string {
  let ms = nowMs;
  let seq: number;
  if (ms > lastMs) {
    lastMs = ms;
    seq = randomSeq();
    lastSeq = seq;
  } else if (ms === lastMs) {
    if (lastSeq >= MAX_SEQ) {
      lastMs += 1;
      ms = lastMs;
      seq = randomSeq();
    } else {
      seq = lastSeq + 1;
    }
    lastSeq = seq;
  } else {
    // Earlier than the last issued millisecond: no ordering guarantee is possible, use fresh randomness.
    seq = randomSeq();
  }

  const tail = randomBytes(8);
  const bytes = Buffer.alloc(16);
  let remaining = ms;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
  bytes[6] = 0x70 | ((seq >> 8) & 0x0f);
  bytes[7] = seq & 0xff;
  tail.copy(bytes, 8);
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
