import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadBalanceProject } from "./project.ts";
import {
  createBalanceRequestHandler,
  type BalanceEditorServerOptions,
} from "./server.ts";

const tempDirs: string[] = [];
const servers: Server[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "balance-server-"));
  tempDirs.push(dir);
  return dir;
}

async function startServer(
  dataDir: string,
  options?: BalanceEditorServerOptions,
): Promise<{ baseUrl: string; host: string }> {
  const handler = createBalanceRequestHandler(dataDir, options);
  const server = createServer((req, res) => {
    void handler(req, res, () => {
      res.writeHead(404);
      res.end();
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected TCP address");
  }
  const host = `127.0.0.1:${addr.port}`;
  return { baseUrl: `http://${host}`, host };
}

afterEach(async () => {
  while (servers.length) {
    const server = servers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  while (tempDirs.length) {
    // Windows releases a killed hook's hold on its cwd a moment after taskkill returns.
    rmSync(tempDirs.pop()!, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
  }
});

describe("balance-editor-server validation & save", () => {
  const schema = {
    type: "object",
    properties: {
      run: {
        type: "object",
        required: ["reelCount"],
        properties: {
          $schema: { type: "string" },
          reelCount: { type: "integer", minimum: 1 },
        },
      },
      shop: {
        type: "object",
        required: ["rerollCost"],
        properties: {
          rerollCost: { type: "integer", minimum: 0 },
        },
      },
    },
  };

  it("rejects Ajv schema errors with HTTP 422 and mapped issues without touching disk", async () => {
    const dir = makeTempDir();
    const runPath = join(dir, "run.json");
    const shopPath = join(dir, "shop.json");
    const initialRun =
      JSON.stringify({ $schema: "./run.schema.json", reelCount: 3 }, null, 2) +
      "\n";
    const initialShop = JSON.stringify({ rerollCost: 5 }, null, 2) + "\n";
    writeFileSync(runPath, initialRun);
    writeFileSync(shopPath, initialShop);

    const { baseUrl } = await startServer(dir, { schema });
    const getRes = await fetch(`${baseUrl}/api/balance`);
    expect(getRes.status).toBe(200);
    const { revisions } = (await getRes.json()) as {
      revisions: Record<string, string>;
    };

    const putRes = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({
        files: [
          {
            domain: "run",
            revision: revisions.run,
            data: { reelCount: 0 },
          },
        ],
      }),
    });

    expect(putRes.status).toBe(422);
    const body = (await putRes.json()) as {
      error: string;
      issues: { path: PropertyKey[]; message: string }[];
    };
    expect(body.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["run", "reelCount"] }),
      ]),
    );
    expect(readFileSync(runPath, "utf8")).toBe(initialRun);
  });

  it("rejects external validator (function and CLI command) failures with HTTP 422 without touching disk", async () => {
    const dir = makeTempDir();
    const runPath = join(dir, "run.json");
    const shopPath = join(dir, "shop.json");
    const initialRun = JSON.stringify({ reelCount: 3 }, null, 2) + "\n";
    const initialShop = JSON.stringify({ rerollCost: 5 }, null, 2) + "\n";
    writeFileSync(runPath, initialRun);
    writeFileSync(shopPath, initialShop);

    const cliScript = join(dir, "ext-val.mjs");
    writeFileSync(
      cliScript,
      `let input = "";
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) input += chunk;
      const cfg = JSON.parse(input);
      if (cfg.shop.rerollCost < cfg.run.reelCount) {
        process.stdout.write(JSON.stringify({
          issues: [{ path: "/shop/rerollCost", message: "rerollCost must be >= reelCount" }]
        }));
        process.exit(1);
      }
      process.exit(0);\n`,
    );

    // 1. Test CLI command validator
    const { baseUrl } = await startServer(dir, {
      schema,
      validator: {
        type: "command",
        command: `"${process.execPath}" "${cliScript}"`,
        cwd: dir,
      },
    });
    const { revisions } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as {
      revisions: Record<string, string>;
    };

    const failRes = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({
        files: [
          { domain: "shop", revision: revisions.shop, data: { rerollCost: 2 } },
        ],
      }),
    });
    expect(failRes.status).toBe(422);
    const failBody = (await failRes.json()) as {
      issues: { path: PropertyKey[]; message: string }[];
    };
    expect(failBody.issues).toEqual([
      {
        path: ["shop", "rerollCost"],
        message: "rerollCost must be >= reelCount",
      },
    ]);
    expect(readFileSync(shopPath, "utf8")).toBe(initialShop);

    // 2. Test function validator
    const { baseUrl: fnUrl } = await startServer(dir, {
      schema,
      validator: () => [{ path: ["run", "reelCount"], message: "Fn rejected" }],
    });
    const fnRes = await fetch(`${fnUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: fnUrl },
      body: JSON.stringify({
        files: [
          { domain: "run", revision: revisions.run, data: { reelCount: 4 } },
        ],
      }),
    });
    expect(fnRes.status).toBe(422);
    const fnBody = (await fnRes.json()) as {
      issues: { path: PropertyKey[]; message: string }[];
    };
    expect(fnBody.issues).toEqual([
      { path: ["run", "reelCount"], message: "Fn rejected" },
    ]);
    expect(readFileSync(runPath, "utf8")).toBe(initialRun);
  });

  it("writes files atomically and returns HTTP 200 + revisions when schema and external validator pass", async () => {
    const dir = makeTempDir();
    const runPath = join(dir, "run.json");
    const shopPath = join(dir, "shop.json");
    writeFileSync(
      runPath,
      JSON.stringify({ $schema: "./run.schema.json", reelCount: 3 }, null, 2) +
        "\n",
    );
    writeFileSync(shopPath, JSON.stringify({ rerollCost: 5 }, null, 2) + "\n");

    const { baseUrl } = await startServer(dir, {
      schema,
      validator: () => [],
    });
    const { revisions } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as {
      revisions: Record<string, string>;
    };

    const okRes = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({
        files: [
          { domain: "run", revision: revisions.run, data: { reelCount: 4 } },
        ],
      }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      revisions: Record<string, string>;
    };
    expect(okBody.revisions.run).toBeTruthy();
    expect(okBody.revisions.run).not.toBe(revisions.run);

    expect(JSON.parse(readFileSync(runPath, "utf8"))).toEqual({
      $schema: "./run.schema.json",
      reelCount: 4,
    });
  });
});

describe("balance-editor-server discovery", () => {
  it("discovers *.json files, resolves relative $schema and infers missing schemas", async () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "run.schema.json"),
      JSON.stringify({
        type: "object",
        properties: { reelCount: { $ref: "#/$defs/count" } },
        $defs: { count: { type: "integer", minimum: 1 } },
      }),
    );
    writeFileSync(
      join(dir, "run.json"),
      JSON.stringify({ $schema: "./run.schema.json", reelCount: 3 }),
    );
    writeFileSync(join(dir, "shop.json"), JSON.stringify({ rerollCost: 5 }));

    const { baseUrl } = await startServer(dir);
    const body = (await (await fetch(`${baseUrl}/api/balance`)).json()) as {
      config: Record<string, unknown>;
      revisions: Record<string, string>;
      schema: { properties: Record<string, unknown> };
    };

    expect(Object.keys(body.config).sort()).toEqual(["run", "shop"]);
    expect(Object.keys(body.revisions).sort()).toEqual(["run", "shop"]);
    expect(body.schema.properties.shop).toEqual({
      type: "object",
      properties: { rerollCost: { type: "integer" } },
      required: ["rerollCost"],
    });

    const putRes = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({
        files: [
          {
            domain: "run",
            revision: body.revisions.run,
            data: { reelCount: 0 },
          },
        ],
      }),
    });
    expect(putRes.status).toBe(422);
    const { issues } = (await putRes.json()) as {
      issues: { path: PropertyKey[] }[];
    };
    expect(issues[0]?.path).toEqual(["run", "reelCount"]);
  });

  it("applies balance-editor.json globs, schema mappings, labels, validateCommand and postSave hooks", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "data"));
    mkdirSync(join(dir, "schemas"));
    writeFileSync(join(dir, "other.json"), JSON.stringify({ ignored: true }));
    writeFileSync(join(dir, "data", "units.json"), JSON.stringify({ hp: 10 }));
    writeFileSync(
      join(dir, "schemas", "units.json"),
      JSON.stringify({
        type: "object",
        properties: { hp: { type: "integer", minimum: 1 } },
      }),
    );
    writeFileSync(
      join(dir, "validate.mjs"),
      `let input = "";
      for await (const chunk of process.stdin) input += chunk;
      const hp = JSON.parse(input)["data/units"].hp;
      if (hp > 100) {
        process.stdout.write(JSON.stringify([{ path: "/data~1units/hp", message: "hp too high" }]));
        process.exit(1);
      }\n`,
    );
    writeFileSync(
      join(dir, "hook.mjs"),
      `import { writeFileSync } from "node:fs";
      let input = "";
      for await (const chunk of process.stdin) input += chunk;
      writeFileSync("hook-output.json", input);\n`,
    );

    const webhookBodies: unknown[] = [];
    const webhook = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      webhookBodies.push(JSON.parse(body));
      res.end();
    });
    servers.push(webhook);
    await new Promise<void>((resolve) =>
      webhook.listen(0, "127.0.0.1", resolve),
    );
    const webhookPort = (webhook.address() as { port: number }).port;

    const node = `"${process.execPath}"`;
    writeFileSync(
      join(dir, "balance-editor.json"),
      JSON.stringify({
        projectId: "demo",
        files: ["data/*.json"],
        schemas: { "data/units.json": "schemas/units.json" },
        labels: { hp: "HP" },
        validateCommand: `${node} validate.mjs`,
        postSave: [
          { command: `${node} hook.mjs` },
          { webhook: `http://127.0.0.1:${webhookPort}/saved` },
        ],
      }),
    );

    const { baseUrl } = await startServer(dir);
    const body = (await (await fetch(`${baseUrl}/api/balance`)).json()) as {
      config: Record<string, unknown>;
      revisions: Record<string, string>;
      schema: { properties: Record<string, unknown> };
      projectId: string;
      labels: Record<string, string>;
    };
    expect(body.config).toEqual({ "data/units": { hp: 10 } });
    expect(body.projectId).toBe("demo");
    expect(body.labels).toEqual({ hp: "HP" });
    expect(body.schema.properties["data/units"]).toEqual({
      type: "object",
      properties: { hp: { type: "integer", minimum: 1 } },
    });

    const put = (hp: number) =>
      fetch(`${baseUrl}/api/balance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify({
          files: [
            {
              domain: "data/units",
              revision: body.revisions["data/units"],
              data: { hp },
            },
          ],
        }),
      });

    const rejected = await put(200);
    expect(rejected.status).toBe(422);
    expect(((await rejected.json()) as { issues: unknown }).issues).toEqual([
      { path: ["data/units", "hp"], message: "hp too high" },
    ]);

    expect((await put(50)).status).toBe(200);
    const expectedPayload = {
      projectId: "demo",
      files: [{ domain: "data/units", path: join(dir, "data/units.json") }],
    };
    await vi.waitFor(() => {
      expect(existsSync(join(dir, "hook-output.json"))).toBe(true);
      expect(webhookBodies).toEqual([expectedPayload]);
    });
    expect(
      JSON.parse(readFileSync(join(dir, "hook-output.json"), "utf8")),
    ).toEqual(expectedPayload);
    expect(
      JSON.parse(readFileSync(join(dir, "data", "units.json"), "utf8")),
    ).toEqual({
      hp: 50,
    });
  });

  async function saveWithHooks(postSave: unknown[]) {
    const dir = makeTempDir();
    writeFileSync(join(dir, "units.json"), JSON.stringify({ hp: 10 }));
    writeFileSync(
      join(dir, "hook.mjs"),
      `import { writeFileSync } from "node:fs";
      writeFileSync("hook-ran", "");\n`,
    );
    writeFileSync(
      join(dir, "balance-editor.json"),
      JSON.stringify({
        postSave: [...postSave, { command: `"${process.execPath}" hook.mjs` }],
      }),
    );
    const errors: string[] = [];
    const { baseUrl } = await startServer(dir, {
      postSaveTimeoutMs: 300,
      onError: (message) => errors.push(message),
    });
    const { revisions } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as { revisions: Record<string, string> };
    const res = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({
        files: [
          { domain: "units", revision: revisions.units, data: { hp: 11 } },
        ],
      }),
    });
    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(existsSync(join(dir, "hook-ran"))).toBe(true),
    );
    return { errors, dir };
  }

  it("aborts a postSave webhook that never answers and runs the next hook", async () => {
    const hanging = createServer(() => {});
    servers.push(hanging);
    await new Promise<void>((resolve) =>
      hanging.listen(0, "127.0.0.1", resolve),
    );
    const { port } = hanging.address() as { port: number };

    const { errors } = await saveWithHooks([
      { webhook: `http://127.0.0.1:${port}/saved` },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/timeout|timed out/);
  });

  it("kills a postSave command that never exits and runs the next hook", async () => {
    const { errors, dir } = await saveWithHooks([
      {
        command: `"${process.execPath}" -e "require('fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000)"`,
      },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/timeout|timed out/);
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

describe("balance-editor-server project boundaries", () => {
  it("never discovers files outside the project directory", async () => {
    const parent = makeTempDir();
    const dir = join(parent, "project");
    mkdirSync(dir);
    writeFileSync(join(parent, "outside.json"), JSON.stringify({ secret: 1 }));
    writeFileSync(join(dir, "inside.json"), JSON.stringify({ value: 1 }));
    writeFileSync(
      join(dir, "balance-editor.json"),
      JSON.stringify({ files: ["../*.json", "*.json"] }),
    );

    const { baseUrl } = await startServer(dir);
    const { config } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as {
      config: Record<string, unknown>;
    };

    expect(Object.keys(config)).toEqual(["inside"]);
  });

  it("orders domains by the manifest files patterns", async () => {
    const dir = makeTempDir();
    for (const name of ["enemies", "rings", "symbols"]) {
      writeFileSync(join(dir, `${name}.json`), JSON.stringify({ value: 1 }));
    }
    writeFileSync(
      join(dir, "balance-editor.json"),
      JSON.stringify({ files: ["symbols.json", "*.json"] }),
    );

    const { baseUrl } = await startServer(dir);
    const { config, schema } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as {
      config: Record<string, unknown>;
      schema: { properties: Record<string, unknown> };
    };

    expect(Object.keys(config)).toEqual(["symbols", "enemies", "rings"]);
    expect(Object.keys(schema.properties)).toEqual([
      "symbols",
      "enemies",
      "rings",
    ]);
  });

  it("validates data without its $schema hint so strict schemas still save", async () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "run.schema.json"),
      JSON.stringify({
        type: "object",
        additionalProperties: false,
        properties: { reelCount: { type: "integer" } },
      }),
    );
    const path = join(dir, "run.json");
    writeFileSync(
      path,
      JSON.stringify({ $schema: "./run.schema.json", reelCount: 3 }),
    );

    const { baseUrl } = await startServer(dir);
    const { revisions } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as {
      revisions: Record<string, string>;
    };
    const res = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({
        files: [
          { domain: "run", revision: revisions.run, data: { reelCount: 4 } },
        ],
      }),
    });

    expect(res.status).toBe(200);
    expect(readFileSync(path, "utf8")).toBe(
      JSON.stringify({ $schema: "./run.schema.json", reelCount: 4 }, null, 2) +
        "\n",
    );
  });
});

