import { Injectable } from '@nestjs/common';
import {
  ComposeEmailSchema,
  CreateActivitySchema,
  DealType,
  type AutomationAction,
  type SequenceEntity,
  type TemplateContext,
} from '@crm/contracts';
import { localDate, startOfDay } from '@crm/shared';
import type { Tx } from '../../core/db/prisma.service';
import { AccessService, type AccessContext } from '../access/access.service';
import { ActivitiesService } from '../activities/activities.service';
import { EmailsService } from '../communication/emails.service';
import { TemplatesService } from '../communication/templates.service';
import { CustomersService } from '../customers/customers.service';
import { LeadsService } from '../leads/leads.service';
import { RenewalsService } from '../lifecycle/renewals.service';
import { ServicesService } from '../lifecycle/services.service';
import { Notifier } from '../notifications/notifier';
import { OpportunitiesService } from '../sales/opportunities.service';
import type { RecordInfo } from './automation-records';
import { PoolsService } from './pools.service';
import { SequenceEnrollments } from './sequence-enrollments';

/** Con qué y sobre qué corre un paso. */
export interface StepEnv {
  ruleId: string | null;
  /** Creador de la regla o de la secuencia: con su autoridad corren las acciones. */
  ownerId: string;
  record: RecordInfo;
  /** Identifica el paso (avisos sin duplicar). */
  key: string;
  timezone: string;
  now: Date;
}

export interface StepOutcome {
  status: 'succeeded' | 'skipped';
  result: Record<string, unknown>;
}

const done = (result: Record<string, unknown> = {}): StepOutcome => ({
  status: 'succeeded',
  result,
});
const skip = (reason: string): StepOutcome => ({ status: 'skipped', result: { reason } });

/** Entidad de secuencias que corresponde al registro (una empresa no se inscribe). */
export function sequenceEntityOf(record: RecordInfo): SequenceEntity | null {
  if (record.entityType === 'lead') return 'lead';
  if (record.entityType === 'opportunity') return 'opportunity';
  if (record.entityType === 'party' && record.personId) return 'person';
  return null;
}

/**
 * Catálogo cerrado de acciones (E11). Cada una pasa por el servicio del módulo dueño del dato,
 * con sus validaciones, auditoría, historial y eventos: una automatización no escribe por fuera.
 */
@Injectable()
export class AutomationActions {
  constructor(
    private readonly access: AccessService,
    private readonly activities: ActivitiesService,
    private readonly leads: LeadsService,
    private readonly customers: CustomersService,
    private readonly opportunities: OpportunitiesService,
    private readonly services: ServicesService,
    private readonly renewals: RenewalsService,
    private readonly emails: EmailsService,
    private readonly templates: TemplatesService,
    private readonly notifier: Notifier,
    private readonly pools: PoolsService,
    private readonly enrollments: SequenceEnrollments,
  ) {}

