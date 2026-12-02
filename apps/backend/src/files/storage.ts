import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { env } from '../config/env.js'

/**
 * Object storage: MinIO locally, S3 later.
 *
 * MinIO speaks the S3 API, so moving to AWS is an endpoint and credential
 * change — no code change (TECH_STACK §54). `forcePathStyle` is what makes the
 * same client work against both.
 */
export const s3 = new S3Client({
  region: env.STORAGE_REGION,
  endpoint: env.STORAGE_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.STORAGE_ACCESS_KEY,
    secretAccessKey: env.STORAGE_SECRET_KEY,
  },
})

export const ensureBucket = async () => {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.STORAGE_BUCKET }))
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: env.STORAGE_BUCKET }))
  }
}

export const putObject = async (key: string, body: Buffer, contentType: string) => {
  await s3.send(
    new PutObjectCommand({
      Bucket: env.STORAGE_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  )
}

/**
 * Reads an object back out of storage.
 *
 * Used only by the branding route, which streams the logo to anyone — the
 * sign-in page shows it before there is a token to authorise with. Everything
 * else hands out a short-lived signed URL instead, so the bucket itself stays
 * private (PRD §72).
 */
export const getObject = async (key: string) => {
  const result = await s3.send(
    new GetObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }),
  )
  return {
    body: await result.Body!.transformToByteArray(),
    contentType: result.ContentType ?? 'application/octet-stream',
  }
}

export const deleteObject = (key: string) =>
  s3.send(new DeleteObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }))

/**
 * Short-lived signed URL. The bucket is never public (PRD §72, TECH_STACK §54):
 * authorization happens in the API, and the URL it mints expires quickly enough
 * that a leaked link is not a lasting exposure.
 */
/**
 * Signing client for URLs handed to a client rather than used by the server.
 *
 * A presigned URL embeds the endpoint it was signed against, so signing with
 * an internal address hands a phone `localhost` — the phone itself — and the
 * image or certificate silently fails to load. Identical when
 * STORAGE_PUBLIC_ENDPOINT is unset, which is right for a browser running on
 * the same machine as the server.
 */
const signer = env.STORAGE_PUBLIC_ENDPOINT
  ? new S3Client({
      region: env.STORAGE_REGION,
      endpoint: env.STORAGE_PUBLIC_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.STORAGE_ACCESS_KEY,
        secretAccessKey: env.STORAGE_SECRET_KEY,
      },
    })
  : s3

export const signedDownloadUrl = (key: string, expiresInSeconds = 300) =>
  getSignedUrl(signer, new GetObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }), {
    expiresIn: expiresInSeconds,
  })
