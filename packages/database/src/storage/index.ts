import { FileSystemBlobStore } from "./fs-store.js";
import { S3BlobStore } from "./s3-store.js";
import type { BlobStore } from "./blob-store.js";

export interface BlobStoreConfig {
  /** "filesystem" (default) or "s3". */
  backend: "filesystem" | "s3";
  filesystem?: { root: string };
  s3?: {
    bucket: string;
    prefix?: string;
    region?: string;
    endpoint?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle?: boolean;
  };
}

export function createBlobStore(config: BlobStoreConfig): BlobStore {
  if (config.backend === "s3") {
    if (!config.s3?.bucket) {
      throw new Error("STORAGE_BACKEND=s3 requires S3_BUCKET to be configured");
    }
    return new S3BlobStore(config.s3);
  }
  if (!config.filesystem?.root) {
    throw new Error("STORAGE_BACKEND=filesystem requires STORAGE_ROOT to be configured");
  }
  return new FileSystemBlobStore({ root: config.filesystem.root });
}

export { FileSystemBlobStore, S3BlobStore };
export type { BlobStore };
export * from "./blob-store.js";
