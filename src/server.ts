import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  killProcessTree,
  runExternalValidator,
  type ExternalValidatorConfig,
  type ExternalValidatorFn,
} from "./external-validator.ts";
import {
  loadBalanceProject,
  schemaReference,
  type PostSaveHook,
} from "./project.ts";
import type { DraftObject, FieldSchema } from "./schema.ts";
import { createAjvValidator, type BalanceIssue } from "./validate.ts";

export interface BalanceEditorServerOptions {
  /** Replaces the discovered per-file schemas. */
  schema?: FieldSchema;
  /** Replaces the manifest `validateCommand`. */
  validator?: ExternalValidatorConfig | ExternalValidatorFn;
  /** Defaults for the manifest `projectId` and `labels`. */
  projectId?: string;
  labels?: Record<string, string>;
  onError?: (message: string) => void;
  /** Per postSave hook; a hook still running after it is aborted. Defaults to 15s. */
  postSaveTimeoutMs?: number;
}

type SaveRequest = {
  files: { domain: string; revision: string; data: DraftObject }[];
};

const validateSaveRequest = createAjvValidator<SaveRequest>({
  type: "object",
  required: ["files"],
  properties: {
    files: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["domain", "revision", "data"],
        properties: {
          domain: { type: "string" },
          revision: { type: "string" },
          data: { type: "object" },
        },
      },
    },
  },
});

function parseSaveRequest(body: unknown): SaveRequest | undefined {
  const result = validateSaveRequest(body as DraftObject);
  if (!result.success) return undefined;
  const { files } = result.data;
  const domains = new Set(files.map(({ domain }) => domain));
  return domains.size === files.length ? result.data : undefined;
}

const DEFAULT_POST_SAVE_TIMEOUT_MS = 15_000;

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

function formatIssueSummary(issues: BalanceIssue[]): string {
  const first = issues[0];
  if (!first) return "The project would have an invalid balance.";
  const where = first.path.length ? `${first.path.join(".")}: ` : "";
  return `The project would have an invalid balance. ${where}${first.message}`;
}

function revision(source: string): string {
  return createHash("sha256").update(source).digest("hex");
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024 * 1024) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

function runCommandHook(
  command: string,
  cwd: string,
  payload: string,
  timeoutMs: number,
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, {
      shell: true,
      cwd,
      stdio: ["pipe", "ignore", "pipe"],
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child, () =>
        reject(
          new Error(`postSave "${command}" timed out after ${timeoutMs}ms`),
        ),
      );
    }, timeoutMs);
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `postSave "${command}" exited with ${code}: ${stderr.trim()}`,
          ),
        );
    });
    child.stdin.end(payload);
  });
}

async function runPostSaveHooks(
  hooks: PostSaveHook[],
  cwd: string,
  payload: string,
  timeoutMs: number,
  onError?: (message: string) => void,
): Promise<void> {
  for (const hook of hooks) {
    try {
      if ("command" in hook) {
        await runCommandHook(hook.command, cwd, payload, timeoutMs);
        continue;
      }
      const response = await fetch(hook.webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(
          `postSave webhook ${hook.webhook} answered ${response.status}`,
        );
      }
    } catch (error) {
      onError?.(String(error));
    }
  }
}

