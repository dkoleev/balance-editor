import { execFile, spawn, type ChildProcess } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { DraftObject, FieldPath } from "./schema.ts";
import { unescapePointerSegment, type BalanceIssue } from "./validate.ts";

export type ExternalValidatorConfig =
  | { type: "command"; command: string; cwd?: string; timeoutMs?: number }
  | { type: "module"; modulePath: string; cwd?: string };

export interface ExternalValidationIssue {
  path: FieldPath | string;
  message: string;
}

export type ExternalValidatorFn = (
  config: DraftObject,
) => Promise<ExternalValidationIssue[]> | ExternalValidationIssue[];

const DEFAULT_TIMEOUT_MS = 15_000;
const WINDOWS_CLEANUP_TIMEOUT_MS = 5_000;

function toPathSegment(segment: string): PropertyKey {
  return /^(0|[1-9]\d*)$/.test(segment) ? Number(segment) : segment;
}

/**
 * Normalizes an array, JSON Pointer (`/a/0/b`), or dot-path (`a.0.b`) into a {@link FieldPath}.
 */
export function normalizeIssuePath(path: FieldPath | string): FieldPath {
  if (Array.isArray(path)) return [...path];
  if (typeof path !== "string" || !path.length) return [];
  if (path.startsWith("/")) {
    return path
      .slice(1)
      .split("/")
      .map((segment) => toPathSegment(unescapePointerSegment(segment)));
  }
  return path.split(".").map(toPathSegment);
}

function isIssueLike(
  value: unknown,
): value is { path?: FieldPath | string; message: string } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as { message?: unknown }).message === "string"
  );
}

/**
 * Normalizes validator output (`Issue[]`, `{ issues }`, or `{ success, issues }`) into {@link BalanceIssue[]}.
 */
export function normalizeExternalIssues(raw: unknown): BalanceIssue[] {
  if (!raw) return [];
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === "object" &&
        Array.isArray((raw as { issues?: unknown }).issues)
      ? (raw as { issues: unknown[] }).issues
      : [];
  return items.filter(isIssueLike).map((issue) => ({
    path: normalizeIssuePath(issue.path ?? []),
    message: issue.message,
  }));
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function runModuleValidator(
  config: Extract<ExternalValidatorConfig, { type: "module" }>,
  draft: DraftObject,
): Promise<BalanceIssue[]> {
  const absolutePath = resolve(config.cwd ?? process.cwd(), config.modulePath);
  const mod = (await import(pathToFileURL(absolutePath).href)) as {
    default?: (value: DraftObject) => unknown;
    validate?: (value: DraftObject) => unknown;
  };
  const fn = mod.default ?? mod.validate;
  if (typeof fn !== "function") {
    throw new Error(
      `External validator module "${config.modulePath}" must export a default or validate function.`,
    );
  }
  return normalizeExternalIssues(await fn(draft));
}

/**
 * Kills a shell-spawned child with its descendants, then calls `done`.
 */
export function killProcessTree(child: ChildProcess, done: () => void): void {
  if (process.platform === "win32" && child.pid !== undefined) {
    // Killing cmd.exe alone leaves the real process holding its working directory.
    const taskkill = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    execFile(
      taskkill,
      ["/pid", String(child.pid), "/t", "/f"],
      { timeout: WINDOWS_CLEANUP_TIMEOUT_MS },
      (killError) => {
        if (killError) child.kill();
        done();
      },
    );
    return;
  }
  child.kill();
  done();
}

async function runCommandValidator(
  config: Extract<ExternalValidatorConfig, { type: "command" }>,
  draft: DraftObject,
): Promise<BalanceIssue[]> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(config.command, {
      shell: true,
      cwd: config.cwd ?? process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const error = new Error(
        `External validator timed out after ${timeoutMs}ms.`,
      );
      killProcessTree(child, () => rejectPromise(error));
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(error);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const trimmedStdout = stdout.trim();
      const parsed = trimmedStdout ? tryParseJson(trimmedStdout) : undefined;
      const issues = normalizeExternalIssues(parsed);
      if (code === 0) {
        resolvePromise(issues);
        return;
      }
      if (issues.length) {
        resolvePromise(issues);
        return;
      }
      const message =
        stderr.trim() ||
        trimmedStdout ||
        `External validator exited with code ${code ?? "unknown"}.`;
      resolvePromise([{ path: [], message }]);
    });

    child.stdin.on("error", () => {
      // Child may exit early before reading all of stdin.
    });
    child.stdin.end(JSON.stringify(draft));
  });
}

/**
 * Executes a project-supplied validator function, JS module, or CLI command.
 */
export async function runExternalValidator(
  validator: ExternalValidatorConfig | ExternalValidatorFn,
  config: DraftObject,
): Promise<BalanceIssue[]> {
  if (typeof validator === "function") {
    return normalizeExternalIssues(await validator(config));
  }
  if (validator.type === "module") {
    return runModuleValidator(validator, config);
  }
  return runCommandValidator(validator, config);
}
