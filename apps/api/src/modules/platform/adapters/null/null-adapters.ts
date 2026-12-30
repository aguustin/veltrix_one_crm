import { ErrorCode } from '@crm/contracts';
import { AppError } from '../../../../core/errors/app-error';
import type {
  GlobalIdentityService,
  PolicyDecision,
  ProductGateway,
  SharingPolicyService,
} from '../../ports';

const off = (): never => {
  throw new AppError(ErrorCode.ecosystemUnavailable);
};

/** Identidad global desactivada (DP15 sin contrato): sin vínculos. */
export class NullGlobalIdentityService implements GlobalIdentityService {
  readonly enabled = false;
  search = async () => [];
  create = off;
  link = off;
  unlink = async () => undefined;
  resolve = async () => null;
}

/** Compartición entre productos denegada por defecto (D41/DP18). Nunca expone datos de Clinic. */
export class NullSharingPolicyService implements SharingPolicyService {
  async decide(): Promise<PolicyDecision> {
    return { allowed: false, reason: 'sharing_disabled' };
  }
}

/** Sin otros productos (C09 sin contrato). */
export class NullProductGateway implements ProductGateway {
  readonly enabled = false;
  deskSupport = async () => null;
  commercePurchases = async () => null;
  commerceHandoff = off;
  projectsHandoff = off;
}
