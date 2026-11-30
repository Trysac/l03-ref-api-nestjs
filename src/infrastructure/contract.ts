import { join } from 'node:path';
import type { FieldError } from '../application/errors';
import type { Validator } from '../application/ports';
import { notImplemented } from '../domain/stub';

/** Oracle `contract.OPENAPI_PATH`: the pinned contract (ADR 0002). */
export const OPENAPI_PATH = join(__dirname, '..', '..', 'resources', 'contract', 'openapi.yaml');

/** Oracle `contract.openapi`: the parsed OpenAPI document. */
export function openapi(): Record<string, unknown> {
  return notImplemented('openapi');
}

/** Oracle `contract.problems`: the parsed problem catalog. */
export function problems(): Record<string, unknown> {
  return notImplemented('problems');
}

/** Oracle `contract.seed`: the parsed seed fixture. */
export function seed(): Record<string, unknown> {
  return notImplemented('seed');
}

/** Oracle `contract.is_uuid`. */
export function isUuid(value: string): boolean {
  return notImplemented(`isUuid(${value})`);
}

/** Oracle `contract.SchemaValidator`: validates instances against `components.schemas` (Ajv 2020, ADR 0002). */
export class SchemaValidator implements Validator {
  errors(name: string, instance: unknown): FieldError[] {
    return notImplemented(`SchemaValidator.errors(${name}, ${typeof instance})`);
  }
}
