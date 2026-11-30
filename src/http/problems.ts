import type { ProblemError } from '../application/errors';
import type { Context } from '../application/ports';
import { fieldMessage, negotiate } from './i18n';

interface Entry {
  code: string;
  status: number | string;
  title: Record<string, string>;
}

/** Oracle `problems.ProblemCatalog`: RFC 9457 documents from `contract/problems.yaml`. */
export class ProblemCatalog {
  private readonly typeBase: string;
  private readonly entries = new Map<string, Entry>();

  constructor(catalog: Record<string, unknown>) {
    this.typeBase = String(catalog.typeBase);
    for (const entry of catalog.problems as Entry[]) this.entries.set(entry.code, entry);
  }

  status(code: string): number {
    return Number(this.entry(code).status);
  }

  render = (error: ProblemError, ctx: Context): Record<string, unknown> => {
    const lang = negotiate(ctx.header('accept-language'));
    const entry = this.entry(error.code);
    const body: Record<string, unknown> = {
      type: this.typeBase + error.code,
      title: entry.title[lang] ?? entry.title.en,
      status: Number(entry.status),
      code: error.code,
    };
    if (error.detail) body.detail = error.detail;
    if (ctx.path) body.instance = ctx.path;
    if (error.errors.length > 0) {
      body.errors = error.errors.map((e) => ({ field: e.field, message: fieldMessage(e.key, lang) }));
    }
    body.traceId = ctx.traceId;
    return body;
  };

  private entry(code: string): Entry {
    const entry = this.entries.get(code);
    if (!entry) throw new Error(`unknown problem code ${code}`);
    return entry;
  }
}
