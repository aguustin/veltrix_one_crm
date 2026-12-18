import { Injectable } from '@nestjs/common';
import { ErrorCode, type ApprovalReason, type ProposalLineType } from '@crm/contracts';
import type { ApprovalRule, Proposal } from '@crm/db';
import {
  approvalReasons,
  decimalGt,
  type ApprovalConditions,
  type ApprovalFacts,
  type Totals,
} from '@crm/shared/commerce';
import type { Tx } from '../../core/db/prisma.service';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from '../access/access.service';

export interface RequiredRule {
  rule: ApprovalRule;
  reasons: ApprovalReason[];
}

export interface FactLine {
  lineType: ProposalLineType;
  /** Máximo sin aprobación de sus reglas de descuento; null si no hay. */
  maxWithoutApprovalPct: string | null;
}

/** Hechos de una versión que evalúan las reglas de aprobación (F04 paso 3). */
export function approvalFacts(
  lines: FactLine[],
  totals: Totals,
  totalBase: string | null,
  canExceedDiscount: boolean,
): ApprovalFacts {
  let maxLine = '0.00';
  let aboveRuleMax = false;
  lines.forEach((l, i) => {
    if (l.lineType === 'bundle_component') return;
    const pct = totals.lines[i]?.discountPct ?? '0.00';
    if (decimalGt(pct, maxLine)) maxLine = pct;
    if (l.maxWithoutApprovalPct !== null && decimalGt(pct, l.maxWithoutApprovalPct)) {
      aboveRuleMax = true;
    }
  });
  return {
    maxLineDiscountPct: maxLine,
    globalDiscountPct: totals.globalDiscountPct,
    totalBase,
    hasCustomLines: lines.some((l) => l.lineType === 'custom'),
    discountAboveRuleMax: aboveRuleMax && !canExceedDiscount,
  };
}

/** Reglas de aprobación y aprobadores. */
@Injectable()
export class Approvals {
  constructor(private readonly access: AccessService) {}

  async rules(tx: Tx): Promise<ApprovalRule[]> {
    return tx.approvalRule.findMany({
      where: { isActive: true },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
  }

  /** Reglas que alcanzan a la versión, en orden: cada una es un paso. */
  required(rules: ApprovalRule[], facts: ApprovalFacts): RequiredRule[] {
    return rules.flatMap((rule) => {
      const reasons = approvalReasons(rule.conditions as ApprovalConditions, facts);
      return reasons.length > 0 ? [{ rule, reasons }] : [];
    });
  }

  /**
   * Aprobadores de una regla: activos, con `proposals.approve` y distintos de quien solicita y del
   * responsable de la propuesta. Sin ninguno, la solicitud no se puede hacer.
   */
  async approvers(
    tx: Tx,
    rule: ApprovalRule,
    proposal: Proposal,
    requester: string,
  ): Promise<string[]> {
    let candidates: string[] = [];
    switch (rule.approverType) {
      case 'member':
        candidates = rule.approverRef ? [rule.approverRef] : [];
        break;
      case 'role':
        candidates = (
          await tx.member.findMany({
            where: { roleId: rule.approverRef, status: 'active' },
            select: { id: true },
          })
        ).map((m) => m.id);
        break;
      case 'team_supervisor':
        candidates = proposal.teamId ? await this.supervisors(tx, [proposal.teamId]) : [];
        break;
      case 'owner_supervisor': {
        const teams = await tx.teamMembership.findMany({
          where: { memberId: proposal.ownerId, team: { isActive: true } },
          select: { teamId: true },
        });
        candidates = await this.supervisors(
          tx,
          teams.map((t) => t.teamId),
        );
        break;
      }
    }
    const out: string[] = [];
    for (const id of [...new Set(candidates)].sort()) {
      if (id === requester || id === proposal.ownerId) continue;
      const member = await tx.member.findFirst({
        where: { id, status: 'active' },
        select: { id: true },
      });
      if (!member) continue;
      const ctx = await this.access.load(tx, id);
      if (this.access.has(ctx, 'proposals.approve')) out.push(id);
    }
    if (out.length === 0) {
      throw new AppError(ErrorCode.conflict, undefined, [
        { path: `rules.${rule.id}`, code: 'no_approvers', message: rule.name },
      ]);
    }
    return out;
  }

  private async supervisors(tx: Tx, teamIds: string[]): Promise<string[]> {
    if (teamIds.length === 0) return [];
    const rows = await tx.teamMembership.findMany({
      where: { teamId: { in: teamIds }, teamRole: 'supervisor', team: { isActive: true } },
      select: { memberId: true },
    });
    return rows.map((r) => r.memberId);
  }
}
