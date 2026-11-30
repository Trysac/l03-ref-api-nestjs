import { randomBytes } from 'node:crypto';

let last = 0n;

/** Oracle `ids.new_id`: a UUIDv7 strictly greater than every id generated before it in this process. */
export function newId(): string {
  const candidate = BigInt(Date.now()) << 12n;
  last = candidate > last + 1n ? candidate : last + 1n;
  const millis = last >> 12n;
  const counter = last & 0xfffn;
  const rand = BigInt(`0x${randomBytes(8).toString('hex')}`) & ((1n << 62n) - 1n);
  const value = (millis << 80n) | (0x7n << 76n) | (counter << 64n) | (0b10n << 62n) | rand;
  const hex = value.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
