import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/**
 * Document storage.
 * - Supabase Storage (bucket `documents`) when NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set.
 * - Local disk under STORAGE_DIR (default ./storage) otherwise.
 * Paths are always `${userId}/${uuid}-${safeName}` and generated server-side.
 */
export interface Storage {
  put(path: string, data: Buffer, contentType: string): Promise<void>;
  get(path: string): Promise<Buffer>;
  remove(path: string): Promise<void>;
  kind: "supabase" | "local";
}

const ROOT = resolve(process.env.STORAGE_DIR ?? "storage");

function localPath(p: string) {
  const full = resolve(join(ROOT, p));
  if (!full.startsWith(ROOT + "/")) throw new Error("Invalid storage path");
  return full;
}

const local: Storage = {
  kind: "local",
  async put(p, data) { const f = localPath(p); await mkdir(dirname(f), { recursive: true }); await writeFile(f, data); },
  async get(p) { return readFile(localPath(p)); },
  async remove(p) { await rm(localPath(p), { force: true }); },
};

async function supabaseStorage(): Promise<Storage> {
  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const bucket = sb.storage.from("documents");
  return {
    kind: "supabase",
    async put(p, data, contentType) { const { error } = await bucket.upload(p, data, { contentType, upsert: false }); if (error) throw error; },
    async get(p) { const { data, error } = await bucket.download(p); if (error || !data) throw error ?? new Error("Not found"); return Buffer.from(await data.arrayBuffer()); },
    async remove(p) { const { error } = await bucket.remove([p]); if (error) throw error; },
  };
}

export async function storage(): Promise<Storage> {
  return process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? supabaseStorage() : local;
}

export const ALLOWED_MIME = ["application/pdf", "image/png", "image/jpeg", "image/webp", "image/heic", "text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];
export const MAX_BYTES = 10 * 1024 * 1024;

export function safeFileName(name: string) {
  return name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-100) || "file";
}
