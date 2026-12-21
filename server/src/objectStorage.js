import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

export const OBJECT_UPLOADS = process.env.UPLOAD_STORAGE === "object";
const bucket = process.env.S3_BUCKET?.trim();
const endpoint = process.env.S3_ENDPOINT?.trim();
let client;

function storageError(cause, operation = "configure") {
  const knownReasons = new Set([
    "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "AuthorizationHeaderMalformed",
    "InvalidArgument", "InvalidRequest", "NoSuchBucket", "InvalidBucketName", "AllAccessDisabled",
    "InvalidToken", "ExpiredToken", "SlowDown", "ServiceUnavailable", "InternalError", "AbortError",
  ]);
  const reason = knownReasons.has(cause?.name) ? cause.name : "Unknown";
  console.error("Object storage request failed", { operation, reason, status: cause?.$metadata?.httpStatusCode });
  return Object.assign(new Error("File storage is temporarily unavailable.", { cause }), { code: "UPLOAD_STORAGE_UNAVAILABLE", storageIssue: reason });
}

function getClient() {
  if (client) return client;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw storageError(new Error("S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be configured."));
  }
  // B2 displays its S3 endpoint as a hostname, and requires signing with the
  // region embedded in that hostname. Accept a hostname copied verbatim.
  const endpointUrl = endpoint ? new URL(endpoint.includes("://") ? endpoint : "https://" + endpoint) : null;
  const b2Region = endpointUrl?.hostname.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i)?.[1];
  if (b2Region && endpointUrl.pathname === "/" + bucket) endpointUrl.pathname = "/";
  client = new S3Client({
    region: b2Region || process.env.S3_REGION?.trim() || (endpoint ? "auto" : "us-east-1"),
    ...(endpointUrl && { endpoint: endpointUrl.toString(), forcePathStyle: true }),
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
    throw storageError(error, "upload");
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
    throw storageError(error, "download");
  }
}

export async function deleteObject(key) {
  try {
    await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw storageError(error, "delete");
  }
}
