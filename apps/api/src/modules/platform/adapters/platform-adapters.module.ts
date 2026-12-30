import { Global, Module } from '@nestjs/common';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { OidcIdentityProvider } from '../identity/oidc-identity-provider';
import {
  ENTITLEMENT_SERVICE,
  GLOBAL_IDENTITY_SERVICE,
  IDENTITY_PROVIDER,
  ORGANIZATION_DIRECTORY,
  PLATFORM_ROLE_READER,
  PRODUCT_GATEWAY,
  SECURITY_EVENT_GATEWAY,
  SHARING_POLICY_SERVICE,
  USER_DIRECTORY,
} from '../ports';
import { DevPlatformClient } from './dev/dev-platform.client';
import { DevEcosystemClient } from './dev/dev-ecosystem.client';
import {
  NullGlobalIdentityService,
  NullProductGateway,
  NullSharingPolicyService,
} from './null/null-adapters';

const DEV_CLIENT = Symbol('DevPlatformClient');
const ECOSYSTEM = Symbol('Ecosystem');

/** E17: `dev` usa dev-platform; `null` desactiva la identidad global, las políticas y los productos. */
function ecosystem(env: Env) {
  if (env.ECOSYSTEM_ADAPTER === 'dev') {
    return new DevEcosystemClient({ baseUrl: env.ECOSYSTEM_URL, apiKey: env.PLATFORM_API_KEY });
  }
  return {
    identity: new NullGlobalIdentityService(),
    policies: new NullSharingPolicyService(),
    products: new NullProductGateway(),
  };
}

function directoryClient(env: Env): DevPlatformClient {
  if (env.PLATFORM_ADAPTER === 'veltrix') {
    throw new Error(
      'PLATFORM_ADAPTER=veltrix no está disponible: los contratos C02–C05 están pendientes de validación ' +
        '(docs/integracion-plataforma.md §6). Usar PLATFORM_ADAPTER=dev.',
    );
  }
  return new DevPlatformClient({
    baseUrl: env.PLATFORM_DIRECTORY_URL,
    apiKey: env.PLATFORM_API_KEY,
  });
}

/** Selección de adaptadores. Es el ÚNICO lugar que conoce implementaciones concretas. */
@Global()
@Module({
  providers: [
    { provide: DEV_CLIENT, inject: [ENV], useFactory: directoryClient },
    {
      provide: IDENTITY_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) =>
        new OidcIdentityProvider({ issuer: env.OIDC_ISSUER, audience: env.OIDC_AUDIENCE }),
    },
    { provide: ORGANIZATION_DIRECTORY, useExisting: DEV_CLIENT },
    { provide: USER_DIRECTORY, useExisting: DEV_CLIENT },
    { provide: ENTITLEMENT_SERVICE, useExisting: DEV_CLIENT },
    { provide: PLATFORM_ROLE_READER, useExisting: DEV_CLIENT },
    { provide: SECURITY_EVENT_GATEWAY, useExisting: DEV_CLIENT },
    { provide: ECOSYSTEM, inject: [ENV], useFactory: ecosystem },
    {
      provide: GLOBAL_IDENTITY_SERVICE,
      inject: [ECOSYSTEM],
      useFactory: (e: ReturnType<typeof ecosystem>) => ('identity' in e ? e.identity : e),
    },
    {
      provide: SHARING_POLICY_SERVICE,
      inject: [ECOSYSTEM],
      useFactory: (e: ReturnType<typeof ecosystem>) => ('policies' in e ? e.policies : e),
    },
    {
      provide: PRODUCT_GATEWAY,
      inject: [ECOSYSTEM],
      useFactory: (e: ReturnType<typeof ecosystem>) => ('products' in e ? e.products : e),
    },
  ],
  exports: [
    IDENTITY_PROVIDER,
    ORGANIZATION_DIRECTORY,
    USER_DIRECTORY,
    ENTITLEMENT_SERVICE,
    PLATFORM_ROLE_READER,
    SECURITY_EVENT_GATEWAY,
    GLOBAL_IDENTITY_SERVICE,
    SHARING_POLICY_SERVICE,
    PRODUCT_GATEWAY,
  ],
})
export class PlatformAdaptersModule {}
