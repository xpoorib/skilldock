/**
 * Filesystem blob store — the default backend for local development and
 * tests. Blobs are stored as raw files under a configurable root, two hex
 * characters deep (blobs/ab/cd/<rest>) to keep directories small.
 */
import { mkdir, readFile, stat, writeFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { SkillDockError, notFound } from "@skilldock/security";
import { assertBlobKey, type BlobStore } from "./blob-store.js";

export interface FileSystemBlobStoreOptions {
  root: string;
}

export class FileSystemBlobStore implements BlobStore {
  readonly kind = "filesystem" as const;
  private readonly root: string;

  constructor(options: FileSystemBlobStoreOptions) {
    if (!options.root) {
      throw new Error("FileSystemBlobStore requires a root directory");
    }
    this.root = resolve(options.root);
  }

  private pathFor(key: string): string {
    assertBlobKey(key);
    const hex = key.slice("sha256:".length);
    return join(this.root, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }

  async get(key: string): Promise<Uint8Array> {
    const path = this.pathFor(key);
    try {
      const data = await readFile(path);
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw notFound(`Blob ${key} not found`);
      }
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}
