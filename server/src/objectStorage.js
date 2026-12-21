import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

export const OBJECT_UPLOADS = process.env.UPLOAD_STORAGE === "object";
const bucket = process.env.S3_BUCKET;
const endpoint = process.env.S3_ENDPOINT;
let client;

function storageError(cause) {
  return Object.assign(new Error("File storage is temporarily unavailable.", { cause }), { code: "UPLOAD_STORAGE_UNAVAILABLE" });
}

function getClient() {
  if (client) return client;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw storageError(new Error("S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured."));
  }
  client = new S3Client({
    region: process.env.S3_REGION || (endpoint ? "auto" : "us-east-1"),
    ...(endpoint && { endpoint, forcePathStyle: true }),
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 3,
  });
  return client;
}

if (OBJECT_UPLOADS) getClient();

export async function putObject(key, bytes, mimeType) {
  try {
    await getClient().send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: bytes, ContentLength: bytes.length, ContentType: mimeType,
    }), { abortSignal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw storageError(error);
  }
}

export async function readObject(key, expectedSize) {
  try {
    const response = await getClient().send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(20_000),
    });
    if (response.ContentLength !== expectedSize) {
      response.Body?.destroy?.();
      throw new Error("Stored object length does not match the upload record.");
    }
    const bytes = Buffer.from(await response.Body.transformToByteArray());
    if (bytes.length !== expectedSize) throw new Error("Incomplete object download.");
    return bytes;
  } catch (error) {
    if (error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404) return null;
    throw storageError(error);
  }
}

export async function deleteObject(key) {
  try {
    await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw storageError(error);
  }
}
