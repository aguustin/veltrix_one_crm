'use client';

import {
  FILE_TYPES,
  fileType,
  MAX_FILE_BYTES,
  type FileDto,
  type FileUpload,
} from '@crm/contracts';
import { Badge, Banner, Checkbox, Dropzone, IconButton, Skeleton, toast } from '@crm/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, File as FileIcon, Lock, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { recordKey, recordPath, type RecordTarget } from '@/lib/records';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { When } from './bits';

interface Upload {
  key: number;
  name: string;
  progress: number;
  error?: string;
}
let nextKey = 1;

/** PUT directo al almacenamiento. `fetch` no informa el avance de una subida. */
const send = (
  file: File,
  { url, headers }: FileUpload['upload'],
  onProgress: (p: number) => void,
) =>
  new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (e) => onProgress(e.total ? e.loaded / e.total : 0);
    request.onload = () =>
      request.status < 300 ? resolve() : reject(new Error(String(request.status)));
    request.onerror = () => reject(new Error('network'));
    request.send(file);
  });

export function Files({ record }: { record: RecordTarget }) {
  const t = useTranslations('files');
  const format = useFormat();
  const client = useQueryClient();
  const { message } = useErrors();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [restricted, setRestricted] = useState(false);
  const files = useQuery({
    queryKey: [...recordKey(record), 'files'],
    queryFn: () => api<{ items: FileDto[] }>(`${recordPath(record)}/files`),
    select: (d) => d.items,
    // Mientras se analizan, se consulta el resultado.
    refetchInterval: (q) =>
      q.state.data?.items.some((f) => f.scanStatus === 'pending') ? 3_000 : false,
  });
  const refresh = () =>
    Promise.all(
      ['files', 'timeline', 'history'].map((part) =>
        client.invalidateQueries({ queryKey: [...recordKey(record), part] }),
      ),
    );

  const upload = async (file: File) => {
    const key = nextKey++;
    const patch = (change: Partial<Upload>) =>
      setUploads((all) => all.map((u) => (u.key === key ? { ...u, ...change } : u)));
    const error = !fileType(file.name)
      ? t('typeNotAllowed')
      : file.size > MAX_FILE_BYTES
        ? t('tooBig', { max: format.bytes(MAX_FILE_BYTES) })
        : file.size === 0
          ? t('emptyFile')
          : undefined;
    setUploads((all) => [
      ...all,
      { key, name: file.name, progress: 0, ...(error ? { error } : {}) },
    ]);
    if (error) return;
    try {
      const created = await api<FileUpload>(`${recordPath(record)}/files`, {
        method: 'POST',
        body: {
          filename: file.name,
          sizeBytes: file.size,
          visibility: restricted ? 'restricted' : 'normal',
        },
      });
      await send(file, created.upload, (progress) => patch({ progress })).catch(() => {
        throw new Error('upload');
      });
      await api(`files/${created.file.id}/complete`, { method: 'POST' });
      setUploads((all) => all.filter((u) => u.key !== key));
      await refresh();
    } catch (e) {
      patch({
        error: e instanceof Error && e.message === 'upload' ? t('uploadFailed') : message(e),
      });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {record.canEdit ? (
        <div className="flex flex-col gap-2">
          <Dropzone
            label={t('drop')}
            hint={t('hint', { max: format.bytes(MAX_FILE_BYTES) })}
            accept={Object.keys(FILE_TYPES)
              .map((x) => `.${x}`)
              .join(',')}
            onFiles={(list) => list.forEach((f) => void upload(f))}
          />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={restricted} onCheckedChange={(v) => setRestricted(v === true)} />
            {t('restrictedOption')}
          </label>
        </div>
      ) : null}
      {uploads.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-live="polite">
          {uploads.map((u) => (
            <li key={u.key} className="border-line rounded-md border p-2 text-sm">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{u.name}</span>
                {u.error ? (
                  <IconButton
                    icon={X}
                    size="sm"
                    label={t('dismiss', { name: u.name })}
                    onClick={() => setUploads((all) => all.filter((x) => x.key !== u.key))}
                  />
                ) : (
                  <span className="text-ink-3 text-xs">{`${Math.round(u.progress * 100)} %`}</span>
                )}
              </span>
              {u.error ? (
                <span className="text-danger text-xs">{u.error}</span>
              ) : (
                <progress
                  value={u.progress}
                  max={1}
                  aria-label={t('uploading', { name: u.name })}
                  className="accent-accent h-1 w-full"
                />
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {files.error ? (
        <LoadError error={files.error} retry={files.refetch} />
      ) : files.isPending ? (
        <Skeleton className="w-2/3" />
      ) : files.data.length === 0 ? (
        <p className="text-ink-3 py-6 text-center text-sm">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {files.data.map((f) => (
            <li key={f.id}>
              <FileRow file={f} record={record} />
            </li>
          ))}
        </ul>
      )}
      {files.data?.some((f) => f.scanStatus === 'infected') ? (
        <Banner tone="danger">{t('infectedHelp')}</Banner>
      ) : null}
    </div>
  );
}

const SCAN_TONE = { pending: 'neutral', infected: 'danger', failed: 'warn' } as const;

/** Un documento. Sólo se descarga después de resultar limpio (D23). */
export function FileRow({
  file,
  record,
}: {
  file: FileDto;
  record: Pick<RecordTarget, 'type' | 'id'>;
}) {
  const t = useTranslations();
  const format = useFormat();
  const client = useQueryClient();
  const { showError } = useErrors();
  const refresh = () => client.invalidateQueries({ queryKey: recordKey(record) });
  const download = useMutation({
    mutationFn: () => api<{ url: string }>(`files/${file.id}/download`),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: showError,
  });
  const restore = useMutation({
    mutationFn: () => api(`files/${file.id}/restore`, { method: 'POST' }),
    onError: showError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api(`files/${file.id}`, { method: 'DELETE' }),
    onSuccess: () =>
      toast({
        title: t('files.deleted'),
        action: { label: t('common.undo'), onClick: () => restore.mutate() },
      }),
    onError: showError,
    onSettled: refresh,
  });
  const { scanStatus } = file;
  return (
    <div className="border-line-strong flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
      <FileIcon size={18} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{file.filename}</p>
        <p className="text-ink-3 truncate text-xs">
          {`${format.bytes(file.sizeBytes)} · ${file.uploadedBy.name} · `}
          <When iso={file.createdAt} />
        </p>
      </div>
      {file.visibility === 'restricted' ? <Badge icon={Lock}>{t('files.restricted')}</Badge> : null}
      {scanStatus === 'clean' ? (
        <IconButton
          icon={Download}
          label={t('files.download', { name: file.filename })}
          disabled={download.isPending}
          onClick={() => download.mutate()}
        />
      ) : scanStatus !== 'uploading' ? (
        <Badge tone={SCAN_TONE[scanStatus]}>{t(`files.scan.${scanStatus}`)}</Badge>
      ) : null}
      {file.canDelete ? (
        <IconButton
          icon={Trash2}
          label={t('files.delete', { name: file.filename })}
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        />
      ) : null}
    </div>
  );
}
