/** Attendee CSV export (spec 3.7): formula-injection guard plus RFC 4180 quoting. */

export const HEADER: readonly string[] = [
  'bookingId',
  'displayName',
  'email',
  'seats',
  'status',
  'createdAt',
  'checkedInAt',
];

const DANGEROUS = ['=', '+', '-', '@', '\t', '\r'];

/** Prefixes an apostrophe to cells a spreadsheet would read as a formula. */
export function escapeCell(value: string): string {
  return value !== '' && DANGEROUS.includes(value[0] as string) ? `'${value}` : value;
}

/** RFC 4180 quoting. */
export function quoteCell(value: string): string {
  if (/[,"\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

/** Header plus rows, CRLF terminated. */
export function renderCsv(rows: ReadonlyArray<readonly string[]>): string {
  const lines = [
    HEADER.join(','),
    ...rows.map((row) => row.map((cell) => quoteCell(escapeCell(cell))).join(',')),
  ];
  return `${lines.join('\r\n')}\r\n`;
}