export function createBalanceRequestHandler(
  dataDirectory: string,
  options?: BalanceEditorServerOptions,
) {
  let pendingSave: Promise<void> = Promise.resolve();
  const load = () => loadBalanceProject(dataDirectory, options?.schema);

  async function save(
    { files }: SaveRequest,
    response: ServerResponse,
  ): Promise<void> {
    const project = await load();
    const sources = project.files;
    if (
      files.some(
        ({ domain }) => !sources.some((entry) => entry.domain === domain),
      )
    ) {
      reply(response, 400, { error: "Invalid save request." });
      return;
    }
    // `$schema` is an editor hint, not data: validate without it and restore it on write.
    const withoutSchema = (data: unknown) => {
      const { $schema: _, ...rest } = data as DraftObject;
      return rest;
    };
    const config: DraftObject = Object.fromEntries(
      sources.map((entry) => [entry.domain, withoutSchema(entry.data)]),
    );
    const targets = files.map(({ domain, revision: expected, data }) => {
      const current = sources.find((entry) => entry.domain === domain)!;
      config[domain] = withoutSchema(data);
      return { domain, current, stale: revision(current.source) !== expected };
    });
    const stale = targets.find((target) => target.stale);
    if (stale) {
      reply(response, 409, {
        error: `${stale.domain}.json changed on disk. Reload the editor before saving again.`,
      });
      return;
    }

    const result = createAjvValidator<DraftObject>(project.schema)(config);
    if (!result.success) {
      reply(response, 422, {
        error: formatIssueSummary(result.issues),
        issues: result.issues,
      });
      return;
    }
    const validatedConfig = result.data;

    const { validateCommand } = project.manifest;
    const validator =
      options?.validator ??
      (validateCommand
        ? {
            type: "command" as const,
            command: validateCommand,
            cwd: dataDirectory,
          }
        : undefined);
    if (validator) {
      const externalIssues = await runExternalValidator(
        validator,
        validatedConfig,
      );
      if (externalIssues.length) {
        reply(response, 422, {
          error: formatIssueSummary(externalIssues),
          issues: externalIssues,
        });
        return;
      }
    }

    const writes = targets.map(({ domain, current }) => ({
      domain,
      path: current.path,
      source:
        JSON.stringify(
          {
            ...(schemaReference(current.data) && {
              $schema: schemaReference(current.data),
            }),
            ...(validatedConfig[domain] as DraftObject),
          },
          null,
          2,
        ) + "\n",
      temporary: `${current.path}.${randomUUID()}.tmp`,
    }));
    try {
      for (const write of writes) {
        await writeFile(write.temporary, write.source, { flag: "wx" });
      }
      const unchanged = await Promise.all(
        sources.map(
          async (entry) =>
            (await readFile(entry.path, "utf8")) === entry.source,
        ),
      );
      if (unchanged.includes(false)) {
        reply(response, 409, {
          error: "Project balance files changed during save. Try again.",
        });
        return;
      }
      const renamed: typeof writes = [];
      try {
        for (const write of writes) {
          await rename(write.temporary, write.path);
          renamed.push(write);
        }
      } catch (error) {
        // Put back files already replaced so a failed save never lands half-way.
        for (const write of renamed) {
          const original = sources.find(({ path }) => path === write.path)!;
          await writeFile(write.path, original.source);
        }
        throw error;
      }
    } finally {
      await Promise.all(
        writes.map(({ temporary }) => rm(temporary, { force: true })),
      );
    }
    reply(response, 200, {
      revisions: Object.fromEntries(
        writes.map(({ domain, source }) => [domain, revision(source)]),
      ),
    });
    const hooks = project.manifest.postSave ?? [];
    if (hooks.length) {
      // Hooks run after the reply so a slow engine refresh never blocks the editor.
      void runPostSaveHooks(
        hooks,
        dataDirectory,
        JSON.stringify({
          projectId: project.manifest.projectId ?? options?.projectId,
          files: writes.map(({ domain, path }) => ({ domain, path })),
        }),
        options?.postSaveTimeoutMs ?? DEFAULT_POST_SAVE_TIMEOUT_MS,
        options?.onError,
      );
    }
  }

  return async (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ): Promise<void> => {
    if (request.url !== "/api/balance") return next();
    const host = request.headers.host;
    if (!host || !LOCAL_HOST.test(host)) {
      reply(response, 403, {
        error: "Open the editor at its local address.",
      });
      return;
    }
    try {
      if (request.method === "GET") {
        const { manifest, files, schema } = await load();
        reply(response, 200, {
          config: Object.fromEntries(
            files.map(({ domain, data }) => [domain, data]),
          ),
          revisions: Object.fromEntries(
            files.map(({ domain, source }) => [domain, revision(source)]),
          ),
          schema,
          projectId: manifest.projectId ?? options?.projectId,
          labels: { ...options?.labels, ...manifest.labels },
        });
        return;
      }
      if (request.method !== "PUT") {
        reply(response, 405, { error: "Unsupported request method." });
        return;
      }
      if (
        request.headers.origin !== `http://${host}` ||
        request.headers["content-type"] !== "application/json"
      ) {
        reply(response, 403, { error: "Save from the local editor page." });
        return;
      }
      const saveRequest = parseSaveRequest(await readBody(request));
      if (!saveRequest) {
        reply(response, 400, { error: "Invalid save request." });
        return;
      }
      const queued = pendingSave.then(() => save(saveRequest, response));
      pendingSave = queued.catch(() => {});
      await queued;
    } catch (error) {
      options?.onError?.(String(error));
      reply(response, 500, {
        error: "Could not read or write the project balance files.",
      });
    }
  };
}
