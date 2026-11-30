import { notImplemented } from '../domain/stub';

/** Oracle `i18n.negotiate`: `es` or `en` from an Accept-Language header (default `en`). */
export function negotiate(acceptLanguage: string | null | undefined): 'es' | 'en' {
  return notImplemented(`negotiate(${acceptLanguage})`);
}

/** Oracle `i18n.field_message`: localized message of a field error key. */
export function fieldMessage(key: string, lang: string): string {
  return notImplemented(`fieldMessage(${key}, ${lang})`);
}
