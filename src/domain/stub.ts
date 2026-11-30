/** RED-phase marker: every stub body throws this until the GREEN phase implements it. */
export function notImplemented(what: string): never {
  throw new Error(`not implemented: ${what}`);
}
