/**
 * Hashing helpers (SHA-256). Blob storage keys are content addresses, so the
 * same file content is stored exactly once across all users and versions.
 */
import { createHash } from "node:crypto";

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export interface HashableFile {
  path: string;
  content: Uint8Array;
}

/**
 * Stable fingerprint for a whole file bundle: hashes the sorted
 * "path\0content-sha256" pairs. Two bundles with identical content in
 * identical layout share a fingerprint regardless of source order.
 */
export function bundleFingerprint(files: readonly HashableFile[]): string {
  const entries = files
    .map((f) => ({ path: f.path, hash: sha256Hex(f.content) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => `${e.path}\u0000${e.hash}`);
  return sha256Hex(entries.join("\n"));
}