  async execute(tx: Tx, action: AutomationAction, env: StepEnv): Promise<StepOutcome> {
    const { record } = env;
    const ctx = await this.access.automation(tx, env.ownerId);
    switch (action.type) {
      case 'create_task':
        return this.createTask(tx, ctx, env, {
          subject: action.subject,
          dueInDays: action.dueInDays,
          priority: action.priority,
          ownerId:
            action.assignee === 'member' && action.memberId ? action.memberId : record.ownerId,
        });

      case 'assign_owner': {
        let ownerId: string | null = null;
        if (action.mode === 'member') ownerId = action.memberId ?? null;
        if (action.mode === 'pool' && action.poolId) {
          ownerId = await this.pools.next(tx, action.poolId);
          if (!ownerId) return skip('pool_empty');
        }
        if (action.mode === 'customer_owner') {
          if (!record.partyId || record.entityType === 'party') return skip('no_customer');
          const party = await tx.party.findFirst({
            where: { id: record.partyId },
            select: { ownerId: true },
          });
          ownerId = party?.ownerId ?? null;
        }
        if (!ownerId) return skip('no_owner');
        if (ownerId === record.ownerId) {
          return {
            status: 'skipped',
            result: { reason: 'same_owner', ownerId, poolId: action.poolId ?? null },
          };
        }
        await this.assign(tx, ctx, record, ownerId);
        return done({ ownerId, previousOwnerId: record.ownerId, poolId: action.poolId ?? null });
      }

      case 'set_field':
        await this.setField(tx, ctx, record, action.field, action.value);
        return done({ field: action.field, value: action.value });

      case 'add_tag':
      case 'remove_tag': {
        const add = action.type === 'add_tag' ? [action.tagId] : [];
        const remove = action.type === 'remove_tag' ? [action.tagId] : [];
        if (record.entityType === 'lead') await this.leads.setTags(tx, ctx, record.id, add, remove);
        if (record.entityType === 'party')
          await this.customers.setTags(tx, ctx, record.id, add, remove);
        if (record.entityType === 'opportunity') {
          await this.opportunities.setTags(tx, ctx, record.id, add, remove);
        }
        return done({ tagId: action.tagId });
      }

      case 'notify': {
        const recipients = await this.recipients(tx, record, action);
        const sent = await this.notify(tx, env, recipients, action.message);
        return sent > 0 ? done({ recipients: sent }) : skip('no_recipients');
      }

      case 'send_email':
        return this.sendEmail(tx, env, action.templateId);

      case 'enroll_sequence': {
        const entity = sequenceEntityOf(record);
        if (!entity) return skip('not_enrollable');
        const id = await this.enrollments.enrollIn(tx, {
          sequenceId: action.sequenceId,
          entity,
          recordId: record.id,
          ruleId: env.ruleId,
        });
        return id ? done({ enrollmentId: id }) : skip('already_enrolled');
      }

      case 'unenroll_sequence': {
        const entity = sequenceEntityOf(record);
        if (!entity) return skip('not_enrollable');
        const n = await this.enrollments.exitIn(tx, entity, record.id, 'rule', action.sequenceId);
        return n > 0 ? done({ exited: n }) : skip('not_enrolled');
      }

      case 'start_renewal': {
        if (record.entityType !== 'service') return skip('not_service');
        const renewal = await tx.renewal.findFirst({
          where: { contractedServiceId: record.id, status: 'upcoming' },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (!renewal) return skip('no_renewal');
        await this.renewals.startIn(tx, ctx, renewal.id);
        return done({ renewalId: renewal.id });
      }
    }
  }

  // ── Compartidas con las secuencias ────────────────────────────
  async createTask(
    tx: Tx,
    ctx: AccessContext,
    env: StepEnv,
    task: {
      subject: string;
      dueInDays: number;
      priority: 'low' | 'normal' | 'high';
      ownerId: string;
    },
  ): Promise<StepOutcome> {
    const { record } = env;
    const due = startOfDay(localDate(env.now, env.timezone), env.timezone, task.dueInDays);
    const input = CreateActivitySchema.parse({
      type: 'task',
      subject: task.subject,
      priority: task.priority,
      at: due.toISOString(),
      allDay: true,
      timezone: env.timezone,
      ownerId: task.ownerId,
      ...(record.entityType === 'lead' ? { leadIds: [record.id] } : {}),
      ...(record.entityType === 'opportunity' ? { opportunityIds: [record.id] } : {}),
      ...(record.entityType !== 'lead' && record.entityType !== 'opportunity' && record.partyId
        ? { customerIds: [record.partyId] }
        : {}),
    });
    const id = await this.activities.createIn(tx, ctx, input);
    return done({ activityId: id });
  }

  /** Sale a nombre del responsable del registro, a su contacto principal (decisión 2026-12-23). */
  async sendEmail(tx: Tx, env: StepEnv, templateId: string): Promise<StepOutcome> {
    const { record } = env;
    if (!record.email) return skip('no_email');
    const sender = await this.access.automation(tx, record.ownerId);
    const context: TemplateContext =
      record.entityType === 'lead'
        ? { leadId: record.id }
        : record.entityType === 'opportunity'
          ? { opportunityId: record.id, ...(record.personId ? { personId: record.personId } : {}) }
          : { customerId: record.partyId ?? record.id };
    const rendered = await this.templates.renderIn(tx, sender, { templateId, context });
    const links =
      record.entityType === 'lead'
        ? { leadIds: [record.id] }
        : record.entityType === 'opportunity'
          ? { opportunityIds: [record.id] }
          : { customerIds: [record.partyId ?? record.id] };
    const thread = await this.emails.composeIn(
      tx,
      sender,
      ComposeEmailSchema.parse({
        to: [record.email],
        subject: rendered.subject || '—',
        body: rendered.body,
        templateId,
        links,
      }),
    );
    return done({ threadId: thread.id, to: record.email, senderId: record.ownerId });
  }

  async notify(tx: Tx, env: StepEnv, recipients: string[], message: string): Promise<number> {
    const { record } = env;
    const link =
      record.entityType === 'lead'
        ? { leadId: record.id }
        : record.entityType === 'party'
          ? { partyId: record.id }
          : record.entityType === 'opportunity'
            ? { opportunityId: record.id }
            : { serviceId: record.id };
    let sent = 0;
    for (const recipientId of recipients) {
      const ok = await this.notifier.notify(tx, {
        type: 'automation_notice',
        titleKey: 'automation_notice',
        recipientId,
        params: { message },
        ...link,
        dedupeKey: `automation:${env.key}:${recipientId}`,
      });
      if (ok) sent++;
    }
    return sent;
  }

  // ── Internas ─────────────────────────────────────────────────
  private async recipients(
    tx: Tx,
    record: RecordInfo,
    action: Extract<AutomationAction, { type: 'notify' }>,
  ): Promise<string[]> {
    if (action.to === 'owner') return [record.ownerId];
    if (action.to === 'member') return action.memberId ? [action.memberId] : [];
    const members = await tx.member.findMany({
      where: { roleId: action.roleId ?? '', status: 'active' },
      select: { id: true },
      take: 200,
    });
    return members.map((m) => m.id);
  }

  private async assign(tx: Tx, ctx: AccessContext, record: RecordInfo, ownerId: string) {
    switch (record.entityType) {
      case 'lead':
        return this.leads.assign(tx, ctx, record.id, { ownerId });
      case 'party':
        return this.customers.assign(tx, ctx, record.id, { ownerId });
      case 'opportunity':
        return this.opportunities.assign(tx, ctx, record.id, { ownerId });
      case 'service':
        return this.services.updateIn(tx, ctx, record.id, { ownerId });
    }
  }

  private async setField(
    tx: Tx,
    ctx: AccessContext,
    record: RecordInfo,
    field: string,
    value: string | number | boolean | null,
  ): Promise<void> {
    const id = record.id;
    if (field.startsWith('cf:')) {
      const customFields = { [field.slice(3)]: value };
      if (record.entityType === 'lead') return this.leads.updateIn(tx, ctx, id, { customFields });
      if (record.entityType === 'party')
        return this.customers.updateIn(tx, ctx, id, { customFields });
      if (record.entityType === 'opportunity') {
        return this.opportunities.updateIn(tx, ctx, id, { customFields });
      }
      return;
    }
    const text = typeof value === 'string' ? value : null;
    if (record.entityType === 'lead') {
      if (field === 'statusId' && text) return this.leads.changeStatus(tx, ctx, id, text);
      if (field === 'sourceId') return this.leads.updateIn(tx, ctx, id, { sourceId: text });
    }
    if (record.entityType === 'party' && (field === 'industryId' || field === 'segmentId')) {
      return this.customers.updateIn(tx, ctx, id, { [field]: text });
    }
    if (record.entityType === 'opportunity') {
      if (field === 'stageId' && text) return this.opportunities.toStage(tx, ctx, id, text);
      if (field === 'sourceId') return this.opportunities.updateIn(tx, ctx, id, { sourceId: text });
      if (field === 'dealType' && text) {
        return this.opportunities.updateIn(tx, ctx, id, {
          dealType: DealType.parse(text),
        });
      }
    }
    throw new Error(`set_field ${field} not supported for ${record.entityType}`);
  }
}
