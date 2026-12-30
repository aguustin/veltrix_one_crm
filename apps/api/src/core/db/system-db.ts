import { Injectable } from '@nestjs/common';
import type { OrganizationStatus } from '@crm/db';
import { PrismaService } from './prisma.service';

export interface ClaimedEvent {
  id: string;
  occurredAt: Date;
  organizationId: string;
  eventType: string;
}

/**
 * Acceso de sistema entre organizaciones. Sólo a través de funciones SECURITY DEFINER acotadas
 * (dueño `crm_system`) y de tablas de sistema sin datos de negocio. Nunca lee datos de negocio.
 */
@Injectable()
export class SystemDb {
  constructor(private readonly prisma: PrismaService) {}

  get platformEventReceipts() {
    return this.prisma.client.platformEventReceipt;
  }

  async resolveOrganization(
    platformOrgId: string,
  ): Promise<{ id: string; status: OrganizationStatus } | null> {
    const rows = await this.prisma.client.$queryRaw<{ id: string; status: OrganizationStatus }[]>`
      SELECT id, status FROM app_resolve_organization(${platformOrgId})`;
    return rows[0] ?? null;
  }

  async listOrganizations(): Promise<
    { id: string; platformOrgId: string; status: OrganizationStatus }[]
  > {
    return this.prisma.client.$queryRaw`
      SELECT id, platform_org_id AS "platformOrgId", status FROM app_list_organizations()`;
  }

  /** E19: borra el uso agregado anterior a `before` (retención). */
  async purgeUsage(before: Date): Promise<number> {
    const rows = await this.prisma.client.$queryRaw<{ n: bigint }[]>`
      SELECT app_purge_usage(${before}::date) AS n`;
    return Number(rows[0]?.n ?? 0);
  }

  /** Organizaciones activas con trabajo vencido de ese tipo. */
  async organizationsWithDueWork(
    kind: 'reminders' | 'overdue' | 'deliveries' | 'snoozes' | 'digests',
    now: Date,
  ): Promise<string[]> {
    const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
      SELECT organization_id AS id FROM app_organizations_with_due_work(${kind}, ${now})`;
    return rows.map((r) => r.id);
  }

  /** E10: envíos de correo pendientes (`sends`) o seguimientos por vencer (`follow_ups`). */
  async organizationsWithEmailWork(kind: 'sends' | 'follow_ups', now: Date): Promise<string[]> {
    const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
      SELECT organization_id AS id FROM app_organizations_with_email_work(${kind}, ${now})`;
    return rows.map((r) => r.id);
  }

  /** E11: organizaciones con pasos con demora, inscripciones o reglas por fecha/programación. */
  async organizationsWithAutomationWork(
    kind: 'steps' | 'sequences' | 'timed',
    now: Date,
  ): Promise<string[]> {
    const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
      SELECT organization_id AS id FROM app_organizations_with_automation_work(${kind}, ${now})`;
    return rows.map((r) => r.id);
  }

  /**
   * E10: organización de lo que llega de afuera (correo recibido, aperturas, clics), por el token de
   * una dirección de recepción o por el id de un mensaje. null si no existe o no está activa.
   */
  async resolveMailOrganization(ref: {
    token?: string;
    messageId?: string;
  }): Promise<string | null> {
    const rows = await this.prisma.client.$queryRaw<{ id: string | null }[]>`
      SELECT app_resolve_mail_org(${ref.token ?? null}, ${ref.messageId ?? null}::uuid) AS id`;
    return rows[0]?.id ?? null;
  }

  /** E16: organización dueña de un número de WhatsApp (phone_number_id de Meta), si está activa. */
  async resolveWhatsAppOrganization(phoneNumberId: string): Promise<string | null> {
    const rows = await this.prisma.client.$queryRaw<{ id: string | null }[]>`
      SELECT app_resolve_whatsapp_number(${phoneNumberId}) AS id`;
    return rows[0]?.id ?? null;
  }

  async claimOutbox(limit: number, leaseSeconds: number): Promise<ClaimedEvent[]> {
    return this.prisma.client.$queryRaw`
      SELECT id, occurred_at AS "occurredAt", organization_id AS "organizationId", event_type AS "eventType"
        FROM app_outbox_claim(${limit}::int, ${leaseSeconds}::int)`;
  }

  async organizationsWithExpiredExports(now: Date): Promise<string[]> {
    const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
      SELECT id FROM app_organizations_with_expired_exports(${now})`;
    return rows.map((r) => r.id);
  }

  /** D12: borra un lote de auditoría de más de 2 años (todas las organizaciones). */
  async purgeAudit(limit: number): Promise<number> {
    const rows = await this.prisma.client.$queryRaw<{ n: number }[]>`
      SELECT app_purge_audit(${limit}::int) AS n`;
    return rows[0]?.n ?? 0;
  }

  async markDispatched(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.prisma.client.$queryRaw<{ n: number }[]>`
      SELECT app_outbox_mark_dispatched(${ids}::uuid[]) AS n`;
    return rows[0]?.n ?? 0;
  }

  async ping(): Promise<void> {
    await this.prisma.client.$queryRaw`SELECT 1`;
  }
}
