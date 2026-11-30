/** Language negotiation and localized texts (RN-14, oracle `i18n`). */
export const SUPPORTED = ['es', 'en'] as const;
export type Language = (typeof SUPPORTED)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

type Texts = Record<Language, string>;

const FIELD_MESSAGES: Record<string, Texts> = {
  required: { en: 'This field is required', es: 'Este campo es obligatorio' },
  unknown: { en: 'Unknown property', es: 'Propiedad desconocida' },
  type: { en: 'Wrong type', es: 'Tipo incorrecto' },
  format: { en: 'Invalid format', es: 'Formato no válido' },
  range: { en: 'Value out of range', es: 'Valor fuera de rango' },
  length: { en: 'Invalid length', es: 'Longitud no válida' },
  empty: { en: 'At least one property is required', es: 'Se requiere al menos una propiedad' },
  pattern: { en: 'Does not match the expected pattern', es: 'No coincide con el patrón esperado' },
  enum: { en: 'Value not allowed', es: 'Valor no permitido' },
  unique: { en: 'Items must be unique', es: 'Los elementos deben ser únicos' },
  invalid: { en: 'Invalid value', es: 'Valor no válido' },
  start_future: { en: 'start must be in the future', es: 'start debe estar en el futuro' },
  start_before_end: { en: 'start must be before end', es: 'start debe ser anterior a end' },
  venue_unknown: { en: 'Unknown venue', es: 'Sede desconocida' },
  timezone: { en: 'Unknown time zone', es: 'Zona horaria desconocida' },
  url_private: {
    en: 'URL resolves to a private or loopback address',
    es: 'La URL apunta a una dirección privada o local',
  },
};

const isSupported = (tag: string): tag is Language => (SUPPORTED as readonly string[]).includes(tag);

/** Oracle `i18n.negotiate`: first supported tag by q-value (ties keep header order); default `en`. */
export function negotiate(acceptLanguage: string | null | undefined): Language {
  if (!acceptLanguage) return DEFAULT_LANGUAGE;
  const ranked: Array<{ quality: number; index: number; tag: string }> = [];
  acceptLanguage.split(',').forEach((part, index) => {
    const pieces = part.trim().split(';');
    const tag = (pieces[0] ?? '').trim().toLowerCase();
    let quality = 1.0;
    for (const param of pieces.slice(1)) {
      const [name, value = ''] = param.trim().split('=', 2);
      if ((name ?? '').trim() === 'q') {
        // Python float(): the whole (trimmed) text must be a number.
        const parsed = value.trim() === '' ? Number.NaN : Number(value.trim());
        quality = Number.isNaN(parsed) ? 0.0 : parsed;
      }
    }
    if (tag && quality > 0) ranked.push({ quality, index, tag });
  });
  ranked.sort((a, b) => b.quality - a.quality || a.index - b.index);
  for (const { tag } of ranked) {
    const primary = tag.split('-')[0] ?? '';
    if (isSupported(primary)) return primary;
  }
  return DEFAULT_LANGUAGE;
}

/** Oracle `i18n.field_message`: localized message of a field error key (unknown key → `invalid`). */
export function fieldMessage(key: string, lang: string): string {
  const texts = FIELD_MESSAGES[key] ?? (FIELD_MESSAGES.invalid as Texts);
  return isSupported(lang) ? texts[lang] : texts[DEFAULT_LANGUAGE];
}
