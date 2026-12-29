import { Controller, Get, Injectable, Module, Param } from '@nestjs/common';
import type { DocumentDto, DocumentList, MemberRef } from '@crm/contracts';
import type { File } from '@crm/db';
import { z } from 'zod';
import { RequirePermission } from '../../core/auth/access.decorators';
import type { Tx } from '../../core/db/prisma.service';
import { TenantDb } from '../../core/db/tenant-db';
import { ZodPipe } from '../../core/validation/zod.pipe';
import { CommunicationModule } from '../communication/communication.module';
import { EmailAccess } from '../communication/email-access';
import { CustomizationModule } from '../customization/customization.module';
import { LookupsService } from '../customization/lookups.service';
import { ProposalAccess } from '../proposals/proposal-access';
import { ProposalsModule } from '../proposals/proposals.module';
import { OpportunityAccess } from '../sales/opportunity-access';
import { SalesModule } from '../sales/sales.module';
import { CollaborationModule } from './collaboration.module';
import { FilesService } from './files.service';
import { RecordAccessResolver } from './record-access';
import { leadRef, opportunityRef, partyRef, type RecordRef } from './record-key';

/** Tope de la pestaña: más que esto se busca desde cada origen. */
const MAX_DOCUMENTS = 500;

type Source = DocumentDto['source'];

