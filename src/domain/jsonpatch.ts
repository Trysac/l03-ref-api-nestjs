import { notImplemented } from './stub';

export interface PatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

/** Oracle `jsonpatch.diff`: RFC 6902 patch from `before` to `after`. */
export function diff(before: unknown, after: unknown): PatchOp[] {
  return notImplemented(`diff(${typeof before}, ${typeof after})`);
}

/** Oracle `jsonpatch.apply`: applies a patch to a document (whole-document add/remove at path ""). */
export function apply(doc: unknown, patch: ReadonlyArray<PatchOp>): Record<string, unknown> {
  return notImplemented(`apply(${typeof doc}, ${patch.length})`);
}

/** Oracle `jsonpatch.creation_patch`. */
export function creationPatch(doc: unknown): PatchOp[] {
  return notImplemented(`creationPatch(${typeof doc})`);
}

/** Oracle `jsonpatch.removal_patch`. */
export function removalPatch(): PatchOp[] {
  return notImplemented('removalPatch');
}
