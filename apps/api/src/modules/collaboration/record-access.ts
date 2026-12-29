import { Injectable } from '@nestjs/common';
import type { Tx } from '../../core/db/prisma.service';
import { AccessService, type AccessContext } from '../access/access.service';
import { PartyAccess } from '../customers/party-access';
import { LeadAccess } from '../leads/lead-access';
import { OpportunityAccess } from '../sales/opportunity-access';
import type { RecordLink, RecordRef } from './record-key';

/** Lo que el miembro puede hacer en los registros a los que está vinculada una nota o un archivo. */
export interface LinkAccess {
  edit: boolean;
  delete: boolean;
}

/** Acceso a notas, archivos y línea de tiempo a través de su registro: cliente, lead u oportunidad. */
@Injectable()
export class RecordAccessResolver {
  constructor(
    private readonly accessService: AccessService,
    private readonly parties: PartyAccess,
    private readonly leads: LeadAccess,
    private readonly opportunities: OpportunityAccess,
  ) {}

  current(): AccessContext {
    return this.parties.current();
  }

  /**
   * Documentos restringidos (E13, decidido el 2026-12-28): además de ver el registro, los ve quien
   * los subió y quien tiene el permiso especial `files.restricted`.
   */
  restrictedFiles(ctx: AccessContext): { all: true } | { uploadedBy: string } {
    return this.accessService.has(ctx, 'files.restricted')
      ? { all: true }
      : { uploadedBy: ctx.memberId };
  }

  /** Filtro de clientes visibles (registros relacionados de la línea de tiempo). */
  partyWhere(ctx: AccessContext) {
    return this.parties.where(ctx);
  }

  /** Carga el registro (o responde "no encontrado") y devuelve lo que se puede hacer en él. */
  async load(
    tx: Tx,
    ctx: AccessContext,
    ref: RecordRef,
    need: 'view' | 'edit' = 'view',
  ): Promise<LinkAccess> {
    if (ref.kind === 'party') {
      const { record } = await this.parties.load(
        tx,
        ctx,
        ref.id,
        need === 'edit' ? 'customers.edit' : 'customers.view',
      );
      return {
        edit: this.parties.allows(ctx, 'customers.edit', record),
        delete: this.parties.allows(ctx, 'customers.delete', record),
      };
    }
    if (ref.kind === 'opportunity') {
      const opportunity = await this.opportunities.load(
        tx,
        ctx,
        ref.id,
        need === 'edit' ? 'opportunities.edit' : 'opportunities.view',
      );
      const record = this.opportunities.record(opportunity);
      return {
        edit: this.opportunities.allows(ctx, 'opportunities.edit', record),
        delete: this.opportunities.allows(ctx, 'opportunities.delete', record),
      };
    }
    const lead = await this.leads.load(
      tx,
      ctx,
      ref.id,
      need === 'edit' ? 'leads.edit' : 'leads.view',
    );
    return {
      edit: this.leads.allows(ctx, 'leads.edit', lead),
      delete: this.leads.allows(ctx, 'leads.delete', lead),
    };
  }

  /** Los vinculados que el miembro ve, y el acceso más amplio que le dan. */
  async ofLinks(
    tx: Tx,
    ctx: AccessContext,
    links: RecordLink[],
  ): Promise<{ visible: RecordRef[]; can: LinkAccess }> {
    const ids = (key: keyof RecordLink) =>
      links.map((l) => l[key]).filter((id): id is string => id !== null);
    const can: LinkAccess = { edit: false, delete: false };
    const visible: RecordRef[] = [];
    const partyIds = ids('partyId');
    if (partyIds.length > 0) {
      const parties = await tx.party.findMany({
        where: { AND: [this.parties.where(ctx), { deletedAt: null, id: { in: partyIds } }] },
      });
      for (const party of parties) {
        const record = await this.parties.record(tx, ctx, party);
        can.edit ||= this.parties.allows(ctx, 'customers.edit', record);
        can.delete ||= this.parties.allows(ctx, 'customers.delete', record);
        visible.push({ kind: 'party', id: party.id });
      }
    }
    const leadIds = ids('leadId');
    if (leadIds.length > 0) {
      const leads = await tx.lead.findMany({
        where: { AND: [this.leads.where(ctx), { deletedAt: null, id: { in: leadIds } }] },
      });
      for (const lead of leads) {
        can.edit ||= this.leads.allows(ctx, 'leads.edit', lead);
        can.delete ||= this.leads.allows(ctx, 'leads.delete', lead);
        visible.push({ kind: 'lead', id: lead.id });
      }
    }
    const opportunityIds = ids('opportunityId');
    if (opportunityIds.length > 0) {
      const rows = await tx.opportunity.findMany({
        where: {
          AND: [this.opportunities.where(ctx), { deletedAt: null, id: { in: opportunityIds } }],
        },
      });
      for (const row of rows) {
        const record = this.opportunities.record(row);
        can.edit ||= this.opportunities.allows(ctx, 'opportunities.edit', record);
        can.delete ||= this.opportunities.allows(ctx, 'opportunities.delete', record);
        visible.push({ kind: 'opportunity', id: row.id });
      }
    }
    return { visible, can };
  }
}
