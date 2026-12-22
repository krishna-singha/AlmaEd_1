import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createClient } from '@supabase/supabase-js';
import { getEnv, requireEnvKey } from '@/modules/platform/env';

const SUPABASE_BUCKET = 'resources';
const DEFAULT_SIGNED_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

let cachedR2Client: S3Client | null = null;

export function isR2Configured(): boolean {
  const env = getEnv();
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

function getR2Client(): { client: S3Client; bucket: string; publicUrl?: string } {
  const env = getEnv();
  const accountId = requireEnvKey('R2_ACCOUNT_ID');
  const accessKeyId = requireEnvKey('R2_ACCESS_KEY_ID');
  const secretAccessKey = requireEnvKey('R2_SECRET_ACCESS_KEY');

  if (!cachedR2Client) {
    cachedR2Client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  return {
    client: cachedR2Client,
    bucket: env.R2_BUCKET,
    publicUrl: env.R2_PUBLIC_URL?.replace(/\/$/, ''),
  };
}

function getSupabaseAdmin() {
  return createClient(
    requireEnvKey('NEXT_PUBLIC_SUPABASE_URL'),
    requireEnvKey('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { persistSession: false } },
  );
}

export async function uploadObject(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string,
): Promise<string> {
  if (isR2Configured()) {
    const { client, bucket, publicUrl } = getR2Client();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType || 'application/octet-stream',
      }),
    );

    if (publicUrl) {
      return `${publicUrl}/${key}`;
    }

    return getSignedUrl(
      client,
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn: DEFAULT_SIGNED_TTL_SECONDS },
    );
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.storage.from(SUPABASE_BUCKET).upload(key, body, {
    contentType: contentType || 'application/octet-stream',
    upsert: true,
  });
  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }
  const { data } = await supabase.storage.from(SUPABASE_BUCKET).createSignedUrl(key, DEFAULT_SIGNED_TTL_SECONDS);
  return data?.signedUrl ?? key;
}

export async function createPresignedUploadUrl(
  key: string,
  contentType: string,
  expiresInSeconds = 900,
): Promise<{ uploadUrl: string; key: string }> {
  if (isR2Configured()) {
    const { client, bucket } = getR2Client();
    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType || 'video/mp4',
      }),
      { expiresIn: expiresInSeconds },
    );
    return { uploadUrl, key };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage.from(SUPABASE_BUCKET).createSignedUploadUrl(key);
  if (error || !data?.signedUrl) {
    throw new Error(`Failed to create signed upload URL: ${error?.message ?? 'unknown error'}`);
  }
  return { uploadUrl: data.signedUrl, key };
}

export async function createR2MultipartUpload(
  key: string,
  contentType: string,
): Promise<{ uploadId: string; key: string }> {
  const { client, bucket } = getR2Client();
  const res = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType || 'video/mp4',
    }),
  );
  if (!res.UploadId) {
    throw new Error('R2 did not return an UploadId');
  }
  return { uploadId: res.UploadId, key };
}

export async function createR2MultipartPartUrl(
  key: string,
  uploadId: string,
  partNumber: number,
  expiresInSeconds = 900,
): Promise<string> {
  const { client, bucket } = getR2Client();
  return getSignedUrl(
    client,
    new UploadPartCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
    }),
    { expiresIn: expiresInSeconds },
  );
}

export async function completeR2MultipartUpload(
  key: string,
  uploadId: string,
  parts: Array<{ partNumber: number; eTag: string }>,
): Promise<void> {
  const { client, bucket } = getR2Client();
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  await client.send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: sorted.map((p) => ({
          PartNumber: p.partNumber,
          ETag: p.eTag.startsWith('"') ? p.eTag : `"${p.eTag}"`,
        })),
      },
    }),
  );
}

export async function abortR2MultipartUpload(key: string, uploadId: string): Promise<void> {
  try {
    const { client, bucket } = getR2Client();
    await client.send(
      new AbortMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  } catch (err) {
    console.warn('[storage] abortR2MultipartUpload failed:', err instanceof Error ? err.message : err);
  }
}

export async function createPresignedDownloadUrl(
  key: string,
  expiresInSeconds = 3600,
  downloadFilename?: string,
): Promise<string> {
  if (isR2Configured()) {
    const { client, bucket } = getR2Client();
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ...(downloadFilename
          ? { ResponseContentDisposition: `attachment; filename="${downloadFilename.replace(/"/g, '')}"` }
          : {}),
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage
    .from(SUPABASE_BUCKET)
    .createSignedUrl(key, expiresInSeconds, downloadFilename ? { download: downloadFilename } : undefined);
  if (error || !data?.signedUrl) {
    throw new Error(`Failed to create download URL: ${error?.message ?? 'unknown error'}`);
  }
  return data.signedUrl;
}

export async function getObjectStream(key: string): Promise<{
  stream: ReadableStream<Uint8Array>;
  contentLength?: number;
  contentType: string;
}> {
  if (isR2Configured()) {
    const { client, bucket } = getR2Client();
    const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!out.Body) throw new Error(`Object not found in R2: ${key}`);
    return {
      stream: out.Body.transformToWebStream() as ReadableStream<Uint8Array>,
      contentLength: out.ContentLength,
      contentType: out.ContentType || 'video/mp4',
    };
  }

  const downloadUrl = await createPresignedDownloadUrl(key, 3600);
  const res = await fetch(downloadUrl, { cache: 'no-store' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to fetch staged object: HTTP ${res.status}`);
  }
  const lenHeader = res.headers.get('content-length');
  return {
    stream: res.body,
    contentLength: lenHeader ? Number(lenHeader) : undefined,
    contentType: res.headers.get('content-type') || 'video/mp4',
  };
}

export async function deleteObject(key: string): Promise<void> {
  if (!key) return;
  try {
    if (isR2Configured()) {
      const { client, bucket } = getR2Client();
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      return;
    }
    const supabase = getSupabaseAdmin();
    await supabase.storage.from(SUPABASE_BUCKET).remove([key]);
  } catch (err) {
    console.warn('[storage] deleteObject failed:', err instanceof Error ? err.message : err);
  }
}
