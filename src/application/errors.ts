import { notImplemented } from '../domain/stub';

/** Application errors mapped 1:1 to problem codes of `resources/contract/problems.yaml` (oracle: `application.errors`). */

/** Oracle `FieldError`: one field error; `key` selects the localized message (RN-14). */
export interface FieldError {
  field: string;
  key: string;
}

/** Oracle `ProblemError`: raised by use cases; the HTTP adapter renders it as `application/problem+json`. */
export class ProblemError extends Error {
  constructor(
    readonly code: string,
    readonly detail: string | null = null,
    readonly errors: FieldError[] = [],
    readonly headers: Record<string, string> = {},
  ) {
    super(code);
  }
}

/** Oracle `not_found`. */
export function notFound(): ProblemError {
  return notImplemented('notFound');
}

/** Oracle `forbidden`. */
export function forbidden(): ProblemError {
  return notImplemented('forbidden');
}

/** Oracle `invalid`: a single-field `validation-failed`. */
export function invalid(field: string, key: string): ProblemError {
  return notImplemented(`invalid(${field}, ${key})`);
}
