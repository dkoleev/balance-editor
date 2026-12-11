import { glob, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import { z } from "zod";

import { inferSchema, type FieldSchema } from "./schema.ts";

export const MANIFEST_FILE = "balance-editor.json";

const PostSaveHookSchema = z.union([
  z.object({ command: z.string().min(1) }).strict(),
  z.object({ webhook: z.url() }).strict(),
]);

const ManifestSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    files: z.array(z.string().min(1)).min(1).optional(),
    schemas: z.record(z.string(), z.string()).optional(),
    labels: z.record(z.string(), z.string()).optional(),
    validateCommand: z.string().min(1).optional(),
    postSave: z.array(PostSaveHookSchema).optional(),
  })
  .strict();

export type BalanceManifest = z.infer<typeof ManifestSchema>;
export type PostSaveHook = z.infer<typeof PostSaveHookSchema>;

export interface BalanceFile {
  file: string;
  domain: string;
  path: string;
  source: string;
  data: unknown;
}

export interface BalanceProject {
  manifest: BalanceManifest;
  files: BalanceFile[];
  schema: FieldSchema;
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readManifest(directory: string): Promise<BalanceManifest> {
  let raw: unknown;
  try {
    raw = await readJson(join(directory, MANIFEST_FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const result = ManifestSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(
      `Invalid ${MANIFEST_FILE}: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

const toPosix = (path: string) => path.replaceAll("\\", "/");

async function discoverFiles(
  directory: string,
  manifest: BalanceManifest,
): Promise<string[]> {
  const schemaFiles = new Set(
    Object.values(manifest.schemas ?? {}).map((path) =>
      toPosix(relative(directory, resolve(directory, path))),
    ),
  );
  const found = new Set<string>();
  // Pattern order is the domain order the editor shows; matches within one pattern are sorted.
  for (const pattern of manifest.files ?? ["*.json"]) {
    const matches: string[] = [];
    for await (const path of glob(pattern, { cwd: directory })) {
      const file = toPosix(path);
      if (
        !file.endsWith(".json") ||
        file.startsWith("../") ||
        isAbsolute(path) ||
        file === MANIFEST_FILE ||
        file.endsWith(".schema.json") ||
        schemaFiles.has(file)
      ) {
        continue;
      }
      matches.push(file);
    }
    for (const file of matches.sort()) found.add(file);
  }
  return [...found];
}

export function schemaReference(data: unknown): string | undefined {
  const reference =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as { $schema?: unknown }).$schema
      : undefined;
  return typeof reference === "string" ? reference : undefined;
}

async function schemaFor(
  directory: string,
  manifest: BalanceManifest,
  file: string,
  data: unknown,
): Promise<FieldSchema> {
  const mapped = manifest.schemas?.[file];
  if (mapped)
    return (await readJson(resolve(directory, mapped))) as FieldSchema;
  const reference = schemaReference(data);
  if (reference && !/^[a-z][a-z\d+.-]*:/i.test(reference)) {
    return (await readJson(
      resolve(directory, dirname(file), reference),
    )) as FieldSchema;
  }
  return inferSchema(data);
}

const escapePointer = (segment: string) =>
  segment.replaceAll("~", "~0").replaceAll("/", "~1");

/** Re-roots local `#...` refs so a file schema still resolves once nested under `properties/<domain>`. */
function nestSchema(value: unknown, prefix: string): unknown {
  if (Array.isArray(value))
    return value.map((item) => nestSchema(item, prefix));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === "$ref" &&
      typeof entry === "string" &&
      (entry === "#" || entry.startsWith("#/"))
        ? `${prefix}${entry.slice(1)}`
        : nestSchema(entry, prefix),
    ]),
  );
}

export async function loadBalanceProject(
  directory: string,
  schemaOverride?: FieldSchema,
): Promise<BalanceProject> {
  const manifest = await readManifest(directory);
  const files = await Promise.all(
    (await discoverFiles(directory, manifest)).map(async (file) => {
      const path = join(directory, file);
      const source = await readFile(path, "utf8");
      return {
        file,
        domain: file.slice(0, -".json".length),
        path,
        source,
        data: JSON.parse(source),
      };
    }),
  );
  if (schemaOverride) {
    return { manifest, files, schema: schemaOverride };
  }
  const properties: Record<string, FieldSchema> = {};
  for (const { file, domain, data } of files) {
    const {
      $schema: _,
      $id: __,
      ...schema
    } = (await schemaFor(directory, manifest, file, data)) as FieldSchema & {
      $id?: string;
    };
    properties[domain] = nestSchema(
      schema,
      `#/properties/${escapePointer(domain)}`,
    ) as FieldSchema;
  }
  return {
    manifest,
    files,
    schema: { type: "object", properties, required: Object.keys(properties) },
  };
}
