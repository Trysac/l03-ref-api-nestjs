/** RFC 6902 JSON Patch between two JSON representations (RN-12). */

export interface PatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

const escapeToken = (token: string): string => token.replaceAll('~', '~0').replaceAll('/', '~1');
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || typeof a !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function diff(before: unknown, after: unknown, path = ''): PatchOp[] {
  if (isObject(before) && isObject(after)) {
    const ops: PatchOp[] = [];
    for (const key of Object.keys(before)) {
      if (!(key in after)) ops.push({ op: 'remove', path: `${path}/${escapeToken(key)}` });
    }
    for (const [key, value] of Object.entries(after)) {
      const child = `${path}/${escapeToken(key)}`;
      if (key in before) ops.push(...diff(before[key], value, child));
      else ops.push({ op: 'add', path: child, value });
    }
    return ops;
  }
  if (same(before, after)) return [];
  return [{ op: 'replace', path, value: after }];
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export function apply(doc: unknown, patch: ReadonlyArray<PatchOp>): Record<string, unknown> {
  let current: unknown = clone(doc);
  for (const op of patch) {
    if (op.path === '') {
      current = op.op === 'remove' ? null : clone(op.value);
      continue;
    }
    const tokens = op.path
      .split('/')
      .slice(1)
      .map((t) => t.replaceAll('~1', '/').replaceAll('~0', '~'));
    let target = current as Record<string, unknown>;
    for (const token of tokens.slice(0, -1)) target = target[token] as Record<string, unknown>;
    const last = tokens[tokens.length - 1] as string;
    if (op.op === 'remove') delete target[last];
    else target[last] = clone(op.value);
  }
  return current as Record<string, unknown>;
}

export function creationPatch(doc: unknown): PatchOp[] {
  return [{ op: 'add', path: '', value: doc }];
}

export function removalPatch(): PatchOp[] {
  return [{ op: 'remove', path: '' }];
}