/**
 * Pestaña Documentos (E13): archivos del registro y de sus oportunidades, PDF de propuestas y
 * adjuntos de correos vinculados, en una sola lista. Cada documento aparece sólo si quien mira ve
 * su origen, y se descarga por ese origen para que valga el mismo control.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly records: RecordAccessResolver,
    private readonly files: FilesService,
    private readonly opportunities: OpportunityAccess,
    private readonly proposals: ProposalAccess,
    private readonly emails: EmailAccess,
    private readonly lookups: LookupsService,
  ) {}

  list(ref: RecordRef): Promise<DocumentList> {
    const ctx = this.records.current();
    return this.tenantDb.run(async (tx) => {
      await this.records.load(tx, ctx, ref);

      // Registros cuyo contenido entra: el propio y, para un cliente, sus oportunidades visibles.
      const names = new Map<string, Source>();
      const own = await this.nameOf(tx, ref);
      names.set(ref.id, own);
      const opportunityIds = ref.kind === 'opportunity' ? [ref.id] : [];
      if (ref.kind === 'party') {
        const opportunities = await tx.opportunity.findMany({
          where: { AND: [this.opportunities.where(ctx), { partyId: ref.id, deletedAt: null }] },
          select: { id: true, name: true },
        });
        for (const o of opportunities) {
          names.set(o.id, { type: 'opportunity', id: o.id, name: o.name });
          opportunityIds.push(o.id);
        }
      }
      const linkWhere =
        ref.kind === 'party'
          ? [{ partyId: ref.id }, ...opportunityIds.map((id) => ({ opportunityId: id }))]
          : ref.kind === 'lead'
            ? [{ leadId: ref.id }]
            : [{ opportunityId: ref.id }];

      const out: {
        file: File;
        source: Source;
        kind: DocumentDto['kind'];
        download: DocumentDto['download'];
      }[] = [];

      const linked = await tx.file.findMany({
        where: {
          AND: [
            this.files.visible(ctx),
            {
              deletedAt: null,
              scanStatus: { not: 'uploading' },
              links: { some: { OR: linkWhere } },
            },
          ],
        },
        include: { links: { select: { partyId: true, leadId: true, opportunityId: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: MAX_DOCUMENTS + 1,
      });
      for (const { links, ...file } of linked) {
        const link = links.find((l) => names.has(l.partyId ?? l.leadId ?? l.opportunityId ?? ''));
        const key = link && (link.partyId ?? link.leadId ?? link.opportunityId);
        out.push({
          file,
          kind: 'file',
          source: names.get(key ?? ref.id) ?? own,
          download: { via: 'file' },
        });
      }

      if (opportunityIds.length > 0) {
        const versions = await tx.proposalVersion.findMany({
          where: {
            pdfFileId: { not: null },
            proposal: {
              AND: [
                this.proposals.where(ctx),
                { opportunityId: { in: opportunityIds }, deletedAt: null },
              ],
            },
          },
          include: { pdfFile: true, proposal: { select: { id: true, number: true, title: true } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: MAX_DOCUMENTS + 1,
        });
        for (const v of versions) {
          if (!v.pdfFile || v.pdfFile.deletedAt) continue;
          out.push({
            file: v.pdfFile,
            kind: 'proposal_pdf',
            source: {
              type: 'proposal',
              id: v.proposal.id,
              name: `${v.proposal.number} · ${v.proposal.title}`,
            },
            download: { via: 'proposal', proposalId: v.proposal.id, versionId: v.id },
          });
        }
      }

      // Adjuntos: el contenido del correo exige `communication.view` sobre el hilo.
      const threads = await tx.emailThread.findMany({
        where: { AND: [this.emails.where(ctx), { links: { some: { OR: linkWhere } } }] },
        select: { id: true, subject: true },
        take: 1000,
      });
      if (threads.length > 0) {
        const attachments = await tx.emailAttachment.findMany({
          where: { message: { threadId: { in: threads.map((t) => t.id) } } },
          select: { fileId: true, message: { select: { threadId: true } } },
          take: MAX_DOCUMENTS + 1,
        });
        const subjects = new Map(threads.map((t) => [t.id, t.subject]));
        const files = new Map(
          (
            await tx.file.findMany({
              where: { id: { in: attachments.map((a) => a.fileId) }, deletedAt: null },
            })
          ).map((f) => [f.id, f]),
        );
        const seen = new Set<string>();
        for (const a of attachments) {
          const file = files.get(a.fileId);
          if (!file || seen.has(file.id)) continue;
          seen.add(file.id);
          const threadId = a.message.threadId;
          out.push({
            file,
            kind: 'email_attachment',
            source: { type: 'email', id: threadId, name: subjects.get(threadId) ?? '' },
            download: { via: 'email', threadId },
          });
        }
      }

      out.sort(
        (a, b) =>
          b.file.createdAt.getTime() - a.file.createdAt.getTime() ||
          (a.file.id < b.file.id ? -1 : 1),
      );
      const items = out.slice(0, MAX_DOCUMENTS);
      const uploaders = await this.lookups.memberRefs(
        tx,
        items.map((i) => i.file.uploadedBy),
      );
      return {
        truncated: out.length > MAX_DOCUMENTS,
        items: items.map(({ file, kind, source, download }): DocumentDto => ({
          id: file.id,
          kind,
          filename: file.filename,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          scanStatus: file.scanStatus,
          visibility: file.visibility,
          uploadedBy: (uploaders.get(file.uploadedBy) as MemberRef | undefined) ?? null,
          createdAt: file.createdAt.toISOString(),
          source,
          download,
        })),
      };
    });
  }

  private async nameOf(tx: Tx, ref: RecordRef): Promise<Source> {
    if (ref.kind === 'party') {
      const p = await tx.party.findUniqueOrThrow({
        where: { id: ref.id },
        select: { displayName: true },
      });
      return { type: 'customer', id: ref.id, name: p.displayName };
    }
    if (ref.kind === 'lead') {
      const l = await tx.lead.findUniqueOrThrow({
        where: { id: ref.id },
        select: { displayName: true },
      });
      return { type: 'lead', id: ref.id, name: l.displayName };
    }
    const o = await tx.opportunity.findUniqueOrThrow({
      where: { id: ref.id },
      select: { name: true },
    });
    return { type: 'opportunity', id: ref.id, name: o.name };
  }
}

const Id = new ZodPipe(z.string().uuid());

@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('customers/:id/documents')
  @RequirePermission('customers.view')
  customer(@Param('id', Id) id: string) {
    return this.documents.list(partyRef(id));
  }

  @Get('leads/:id/documents')
  @RequirePermission('leads.view')
  lead(@Param('id', Id) id: string) {
    return this.documents.list(leadRef(id));
  }

  @Get('opportunities/:id/documents')
  @RequirePermission('opportunities.view')
  opportunity(@Param('id', Id) id: string) {
    return this.documents.list(opportunityRef(id));
  }
}

/** Pestaña Documentos (E13). Aparte para no crear ciclos entre módulos. */
@Module({
  imports: [
    CollaborationModule,
    CommunicationModule,
    CustomizationModule,
    ProposalsModule,
    SalesModule,
  ],
  controllers: [DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
