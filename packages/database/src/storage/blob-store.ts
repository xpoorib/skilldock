/**
 * Blob storage abstraction. Skill file contents are stored under
 * content-addressed keys ("sha256:<hex>"), so identical bytes are stored once
 * across all users, versions and skills.
 */
export interface BlobStore {
  readonly kind: "filesystem" | "s3";
  /** Stores the blob; idempotent for identical keys + content. */
  put(key: string, data: Uint8Array): Promise<void>;
  /** Returns the blob contents; throws SkillDockError NOT_FOUND when absent. */
  get(key: string): Promise<Uint8Array>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

/** Blob keys are content addresses; enforce the canonical shape. */
export function assertBlobKey(key: string): string {
  if (!/^sha256:[0-9a-f]{64}$/.test(key)) {
    throw new Error(`Invalid blob key "${key.slice(0, 80)}": expected sha256:<hex>`);
  }
  return key;
}

export function blobKeyFor(sha256Hex: string): string {
  return `sha256:${sha256Hex}`;
}
