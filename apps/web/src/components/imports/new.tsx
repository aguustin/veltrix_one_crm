'use client';

import { IMPORT_MAX_BYTES, type ImportDto, type ImportEntity } from '@crm/contracts';
import { Banner, Button, buttonClass, Dropzone, Field, PageHeader, Select } from '@crm/ui';
import { Download, FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { downloadSample, IMPORT_ENTITIES, IMPORT_PERMISSION, useImportFields } from '@/lib/imports';
import { uploadFile, type UploadTarget } from '@/lib/upload';
import { useErrors } from '@/lib/use-errors';
import { Progress, Steps } from './bits';

/** Acceso a la importación desde un listado. Sin permiso, no aparece. */
export function ImportLink({ entity }: { entity: ImportEntity }) {
  const t = useTranslations('exchange.import');
  const { can } = useSession();
  if (!can(IMPORT_PERMISSION[entity])) return null;
  return (
    <Link
      href={`/settings/imports/new?entity=${entity}`}
      className={`${buttonClass()} max-md:hidden`}
    >
      <FileUp size={16} aria-hidden />
      {t('new')}
    </Link>
  );
}

/** Paso 1: archivo y entidad de destino. */
export function NewImport() {
  const t = useTranslations('exchange.import');
  const locale = useLocale();
  const router = useRouter();
  const { can } = useSession();
  const { showError } = useErrors();
  const allowed = IMPORT_ENTITIES.filter((e) => can(IMPORT_PERMISSION[e]));
  const asked = useSearchParams().get('entity') as ImportEntity | null;
  const [entity, setEntity] = useState<ImportEntity>(
    asked && allowed.includes(asked) ? asked : (allowed[0] ?? 'companies'),
  );
  const [badFile, setBadFile] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const fields = useImportFields(entity);

  const start = async ([file]: File[]) => {
    if (!file) return;
    const bad =
      !/\.(csv|xlsx)$/i.test(file.name) || file.size === 0 || file.size > IMPORT_MAX_BYTES;
    setBadFile(bad);
    if (bad) return;
    setProgress(0);
    try {
      const created = await api<{ import: ImportDto; upload: UploadTarget }>('imports', {
        method: 'POST',
        body: { entity, filename: file.name.slice(-200), sizeBytes: file.size },
      });
      await uploadFile(file, created.upload, setProgress);
      await api(`imports/${created.import.id}/complete`, { method: 'POST' });
      router.replace(`/settings/imports/${created.import.id}`);
    } catch (error) {
      setProgress(null);
      showError(error);
    }
  };

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <PageHeader title={t('newTitle')} />
      <Steps current="file" />
      <Field label={t('entity')} className="max-w-xs">
        <Select
          value={entity}
          disabled={progress !== null}
          onChange={(e) => setEntity(e.target.value as ImportEntity)}
        >
          {allowed.map((e) => (
            <option key={e} value={e}>
              {t(`entities.${e}`)}
            </option>
          ))}
        </Select>
      </Field>
      {badFile ? <Banner tone="danger">{t('badFile')}</Banner> : null}
      {progress === null ? (
        <Dropzone
          label={t('drop')}
          hint={t('fileHint')}
          accept=".csv,.xlsx"
          onFiles={(files) => void start(files)}
        />
      ) : (
        <Progress label={t('statuses.uploading')} value={progress} />
      )}
      <div>
        <Button
          variant="tertiary"
          icon={Download}
          disabled={!fields.data}
          onClick={() =>
            fields.data && downloadSample(fields.data, `${t(`entities.${entity}`)}.csv`, locale)
          }
        >
          {t('sample')}
        </Button>
      </div>
    </div>
  );
}
