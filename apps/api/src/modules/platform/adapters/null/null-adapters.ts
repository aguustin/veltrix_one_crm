import type { GlobalIdentityService, PolicyDecision, SharingPolicyService } from '../../ports';

/** Identidad global desactivada (DP15 sin contrato). Modo por defecto hasta E17. */
export class NullGlobalIdentityService implements GlobalIdentityService {
  readonly enabled = false;
}

/** Compartición entre productos denegada por defecto (D41/DP18). Nunca expone datos de Clinic. */
export class NullSharingPolicyService implements SharingPolicyService {
  async isAllowed(): Promise<PolicyDecision> {
    return { allowed: false, reason: 'sharing_disabled' };
  }
}
