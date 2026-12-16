// Crea el bucket y habilita la subida directa desde la web. Idempotente. Se usa en desarrollo
// (`pnpm dev`); en otros entornos el bucket y su CORS los define la infraestructura (D31).
import { resolve } from 'node:path';
import { CreateBucketCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from 'dotenv';

config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });
const env = (name, fallback) => process.env[name] || fallback;

const Bucket = env('S3_BUCKET', 'crm-files');
const client = new S3Client({
  endpoint: env('S3_ENDPOINT', 'http://localhost:8333'),
  region: env('S3_REGION', 'us-east-1'),
  forcePathStyle: true,
  credentials: {
    accessKeyId: env('S3_ACCESS_KEY', 'crm-dev'),
    secretAccessKey: env('S3_SECRET_KEY', 'crm-dev-secret'),
  },
});

const setup = async () => {
  await client.send(new CreateBucketCommand({ Bucket })).catch((error) => {
    if (!/^BucketAlready/.test(error.name)) throw error;
  });
  await client.send(
    new PutBucketCorsCommand({
      Bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: [env('WEB_BASE_URL', 'http://localhost:3000')],
            AllowedMethods: ['PUT'],
            AllowedHeaders: ['content-type', 'content-disposition'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
};

// El servicio tarda unos segundos en aceptar conexiones al iniciar el contenedor.
for (let attempt = 1; ; attempt += 1) {
  try {
    await setup();
    console.log(`Almacenamiento listo: ${Bucket}`);
    break;
  } catch (error) {
    if (attempt === 30) throw error;
    await new Promise((r) => setTimeout(r, 1000));
  }
}
