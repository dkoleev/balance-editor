import type { FieldPath } from "./fields.ts";

export interface BalanceChange {
  path: FieldPath;
  before: unknown;
  after: unknown;
}

export function diffBalance(
  baseline: unknown,
  draft: unknown,
): BalanceChange[] {
  const changes: BalanceChange[] = [];
  collect(baseline, draft, [], changes);
  return changes;
}

function collect(
  baseline: unknown,
  draft: unknown,
  path: FieldPath,
  changes: BalanceChange[],
): void {
  if (Object.is(baseline, draft)) return;
  if (
    typeof baseline === "object" &&
    typeof draft === "object" &&
    baseline &&
    draft &&
    Array.isArray(baseline) === Array.isArray(draft)
  ) {
    const before = baseline as Record<string, unknown>;
    const after = draft as Record<string, unknown>;
    for (const key of new Set([
      ...Object.keys(before),
      ...Object.keys(after),
    ])) {
      collect(
        before[key],
        after[key],
        [...path, Array.isArray(baseline) ? Number(key) : key],
        changes,
      );
    }
  } else {
    changes.push({ path, before: baseline, after: draft });
  }
}
