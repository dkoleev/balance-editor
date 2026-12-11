import Ajv, { type ErrorObject } from "ajv";
import Ajv2020 from "ajv/dist/2020.js";

import type { DraftObject, FieldPath, FieldSchema, Value } from "./schema.ts";

export interface BalanceIssue {
  path: FieldPath;
  message: string;
}

export type BalanceValidationResult<T> =
  | { success: true; data: T }
  | { success: false; issues: BalanceIssue[] };

export type BalanceValidator<T> = (
  draft: DraftObject,
) => BalanceValidationResult<T>;

export class BalanceSaveError extends Error {
  readonly issues: BalanceIssue[];

  constructor(message: string, issues: BalanceIssue[]) {
    super(message);
    this.name = "BalanceSaveError";
    this.issues = issues;
  }
}

export function unescapePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

function parseInstancePath(instancePath: string, root: Value): FieldPath {
  if (!instancePath) return [];
  const rawSegments = instancePath
    .slice(1)
    .split("/")
    .map(unescapePointerSegment);
  const path: PropertyKey[] = [];
  let cursor: unknown = root;
  for (const segment of rawSegments) {
    if (Array.isArray(cursor) && /^(0|[1-9]\d*)$/.test(segment)) {
      const index = Number(segment);
      path.push(index);
      cursor = cursor[index];
    } else {
      path.push(segment);
      cursor =
        cursor && typeof cursor === "object"
          ? (cursor as Record<string, unknown>)[segment]
          : undefined;
    }
  }
  return path;
}

function usesDraft2020(value: unknown, seen = new Set<unknown>()): boolean {
  if (!value || typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((item) => usesDraft2020(item, seen));
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.$schema === "string" &&
    record.$schema.includes("2020-12")
  ) {
    return true;
  }
  if ("$defs" in record || "prefixItems" in record) return true;
  return Object.values(record).some((child) => usesDraft2020(child, seen));
}

export function pathStartsWith(path: FieldPath, prefix: FieldPath): boolean {
  return (
    path.length >= prefix.length &&
    prefix.every((part, index) => path[index] === part)
  );
}

function mapAjvError(error: ErrorObject, root: Value): BalanceIssue {
  const path = [...parseInstancePath(error.instancePath, root)];
  const params = error.params as Record<string, unknown>;
  if (
    error.keyword === "required" &&
    typeof params.missingProperty === "string"
  ) {
    path.push(params.missingProperty);
  } else if (
    error.keyword === "additionalProperties" &&
    typeof params.additionalProperty === "string"
  ) {
    path.push(params.additionalProperty);
  }
  return {
    path,
    message: error.message ?? "Invalid value",
  };
}

function mapAjvErrors(
  errors: ErrorObject[] | null | undefined,
  root: Value,
): BalanceIssue[] {
  if (!errors?.length) return [];
  const mapped = errors.map((error) => ({
    keyword: error.keyword,
    issue: mapAjvError(error, root),
  }));

  const leafIssues = mapped
    .filter(({ keyword }) => keyword !== "anyOf" && keyword !== "oneOf")
    .map(({ issue }) => issue);

  const filtered = mapped
    .filter(({ keyword, issue }) => {
      if (keyword !== "anyOf" && keyword !== "oneOf") return true;
      return !leafIssues.some((leaf) => pathStartsWith(leaf.path, issue.path));
    })
    .map(({ issue }) => issue);

  const seen = new Set<string>();
  const unique: BalanceIssue[] = [];
  for (const issue of filtered) {
    const key = `${issue.path.map((part) => `${typeof part}:${String(part)}`).join("/")}\0${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(issue);
  }
  return unique;
}

/**
 * Compiles a JSON Schema into a synchronous {@link BalanceValidator} using Ajv.
 */
export function createAjvValidator<T extends DraftObject = DraftObject>(
  schema: FieldSchema | Record<string, unknown>,
): BalanceValidator<T> {
  const ajv = usesDraft2020(schema)
    ? new Ajv2020({ allErrors: true, strict: false })
    : new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  return (draft) => {
    const valid = validate(draft);
    if (valid) return { success: true, data: draft as T };
    return {
      success: false,
      issues: mapAjvErrors(validate.errors, draft),
    };
  };
}

/**
 * Compiles one Ajv validator per domain/file and prefixes every issue path with its domain key.
 */
export function createDomainAjvValidator<T extends DraftObject = DraftObject>(
  schemas: Record<string, FieldSchema | Record<string, unknown>>,
): BalanceValidator<T> {
  const validators = Object.entries(schemas).map(([domain, schema]) => ({
    domain,
    validate: createAjvValidator(schema),
  }));
  return (draft) => {
    const issues: BalanceIssue[] = [];
    for (const { domain, validate } of validators) {
      const domainValue = draft[domain];
      const target =
        domainValue === undefined
          ? ({} as DraftObject)
          : (domainValue as DraftObject);
      const result = validate(target);
      if (!result.success) {
        for (const issue of result.issues) {
          issues.push({
            path: [domain, ...issue.path],
            message: issue.message,
          });
        }
      }
    }
    return issues.length
      ? { success: false, issues }
      : { success: true, data: draft as T };
  };
}
