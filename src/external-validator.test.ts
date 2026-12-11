import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  normalizeExternalIssues,
  normalizeIssuePath,
  runExternalValidator,
} from "./external-validator.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "balance-ext-val-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("normalizeIssuePath", () => {
  it("normalizes array paths, JSON pointers, dot-paths, and empty strings", () => {
    expect(normalizeIssuePath(["enemies", "rosterOrder", 0])).toEqual([
      "enemies",
      "rosterOrder",
      0,
    ]);
    expect(normalizeIssuePath("/enemies/rosterOrder/0")).toEqual([
      "enemies",
      "rosterOrder",
      0,
    ]);
    expect(normalizeIssuePath("/a~1b/c~0d")).toEqual(["a/b", "c~d"]);
    expect(normalizeIssuePath("enemies.rosterOrder.12")).toEqual([
      "enemies",
      "rosterOrder",
      12,
    ]);
    expect(normalizeIssuePath("")).toEqual([]);
  });
});

describe("normalizeExternalIssues", () => {
  it("accepts array, { issues }, or { success, issues } payloads", () => {
    expect(
      normalizeExternalIssues([{ path: "run.reelCount", message: "too low" }]),
    ).toEqual([{ path: ["run", "reelCount"], message: "too low" }]);

    expect(
      normalizeExternalIssues({
        issues: [{ path: "/run/reelCount", message: "bad" }],
      }),
    ).toEqual([{ path: ["run", "reelCount"], message: "bad" }]);

    expect(
      normalizeExternalIssues({
        success: false,
        issues: [{ path: ["run", "reelCount"], message: "invalid" }],
      }),
    ).toEqual([{ path: ["run", "reelCount"], message: "invalid" }]);

    expect(normalizeExternalIssues({ success: true })).toEqual([]);
  });
});

describe("runExternalValidator", () => {
  it("executes a function validator", async () => {
    const issues = await runExternalValidator(
      (config) =>
        config.valid
          ? []
          : [{ path: ["run", "reelCount"], message: "Invalid reelCount" }],
      { valid: false },
    );
    expect(issues).toEqual([
      { path: ["run", "reelCount"], message: "Invalid reelCount" },
    ]);
  });

  it("executes a JS module validator (sync and async)", async () => {
    const dir = makeTempDir();
    const syncModule = join(dir, "sync-validator.mjs");
    writeFileSync(
      syncModule,
      `export default function validate(config) {
        if (config.ok) return [];
        return [{ path: "enemies.rosterOrder.0", message: "Unknown enemy" }];
      }\n`,
    );

    expect(
      await runExternalValidator(
        { type: "module", modulePath: "./sync-validator.mjs", cwd: dir },
        { ok: true },
      ),
    ).toEqual([]);

    expect(
      await runExternalValidator(
        { type: "module", modulePath: "./sync-validator.mjs", cwd: dir },
        { ok: false },
      ),
    ).toEqual([
      { path: ["enemies", "rosterOrder", 0], message: "Unknown enemy" },
    ]);

    const asyncModule = join(dir, "async-validator.mjs");
    writeFileSync(
      asyncModule,
      `export async function validate(config) {
        return {
          success: false,
          issues: [{ path: "/run/reelCount", message: "Async failure" }],
        };
      }\n`,
    );

    expect(
      await runExternalValidator(
        { type: "module", modulePath: asyncModule },
        {},
      ),
    ).toEqual([{ path: ["run", "reelCount"], message: "Async failure" }]);
  });

  it("executes a CLI command validator with stdin JSON and maps stdout JSON issues", async () => {
    const dir = makeTempDir();
    const script = join(dir, "cli-validator.mjs");
    writeFileSync(
      script,
      `let input = "";
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) input += chunk;
      const config = JSON.parse(input);
      if (config.ok) {
        process.exit(0);
      }
      process.stdout.write(JSON.stringify({
        issues: [
          { path: "/enemies/rosterOrder/0", message: "Pointer issue" },
          { path: "run.reelCount", message: "Dot issue" },
          { path: ["shop", "rerollCost"], message: "Array issue" },
        ],
      }));
      process.exit(1);\n`,
    );

    const command = `"${process.execPath}" "${script}"`;

    expect(
      await runExternalValidator(
        { type: "command", command, cwd: dir },
        { ok: true },
      ),
    ).toEqual([]);

    expect(
      await runExternalValidator(
        { type: "command", command, cwd: dir },
        { ok: false },
      ),
    ).toEqual([
      { path: ["enemies", "rosterOrder", 0], message: "Pointer issue" },
      { path: ["run", "reelCount"], message: "Dot issue" },
      { path: ["shop", "rerollCost"], message: "Array issue" },
    ]);
  });

  it("falls back to stderr when CLI command exits non-zero without JSON output", async () => {
    const dir = makeTempDir();
    const script = join(dir, "stderr-validator.mjs");
    writeFileSync(
      script,
      `process.stderr.write("Cross-file invariant failed\\n");
      process.exit(2);\n`,
    );

    const command = `"${process.execPath}" "${script}"`;
    expect(
      await runExternalValidator({ type: "command", command, cwd: dir }, {}),
    ).toEqual([{ path: [], message: "Cross-file invariant failed" }]);
  });

  it("throws when CLI validator times out or JS module lacks a validator export", async () => {
    const dir = makeTempDir();
    const slowScript = join(dir, "slow-validator.mjs");
    writeFileSync(slowScript, "setTimeout(() => {}, 5000);\n");

    await expect(
      runExternalValidator(
        {
          type: "command",
          command: `"${process.execPath}" "${slowScript}"`,
          cwd: dir,
          timeoutMs: 50,
        },
        {},
      ),
    ).rejects.toThrow("timed out");

    const badModule = join(dir, "bad-validator.mjs");
    writeFileSync(badModule, "export const notAValidator = 123;\n");

    await expect(
      runExternalValidator({ type: "module", modulePath: badModule }, {}),
    ).rejects.toThrow("must export a default or validate function");
  });
});
