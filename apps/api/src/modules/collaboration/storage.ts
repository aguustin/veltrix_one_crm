import { connect } from 'node:net';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../../core/config/env';

const UPLOAD_SECONDS = 5 * 60;
const DOWNLOAD_SECONDS = 60;

/** Siempre como descarga: nunca se abre dentro del dominio del almacenamiento. */
const attachment = (filename: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

export interface UploadTarget {
  url: string;
  headers: Record<string, string>;
}

/** Almacenamiento de objetos portable (D31): cualquier servicio compatible con S3. */
export interface ObjectStorage {
  presignUpload(
    key: string,
    file: { filename: string; mimeType: string; sizeBytes: number },
  ): Promise<UploadTarget>;
  presignDownload(key: string, file: { filename: string; mimeType: string }): Promise<string>;
  /** null si el objeto no existe. */
  size(key: string): Promise<number | null>;
  read(key: string): Promise<Readable>;
  /** Escritura desde el servidor (archivos que genera el CRM, como el PDF de una propuesta). */
  put(key: string, body: Buffer, file: { filename: string; mimeType: string }): Promise<void>;
  delete(key: string): Promise<void>;
}
export const OBJECT_STORAGE = Symbol('ObjectStorage');

export class S3Storage implements ObjectStorage {
  private readonly client: S3Client;
  /** Firma las URL con la dirección que ve el navegador, que puede no ser la interna. */
  private readonly publicClient: S3Client;
  private readonly bucket: string;

  constructor(env: Env) {
    const options = {
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
      // Los servicios compatibles no siempre admiten las sumas que el SDK agrega por defecto.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    } as const;
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({ ...options, endpoint: env.S3_ENDPOINT });
    this.publicClient = new S3Client({
      ...options,
      endpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
    });
  }

  async presignUpload(
    key: string,
    file: { filename: string; mimeType: string; sizeBytes: number },
  ): Promise<UploadTarget> {
    // También se guarda con el objeto: no todos los servicios aplican el de la URL de descarga.
    const disposition = attachment(file.filename);
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: file.mimeType,
      ContentLength: file.sizeBytes,
      ContentDisposition: disposition,
    });
    const url = await getSignedUrl(this.publicClient, command, {
      expiresIn: UPLOAD_SECONDS,
      // El tamaño y el tipo forman parte de la firma: no se puede subir otra cosa.
      signableHeaders: new Set(['content-type', 'content-length', 'content-disposition', 'host']),
    });
    return {
      url,
      headers: { 'content-type': file.mimeType, 'content-disposition': disposition },
    };
  }

  presignDownload(key: string, file: { filename: string; mimeType: string }): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentType: file.mimeType,
        ResponseContentDisposition: attachment(file.filename),
      }),
      { expiresIn: DOWNLOAD_SECONDS },
    );
  }

  async size(key: string): Promise<number | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return head.ContentLength ?? 0;
    } catch (error) {
      if (
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      throw error;
    }
  }

  async read(key: string): Promise<Readable> {
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return object.Body as Readable;
  }

  async put(
    key: string,
    body: Buffer,
    file: { filename: string; mimeType: string },
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: file.mimeType,
        ContentLength: body.length,
        ContentDisposition: attachment(file.filename),
      }),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/** Análisis de adjuntos (D23). Un archivo sólo puede descargarse después de resultar `clean`. */
export interface FileScanner {
  scan(content: Readable): Promise<'clean' | 'infected'>;
}
export const FILE_SCANNER = Symbol('FileScanner');

/** Protocolo INSTREAM de clamd: bloques precedidos por su longitud y un bloque vacío al final. */
export class ClamAvScanner implements FileScanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
  ) {}

  scan(content: Readable): Promise<'clean' | 'infected'> {
    return new Promise((resolve, reject) => {
      const socket = connect(this.port, this.host);
      let reply = '';
      const fail = (error: Error) => {
        content.destroy();
        socket.destroy();
        reject(error);
      };
      socket.setTimeout(120_000, () => fail(new Error('clamd no respondió a tiempo')));
      socket.on('error', fail);
      content.on('error', fail);
      socket.on('data', (d) => (reply += d.toString()));
      socket.on('end', () => {
        if (/\bFOUND\b/.test(reply)) resolve('infected');
        else if (/\bOK\b/.test(reply)) resolve('clean');
        else reject(new Error(`Respuesta inesperada de clamd: ${reply.trim()}`));
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        content.on('data', (chunk: Buffer) => {
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length);
          socket.write(size);
          if (!socket.write(chunk)) {
            content.pause();
            socket.once('drain', () => content.resume());
          }
        });
        content.on('end', () => socket.write(Buffer.alloc(4)));
      });
    });
  }
}

/** Sólo para desarrollo: da por limpio cualquier archivo. La configuración lo impide en producción. */
export class NoopScanner implements FileScanner {
  scan(content: Readable): Promise<'clean'> {
    content.destroy();
    return Promise.resolve('clean');
  }
}
