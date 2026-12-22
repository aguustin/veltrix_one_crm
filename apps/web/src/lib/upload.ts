export interface UploadTarget {
  url: string;
  headers: Record<string, string>;
}

/** PUT directo al almacenamiento. `fetch` no informa el avance de una subida. */
export const uploadFile = (
  file: File,
  { url, headers }: UploadTarget,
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
