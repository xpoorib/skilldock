/**
 * Built-in skill registry.
 *
 * The registry is a curated, version-controlled index (registry/index.json)
 * of Agent-Skills-compatible skills hosted in public GitHub repositories.
 * Installing from the registry reuses the exact same secure import pipeline
 * as a direct GitHub URL, preserving attribution.
 */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { SkillDockError, invalidInput } from "@skilldock/security";

export const registryEntrySchema = z.object({
  name: z.string().min(1).max(64),
  displayName: z.string().min(1).max(128).optional(),
  description: z.string().min(1).max(1024),
  tags: z.array(z.string().min(1).max(32)).max(8).default([]),
  license: z.string().max(64).optional(),
  official: z.boolean().default(false),
  source: z.object({
    type: z.literal("github"),
    repo: z.string().min(1).max(200),
    ref: z.string().min(1).max(200),
    path: z.string().max(512),
  }),
});

export const registryIndexSchema = z.object({
  version: z.literal(1),
  skills: z.array(registryEntrySchema),
});

export type RegistryEntry = z.infer<typeof registryEntrySchema>;
export type RegistryIndex = z.infer<typeof registryIndexSchema>;

export class RegistryCatalog {
  private readonly byName: Map<string, RegistryEntry>;

  constructor(entries: readonly RegistryEntry[]) {
    this.byName = new Map();
    for (const entry of entries) {
      if (this.byName.has(entry.name)) {
        throw invalidInput(`Registry contains duplicate skill name "${entry.name}"`);
      }
      this.byName.set(entry.name, entry);
    }
  }

  static async loadFromFile(path: string): Promise<RegistryCatalog> {
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (error) {
      throw new SkillDockError("INTERNAL", `Registry index not readable at ${path}`, {
        cause: error,
      });
    }
    return RegistryCatalog.loadFromJson(raw);
  }

  static loadFromJson(raw: string): RegistryCatalog {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch (error) {
      throw new SkillDockError("INTERNAL", "Registry index is not valid JSON", { cause: error });
    }
    const parsed = registryIndexSchema.safeParse(data);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      throw new SkillDockError("INTERNAL", `Registry index validation failed: ${detail}`);
    }
    return new RegistryCatalog(parsed.data.skills);
  }

  list(): RegistryEntry[] {
    return [...this.byName.values()];
  }

  get(name: string): RegistryEntry | undefined {
    return this.byName.get(name);
  }

  /** Scored search: exact name > name prefix > name/tag substring > description. */
  search(query: string, limit = 20): RegistryEntry[] {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return this.list().slice(0, limit);
    const scored = this.list().map((entry) => {
      const name = entry.name.toLowerCase();
      const tags = entry.tags.map((t) => t.toLowerCase());
      let score = 0;
      if (name === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (name.includes(q)) score = 60;
      else if (tags.some((t) => t === q)) score = 70;
      else if (tags.some((t) => t.includes(q))) score = 50;
      else if (entry.description.toLowerCase().includes(q)) score = 30;
      else if ((entry.displayName ?? "").toLowerCase().includes(q)) score = 40;
      return { entry, score };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
      .slice(0, limit)
      .map((s) => s.entry);
  }
}
