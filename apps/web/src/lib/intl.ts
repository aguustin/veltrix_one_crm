/** Nombres y listas regionales que ya provee la plataforma (Intl). */
const safe = (fn: () => string | undefined, fallback: string) => {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
};

export const currencyName = (code: string, locale: string): string => {
  const name = safe(() => new Intl.DisplayNames(locale, { type: 'currency' }).of(code), code);
  return name === code ? code : `${code} · ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
};

export const currencyOptions = (locale: string) =>
  Intl.supportedValuesOf('currency').map((code) => ({
    value: code,
    label: currencyName(code, locale),
  }));

const offset = (timeZone: string) =>
  safe(
    () =>
      new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
        .formatToParts(new Date())
        .find((p) => p.type === 'timeZoneName')?.value,
    '',
  );

export const timeZoneOptions = () =>
  Intl.supportedValuesOf('timeZone').map((tz) => ({
    value: tz,
    label: tz.replaceAll('_', ' '),
    hint: offset(tz),
  }));

/** Meses (1–12) y días ISO (1 = lunes) con su nombre. */
export const monthName = (month: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
    Date.UTC(2024, month - 1, 1),
  );
export const weekdayName = (isoDay: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
    Date.UTC(2024, 0, isoDay),
  );

/** Regiones que Intl nombra pero no son países ni territorios. */
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

export const countryName = (code: string, locale: string): string =>
  safe(() => new Intl.DisplayNames(locale, { type: 'region' }).of(code), code);

export const countryOptions = (locale: string) => {
  const names = new Intl.DisplayNames(locale, { type: 'region', fallback: 'none' });
  return LETTERS.flatMap((a) => LETTERS.map((b) => a + b))
    .flatMap((code) => {
      const label = NOT_COUNTRIES.has(code) ? undefined : names.of(code);
      // Los códigos retirados (BU, DD…) se normalizan a otro: se omiten.
      return label && new Intl.Locale(`und-${code}`).region === code
        ? [{ value: code, label, hint: code }]
        : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label, locale));
};