describe("balance-editor-server guards", () => {
  async function seeded() {
    const dir = makeTempDir();
    const path = join(dir, "run.json");
    writeFileSync(path, JSON.stringify({ reelCount: 3 }));
    const server = await startServer(dir);
    const { revisions } = (await (
      await fetch(`${server.baseUrl}/api/balance`)
    ).json()) as {
      revisions: Record<string, string>;
    };
    return { ...server, path, revision: revisions.run! };
  }

  const saveBody = (revision: string) =>
    JSON.stringify({
      files: [{ domain: "run", revision, data: { reelCount: 4 } }],
    });

  it("rejects saves with HTTP 409 when the file changed on disk since it was read", async () => {
    const { baseUrl, path, revision } = await seeded();
    writeFileSync(path, JSON.stringify({ reelCount: 9 }));

    const res = await fetch(`${baseUrl}/api/balance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: saveBody(revision),
    });

    expect(res.status).toBe(409);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ reelCount: 9 });
  });

  it("rejects non-local hosts and cross-origin saves with HTTP 403", async () => {
    const { baseUrl, path, revision } = await seeded();
    const port = new URL(baseUrl).port;
    const status = (headers: Record<string, string>, method = "PUT") =>
      new Promise<number>((resolve, reject) => {
        const req = request(
          { host: "127.0.0.1", port, path: "/api/balance", method, headers },
          (res) => {
            res.resume();
            resolve(res.statusCode!);
          },
        );
        req.on("error", reject);
        req.end(method === "PUT" ? saveBody(revision) : undefined);
      });

    expect(await status({ Host: `evil.example:${port}` }, "GET")).toBe(403);
    expect(await status({ Host: `localhost:${port}` }, "GET")).toBe(200);
    expect(
      await status({
        "Content-Type": "application/json",
        Origin: "http://evil.example",
      }),
    ).toBe(403);
    expect(
      await status({ "Content-Type": "application/json", Origin: baseUrl }),
    ).toBe(200);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ reelCount: 4 });
  });
});

describe("request and manifest shape checks", () => {
  it("rejects malformed save requests with HTTP 400 without touching disk", async () => {
    const dir = makeTempDir();
    const path = join(dir, "run.json");
    writeFileSync(path, JSON.stringify({ reelCount: 3 }));
    const { baseUrl } = await startServer(dir);
    const { revisions } = (await (
      await fetch(`${baseUrl}/api/balance`)
    ).json()) as { revisions: Record<string, string> };
    const file = { domain: "run", revision: revisions.run, data: {} };

    for (const body of [
      null,
      [],
      {},
      { files: [] },
      { files: [{ ...file, data: [] }] },
      { files: [{ ...file, revision: 1 }] },
      { files: [file, file] },
    ]) {
      const res = await fetch(`${baseUrl}/api/balance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify(body),
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ reelCount: 3 });
  });

  it.each([
    [{ files: [] }, "files"],
    [
      { postSave: [{ webhook: "http://[" }] },
      "postSave.0.webhook must be a URL",
    ],
    [{ postSave: [{ command: "x", extra: 1 }] }, "postSave.0.extra"],
    [{ postSave: [{}] }, "postSave.0"],
    [{ unknownKey: true }, "unknownKey"],
  ])(
    "fails to load a balance-editor.json of %j naming %s",
    async (manifest, field) => {
      const dir = makeTempDir();
      writeFileSync(join(dir, "balance-editor.json"), JSON.stringify(manifest));

      const error = await loadBalanceProject(dir).catch((e: Error) => e);
      expect(String(error)).toContain("Invalid balance-editor.json:");
      expect(String(error)).toContain(field);
    },
  );
});
