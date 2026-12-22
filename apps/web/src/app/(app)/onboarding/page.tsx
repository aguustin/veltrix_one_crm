import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { Gate } from '@/components/gate';
import { OnboardingWizard } from '@/components/onboarding/wizard';

export async function generateMetadata() {
  return { title: (await getTranslations('onboarding'))('title') };
}

export default function Page() {
  return (
    <Gate anyOf={['settings.organization.manage']}>
      <Suspense>
        <OnboardingWizard />
      </Suspense>
    </Gate>
  );
}
