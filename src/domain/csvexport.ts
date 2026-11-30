import { notImplemented } from './stub';

/** Oracle `csvexport.HEADER`. */
export const HEADER: readonly string[] = [];

/** Oracle `csvexport.escape_cell`: formula-injection guard, prefixes an apostrophe to cells starting with = + - @ TAB CR. */
export function escapeCell(value: string): string {
  return notImplemented(`escapeCell(${value})`);
}

/** Oracle `csvexport.quote_cell`: RFC 4180 quoting. */
export function quoteCell(value: string): string {
  return notImplemented(`quoteCell(${value})`);
}

/** Oracle `csvexport.render_csv`: header plus rows, CRLF terminated. */
export function renderCsv(rows: ReadonlyArray<readonly string[]>): string {
  return notImplemented(`renderCsv(${rows.length})`);
}
