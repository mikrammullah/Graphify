// Audio file storage behind one interface.
//   - Local disk (default): DATA_DIR/audio.
//   - S3-compatible (set S3_BUCKET): AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, MinIO.
// Recordings are always streamed through the app, never via public bucket URLs, so a pending
// story's audio can't leak and the bucket can (and must) stay private.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

function localBlobs(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (key) => {
    const p = path.join(dir, path.basename(key));
    return p;
  };
  return {
    kind: 'local',
    async put(key, buf) { await fsp.writeFile(file(key), buf, { mode: 0o640 }); },
    async size(key) { return (await fsp.stat(file(key))).size; },
    async stream(key, range) { return fs.createReadStream(file(key), range || {}); },
    async delete(key) { await fsp.rm(file(key), { force: true }); },
    async ping() { await fsp.access(dir, fs.constants.W_OK); },
  };
}

async function s3Blobs(cfg) {
  const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, HeadBucketCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({
    region: cfg.region || 'auto',
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle,
    credentials: cfg.accessKeyId ? { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } : undefined,
  });
  const Bucket = cfg.bucket;
  const Key = (key) => `${cfg.prefix}${path.basename(key)}`;
  return {
    kind: 's3',
    async put(key, buf, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: Key(key), Body: buf, ContentType: contentType, CacheControl: 'private, no-store' }));
    },
    async size(key) { return (await client.send(new HeadObjectCommand({ Bucket, Key: Key(key) }))).ContentLength; },
    async stream(key, range) {
      const Range = range ? `bytes=${range.start}-${range.end}` : undefined;
      return (await client.send(new GetObjectCommand({ Bucket, Key: Key(key), Range }))).Body;
    },
    async delete(key) { await client.send(new DeleteObjectCommand({ Bucket, Key: Key(key) })); },
    async ping() { await client.send(new HeadBucketCommand({ Bucket })); },
  };
}

export async function openBlobs(cfg) {
  if (cfg.s3.bucket) return s3Blobs(cfg.s3);
  return localBlobs(path.join(cfg.dataDir, 'audio'));
}
