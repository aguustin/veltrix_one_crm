'use client';

import type { DocumentDto, DocumentList } from '@crm/contracts';
import { Badge, IconButton, Segmented, Skeleton } from '@crm/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, File as FileIcon, FileText, Lock, Mail } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { recordKey, recordPath, type RecordTarget } from '@/lib/records';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { When } from './bits';
import { Files } from './files';

/**
 * Pestaña Documentos (E13): los archivos del registro (para subir y administrar) o todos los
 * documentos relacionados, cada uno con el acceso de su origen.
 */
export function DocumentsTab({ record }: { record: RecordTarget }) {
  const t = useTranslations('documents');
  const [view, setView] = useState<'own' | 'all'>('own');
  return (
    <div className="flex flex-col gap-4">
      <Segmented
        label={t('view')}
        value={view}
        onChange={setView}
        options={[
          { value: 'own', label: t('own') },
          { value: 'all', label: t('all') },
        ]}
      />
      {view === 'own' ? <Files record={record} /> : <AllDocuments record={record} />}
    </div>
  );
}

const SOURCE_PATH: Record<DocumentDto['source']['type'], (id: string) => string> = {
  customer: (id) => `/customers/${id}`,
  lead: (id) => `/leads/${id}`,
  opportunity: (id) => `/opportunities/${id}`,
  proposal: (id) => `/proposals/${id}`,
  email: (id) => `/communication?thread=${id}`,
};
const ICON = { file: FileIcon, proposal_pdf: FileText, email_attachment: Mail } as const;

function AllDocuments({ record }: { record: RecordTarget }) {
  const t = useTranslations('documents');
  const documents = useQuery({
    queryKey: [...recordKey(record), 'documents'],
    queryFn: () => api<DocumentList>(`${recordPath(record)}/documents`),
  });
  if (documents.error) return <LoadError error={documents.error} retry={documents.refetch} />;
  if (!documents.data) return <Skeleton className="w-2/3" />;
  const { items, truncated } = documents.data;
  if (items.length === 0)
    return <p className="text-ink-3 py-6 text-center text-sm">{t('empty')}</p>;
  return (
    <>
      <ul className="flex flex-col gap-2">
        {items.map((d) => (
          <li key={`${d.kind}:${d.id}:${d.source.id}`}>
            <DocumentRow document={d} current={record.id} />
          </li>
        ))}
      </ul>
      {truncated ? <p className="text-ink-3 text-xs">{t('truncated')}</p> : null}
    </>
  );
}

function DocumentRow({ document: d, current }: { document: DocumentDto; current: string }) {
  const t = useTranslations();
  const format = useFormat();
  const { showError } = useErrors();
  const download = useMutation({
    mutationFn: () =>
      api<{ url: string }>(
        d.download.via === 'file'
          ? `files/${d.id}/download`
          : d.download.via === 'proposal'
            ? `proposals/${d.download.proposalId}/versions/${d.download.versionId}/pdf`
            : `emails/${d.download.threadId}/attachments/${d.id}`,
      ),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: showError,
  });
  const Icon = ICON[d.kind];
  return (
    <div className="border-line-strong flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
      <Icon size={18} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{d.filename}</p>
        <p className="text-ink-3 truncate text-xs">
          {`${t(`documents.kinds.${d.kind}`)} · ${format.bytes(d.sizeBytes)} · `}
          <When iso={d.createdAt} />
          {d.source.id !== current ? (
            <>
              {' · '}
              <Link href={SOURCE_PATH[d.source.type](d.source.id)} className="underline">
                {d.source.name}
              </Link>
            </>
          ) : null}
        </p>
      </div>
      {d.visibility === 'restricted' ? <Badge icon={Lock}>{t('files.restricted')}</Badge> : null}
      {d.scanStatus === 'clean' ? (
        <IconButton
          icon={Download}
          label={t('files.download', { name: d.filename })}
          disabled={download.isPending}
          onClick={() => download.mutate()}
        />
      ) : (
        <Badge tone={d.scanStatus === 'infected' ? 'danger' : 'neutral'}>
          {t(`files.scan.${d.scanStatus === 'uploading' ? 'pending' : d.scanStatus}`)}
        </Badge>
      )}
    </div>
  );
}
