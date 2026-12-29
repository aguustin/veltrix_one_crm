import type { Provider } from '@nestjs/common';
import { ENV } from '../../../core/config/config.module';
import type { Env } from '../../../core/config/env';
import { DevMailbox } from './dev';
import { GoogleMailbox } from './google';
import { MicrosoftMailbox } from './microsoft';
import { MAILBOX_ADAPTERS, type MailboxAdapters } from './provider';

/** `dev`: los dos proveedores simulados con Mailpit. `live`: sólo los que tienen credenciales. */
export const mailboxAdaptersProvider: Provider = {
  provide: MAILBOX_ADAPTERS,
  inject: [ENV],
  useFactory: (env: Env): MailboxAdapters => {
    if (env.MAILBOX_ADAPTER === 'dev') {
      return {
        google: new DevMailbox('google', env.MAILPIT_API_URL, env.SMTP_URL),
        microsoft: new DevMailbox('microsoft', env.MAILPIT_API_URL, env.SMTP_URL),
      };
    }
    const out: MailboxAdapters = {};
    if (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET) {
      out.google = new GoogleMailbox(env.GOOGLE_OAUTH_CLIENT_ID, env.GOOGLE_OAUTH_CLIENT_SECRET);
    }
    if (env.MICROSOFT_OAUTH_CLIENT_ID && env.MICROSOFT_OAUTH_CLIENT_SECRET) {
      out.microsoft = new MicrosoftMailbox(
        env.MICROSOFT_OAUTH_CLIENT_ID,
        env.MICROSOFT_OAUTH_CLIENT_SECRET,
        env.MICROSOFT_OAUTH_TENANT,
      );
    }
    return out;
  },
};
