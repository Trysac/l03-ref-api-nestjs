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

export function notFound(): ProblemError {
  return new ProblemError('not-found');
}

export function forbidden(): ProblemError {
  return new ProblemError('forbidden');
}

/** A single-field `validation-failed`. */
export function invalid(field: string, key: string): ProblemError {
  return new ProblemError('validation-failed', null, [{ field, key }]);
}

/** A single-parameter `malformed-request`. */
export function malformed(param: string, key = 'invalid'): ProblemError {
  return new ProblemError('malformed-request', null, [{ field: param, key }]);
}
