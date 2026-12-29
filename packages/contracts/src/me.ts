import { z } from 'zod';

export const ThemePreference = z.enum(['light', 'dark', 'system']);
export const DensityPreference = z.enum(['comfortable', 'compact']);
export const SupportedLocale = z.enum(['es', 'en']);
/** E13: configuraciones regionales de fechas y números (docs/arquitectura.md §19). */
export const FORMAT_LOCALES = [
  'es-AR',
  'es-CL',
  'es-CO',
  'es-ES',
  'es-MX',
  'es-PE',
  'es-UY',
  'es-US',
  'en-US',
  'en-GB',
  'en-CA',
  'en-AU',
  'en-IE',
] as const;
export const FormatLocale = z.enum(FORMAT_LOCALES);

export const PreferencesSchema = z.object({
  theme: ThemePreference,
  density: DensityPreference,
  /** null = usar el idioma del directorio de la plataforma o el de la organización. */
  locale: SupportedLocale.nullable(),
  /** IANA, p. ej. "America/Argentina/Buenos_Aires". null = usar el del directorio u organización. */
  timezone: z.string().min(1).max(64).nullable(),
  /** E13: formato de fechas y números. null = el del idioma de la organización o el del idioma. */
  formatLocale: FormatLocale.nullable(),
  version: z.number().int(),
});

export const UpdatePreferencesSchema = z
  .object({
    theme: ThemePreference.optional(),
    density: DensityPreference.optional(),
    locale: SupportedLocale.nullable().optional(),
    timezone: z.string().min(1).max(64).nullable().optional(),
    formatLocale: FormatLocale.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

export const MeResponseSchema = z.object({
  member: z.object({
    id: z.string().uuid(),
    platformUserId: z.string(),
    displayName: z.string(),
    email: z.string(),
    avatarUrl: z.string().nullable(),
    platformRoles: z.array(z.string()),
    status: z.enum(['active', 'deactivated', 'no_crm_access']),
  }),
  organization: z.object({
    id: z.string().uuid(),
    platformOrgId: z.string(),
    name: z.string(),
    defaultLocale: z.string(),
    timezone: z.string(),
    baseCurrency: z.string().nullable(),
    /** ISO-8601: 1 = lunes … 7 = domingo. */
    weekStart: z.number().int(),
    /** S09: los trimestres siguen el año fiscal. */
    fiscalYearStartMonth: z.number().int().min(1).max(12),
    /** Datos de demostración cargados (banner de modo demostración). */
    demoData: z.boolean(),
  }),
  preferences: PreferencesSchema,
  /** Valores efectivos ya resueltos (preferencia → directorio → organización). */
  effective: z.object({
    locale: SupportedLocale,
    timezone: z.string(),
    /** Etiqueta regional con la que se formatean fechas, números e importes. */
    formatLocale: z.string(),
  }),
  entitlements: z.object({
    plan: z.string().nullable(),
    features: z.array(z.string()),
  }),
});

export type Preferences = z.infer<typeof PreferencesSchema>;
export type UpdatePreferences = z.infer<typeof UpdatePreferencesSchema>;
export type MeResponse = z.infer<typeof MeResponseSchema>;
