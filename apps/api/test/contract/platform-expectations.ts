import { z } from 'zod';

/**
 * Expectativas del CRM sobre la plataforma (pruebas de contrato orientadas al consumidor,
 * docs/integracion-plataforma.md §7). Son las formas CONCEPTUALES de C02–C04: el adaptador real
 * (`Veltrix*`) deberá cumplirlas o se ajustará el mapeo en el adaptador, no en el dominio.
 */
export const PlatformOrganizationExpectation = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(['active', 'suspended', 'deleted']),
  locale: z.string().optional(),
  timezone: z.string().optional(),
});

export const PlatformMemberExpectation = z.object({
  userId: z.string().min(1),
  displayName: z.string(),
  email: z.string().email(),
  avatarUrl: z.string().url().optional(),
  locale: z.string().optional(),
  timezone: z.string().optional(),
  status: z.enum(['active', 'deactivated']),
  platformRoles: z.array(z.string()),
  crmAccess: z.boolean(),
});

export const EntitlementsExpectation = z.object({
  enabled: z.boolean(),
  plan: z.string().nullable(),
  features: z.array(z.string()),
  limits: z.record(z.number()),
});

export const MembersPageExpectation = z.object({
  items: z.array(PlatformMemberExpectation),
  nextCursor: z.string().nullable(),
});
