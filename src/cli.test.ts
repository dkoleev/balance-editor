import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { startBalanceEditor } from "./cli.ts";

const cleanup: (() => void)[] = [];

afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

function rawGet(port: number, path: string) {
  return new Promise<number>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path }, (res) => {
      res.resume();
      resolve(res.statusCode!);
    })
      .on("error", reject)
      .end();
  });
}

it("serves the built editor UI and the balance API without Vite", async () => {
  const root = mkdtempSync(join(tmpdir(), "balance-cli-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const ui = join(root, "ui");
  const data = join(root, "data");
  mkdirSync(join(ui, "assets"), { recursive: true });
  mkdirSync(data);
  writeFileSync(join(ui, "index.html"), "<title>Balance Config</title>");
  writeFileSync(join(ui, "assets", "app.js"), "console.log(1)");
  writeFileSync(join(root, "secret.txt"), "secret");
  writeFileSync(join(data, "run.json"), JSON.stringify({ reelCount: 3 }));

  const server: Server = await startBalanceEditor(data, {
    port: 0,
    uiDirectory: ui,
  });
  cleanup.push(() => server.close());
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;

  const page = await fetch(`${base}/`);
  expect(page.headers.get("content-type")).toMatch(/^text\/html/);
  expect(await page.text()).toBe("<title>Balance Config</title>");

  const script = await fetch(`${base}/assets/app.js?v=1`);
  expect(script.headers.get("content-type")).toMatch(/^text\/javascript/);

  const api = (await (await fetch(`${base}/api/balance`)).json()) as {
    config: unknown;
  };
  expect(api.config).toEqual({ run: { reelCount: 3 } });

  expect((await fetch(`${base}/missing.js`)).status).toBe(404);
  expect(await rawGet(port, "/../secret.txt")).toBe(404);
  expect(await rawGet(port, "/%2e%2e/secret.txt")).toBe(404);
});
