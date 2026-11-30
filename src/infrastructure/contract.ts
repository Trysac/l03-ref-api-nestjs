import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020';
import { parse as parseYaml } from 'yaml';
import type { FieldError } from '../application/errors';
import type { Validator } from '../application/ports';
import { isRfc3339 } from '../domain/timeutil';

const CONTRACT_DIR = join(__dirname, '..', '..', 'resources', 'contract');

/** Oracle `contract.OPENAPI_PATH`: the pinned contract (ADR 0002). */
export const OPENAPI_PATH = join(CONTRACT_DIR, 'openapi.yaml');
const PROBLEMS_PATH = join(CONTRACT_DIR, 'problems.yaml');
const SEED_PATH = join(CONTRACT_DIR, 'seed-v1.json');

const cache = new Map<string, Record<string, unknown>>();
function load(path: string, parse: (text: string) => unknown): Record<string, unknown> {
  let value = cache.get(path);
  if (!value) {
    value = parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    cache.set(path, value);
  }
  return value;
}

/** Oracle `contract.openapi`: the parsed OpenAPI document. */
export function openapi(): Record<string, unknown> {
  return load(OPENAPI_PATH, (t) => parseYaml(t));
}

/** Oracle `contract.problems`: the parsed problem catalog. */
export function problems(): Record<string, unknown> {
  return load(PROBLEMS_PATH, (t) => parseYaml(t));
}

/** Oracle `contract.seed`: the parsed seed fixture. */
export function seed(): Record<string, unknown> {
  return load(SEED_PATH, (t) => JSON.parse(t));
}

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const NOT_PRINTABLE_ASCII = /[^!-~]/;
const URI_WITH_AUTHORITY = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]/;

/** Oracle `contract.is_uuid`. */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/** RFC 3986: ASCII without spaces or controls (an IRI is not a URI), with a scheme and a netloc. */
function isUri(value: string): boolean {
  return !NOT_PRINTABLE_ASCII.test(value) && URI_WITH_AUTHORITY.test(value);
}

const KEYWORD_TO_MESSAGE: Record<string, string> = {
  required: 'required',
  additionalProperties: 'unknown',
  type: 'type',
  format: 'format',
  minimum: 'range',
  maximum: 'range',
  minLength: 'length',
  maxLength: 'length',
  minItems: 'length',
  maxItems: 'length',
  minProperties: 'empty',
  pattern: 'pattern',
  enum: 'enum',
  const: 'enum',
  uniqueItems: 'unique',
};

const escapeToken = (token: string): string => token.replaceAll('~', '~0').replaceAll('/', '~1');
const COMPOSITE = new Set(['allOf', 'anyOf', 'oneOf', 'if', '$ref']);

function toFieldError(error: ErrorObject): FieldError {
  const params = error.params as Record<string, string>;
  let path = error.instancePath;
  if (error.keyword === 'required') path += `/${escapeToken(params.missingProperty as string)}`;
  else if (error.keyword === 'additionalProperties')
    path += `/${escapeToken(params.additionalProperty as string)}`;
  return { field: path, key: KEYWORD_TO_MESSAGE[error.keyword] ?? 'invalid' };
}

const sortKey = (e: ErrorObject): string => e.instancePath.split('/').slice(1).join('/');

/** Oracle `contract.SchemaValidator`: validates instances against `components.schemas` (Ajv 2020, ADR 0002). */
export class SchemaValidator implements Validator {
  private readonly ajv: Ajv2020;
  private readonly validators = new Map<string, ValidateFunction>();

  constructor() {
    this.ajv = new Ajv2020({ strict: false, allErrors: true, logger: false });
    this.ajv.addFormat('date-time', (v: string) => isRfc3339(v));
    this.ajv.addFormat('email', (v: string) => EMAIL_RE.test(v));
    this.ajv.addFormat('uuid', (v: string) => UUID_RE.test(v));
    this.ajv.addFormat('uri', (v: string) => isUri(v));
    // Any other format is ignored, as in the oracle (`FormatChecker(formats=())`).
    for (const name of [
      'uri-reference',
      'date',
      'time',
      'int32',
      'int64',
      'float',
      'double',
      'binary',
      'byte',
    ]) {
      this.ajv.addFormat(name, true);
    }
  }

  private validator(name: string): ValidateFunction {
    let fn = this.validators.get(name);
    if (!fn) {
      fn = this.ajv.compile({
        components: (openapi() as { components: unknown }).components,
        $ref: `#/components/schemas/${name}`,
      });
      this.validators.set(name, fn);
    }
    return fn;
  }

  errors(name: string, instance: unknown): FieldError[] {
    const fn = this.validator(name);
    if (fn(instance) || !fn.errors) return [];
    const concrete = fn.errors.filter((e) => !COMPOSITE.has(e.keyword));
    const used = concrete.length > 0 ? concrete : fn.errors;
    const sorted = [...used].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
    const unique = new Map<string, FieldError>();
    for (const e of sorted) {
      const fe = toFieldError(e);
      const key = `${fe.field}\u0000${fe.key}`;
      if (!unique.has(key)) unique.set(key, fe);
    }
    return [...unique.values()];
  }
}
