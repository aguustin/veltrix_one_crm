import { getTranslations } from 'next-intl/server';
import { MailboxCallback } from '@/components/settings/mailbox-callback';

export async function generateMetadata() {
  return { title: (await getTranslations('settings.mailbox'))('title') };
}

export default function Page() {
  return <MailboxCallback />;
}
