/**
 * S3-compatible blob store for production deployments (AWS S3, MinIO,
 * Cloudflare R2, Backblaze B2 and friends).
 *
 * Credentials come from the standard AWS SDK environment (AWS_ACCESS_KEY_ID,
 * AWS_SECRET_ACCESS_KEY, AWS_REGION, AWS_ENDPOINT_URL_S3) or the explicit
 * options object.
 */
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  NoSuchKey,
  S3Client,
} from "@aws-sdk/client-s3";
import { SkillDockError, notFound } from "@skilldock/security";
import { assertBlobKey, type BlobStore } from "./blob-store.js";

export interface S3BlobStoreOptions {
  bucket: string;
  /** Optional key prefix, e.g. "skilldock-prod/". */
  prefix?: string;
  region?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
}

export class S3BlobStore implements BlobStore {
  readonly kind = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(options: S3BlobStoreOptions) {
    if (!options.bucket) {
      throw new Error("S3BlobStore requires a bucket name");
    }
    this.bucket = options.bucket;
    this.prefix = options.prefix ?? "";
    const forcePathStyle = options.forcePathStyle ?? process.env.S3_FORCE_PATH_STYLE === "true";
    const endpoint = options.endpoint ?? process.env.AWS_ENDPOINT_URL_S3;
    const credentials =
      options.accessKeyId && options.secretAccessKey
        ? {
            accessKeyId: options.accessKeyId,
            secretAccessKey: options.secretAccessKey,
          }
        : undefined;
    const config: ConstructorParameters<typeof S3Client>[0] = {
      region: options.region ?? process.env.AWS_REGION ?? "us-east-1",
      forcePathStyle,
    };
    if (endpoint !== undefined) config.endpoint = endpoint;
    if (credentials !== undefined) config.credentials = credentials;
    this.client = new S3Client(config);
  }

  private fullKey(key: string): string {
    assertBlobKey(key);
    return `${this.prefix}${key}`;
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.fullKey(key),
        Body: data,
      }),
    );
  }

  async get(key: string): Promise<Uint8Array> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.fullKey(key) }),
      );
      const bytes = await result.Body?.transformToByteArray();
      if (!bytes) {
        throw notFound(`Blob ${key} not found`);
      }
      return bytes;
    } catch (error) {
      if (error instanceof NoSuchKey || (error as { name?: string })?.name === "NoSuchKey") {
        throw notFound(`Blob ${key} not found`);
      }
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: this.fullKey(key) }),
      );
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.fullKey(key) }),
    );
  }
}

export { SkillDockError };
