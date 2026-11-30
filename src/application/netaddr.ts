/** Address classification for the SSRF guard (oracle: Python `ipaddress` `is_global` / `is_multicast`). */
import { isIP } from 'node:net';

function parseV4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return bytes.every((b) => b >= 0 && b <= 255) ? bytes : null;
}

function parseV6(text: string): number[] | null {
  let head = text;
  let tail: number[] = [];
  const dot = text.lastIndexOf('.');
  if (dot >= 0) {
    const colon = text.lastIndexOf(':');
    const v4 = parseV4(text.slice(colon + 1));
    if (!v4) return null;
    tail = [((v4[0] as number) << 8) | (v4[1] as number), ((v4[2] as number) << 8) | (v4[3] as number)];
    head = text.slice(0, colon + 1);
    head = head.endsWith('::') ? head : head.slice(0, -1);
  }
  const groups = (s: string): number[] | null => {
    if (s === '') return [];
    const out = s.split(':').map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? Number.parseInt(g, 16) : Number.NaN));
    return out.some(Number.isNaN) ? null : out;
  };
  const halves = head.split('::');
  if (halves.length > 2) return null;
  const left = groups(halves[0] as string);
  if (!left) return null;
  if (halves.length === 1) {
    const all = [...left, ...tail];
    return all.length === 8 ? all : null;
  }
  const right = groups(halves[1] as string);
  if (!right) return null;
  const missing = 8 - left.length - right.length - tail.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right, ...tail];
}

function globalV4(b: number[]): boolean {
  const [a, c, d] = b as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // incl. multicast and 240/4
  if (a === 100 && c >= 64 && c <= 127) return false;
  if (a === 169 && c === 254) return false;
  if (a === 172 && c >= 16 && c <= 31) return false;
  if (a === 192 && c === 0 && (d === 0 || d === 2)) return false;
  if (a === 192 && c === 88 && d === 99) return false;
  if (a === 192 && c === 168) return false;
  if (a === 198 && (c === 18 || c === 19)) return false;
  if (a === 198 && c === 51 && d === 100) return false;
  if (a === 203 && c === 0 && d === 113) return false;
  return true;
}

/** True when the textual address is globally routable and not multicast; false for anything unparsable. */
export function isGlobalAddress(address: string): boolean {
  const text = address.split('%')[0] as string;
  const family = isIP(text);
  if (family === 4) return globalV4(parseV4(text) as number[]);
  if (family !== 6) return false;
  const h = parseV6(text);
  if (!h) return false;
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) {
    return globalV4([
      (h[6] as number) >> 8,
      (h[6] as number) & 255,
      (h[7] as number) >> 8,
      (h[7] as number) & 255,
    ]);
  }
  const h0 = h[0] as number;
  const h1 = h[1] as number;
  if ((h0 & 0xe000) !== 0x2000) return false;
  if (h0 === 0x2001 && (h1 < 0x200 || h1 === 0xdb8)) return false;
  if (h0 === 0x2002) return false;
  if (h0 === 0x3fff && h1 < 0x1000) return false;
  return true;
}

export const isIpLiteral = (host: string): boolean => isIP(host.split('%')[0] as string) !== 0;
