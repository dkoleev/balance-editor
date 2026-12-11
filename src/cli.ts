#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { createBalanceRequestHandler } from "./server.ts";

export const DEFAULT_UI_DIRECTORY = fileURLToPath(
  new URL("../dist/ui/", import.meta.url),
);

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export interface BalanceEditorCliOptions {
  host?: string;
  /** 8081 by default because Google OAuth matches the origin including the port. */
  port?: number;
  uiDirectory?: string;
}

export async function startBalanceEditor(
  dataDirectory: string,
  {
    host = "127.0.0.1",
    port = 8081,
    uiDirectory = DEFAULT_UI_DIRECTORY,
  }: BalanceEditorCliOptions = {},
): Promise<Server> {
  const api = createBalanceRequestHandler(dataDirectory, {
    onError: (message) => console.error(message),
  });

  async function serveStatic(url: string, response: ServerResponse) {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(url, "http://local").pathname);
    } catch {
      pathname = "";
    }
    const path = resolve(
      uiDirectory,
      `.${pathname === "/" ? "/index.html" : pathname}`,
    );
    const inside = relative(uiDirectory, path);
    try {
      if (!pathname || inside.startsWith("..") || isAbsolute(inside))
        throw new Error();
      const body = await readFile(path);
      response.writeHead(200, {
        "Content-Type":
          CONTENT_TYPES[extname(path)] ?? "application/octet-stream",
      });
      response.end(body);
    } catch {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not found");
    }
  }

  const server = createServer((request, response) => {
    void api(
      request,
      response,
      () => void serveStatic(request.url ?? "/", response),
    );
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolveListen());
  });
  return server;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: "string", default: "127.0.0.1" },
      port: { type: "string", default: "8081" },
      ui: { type: "string", default: DEFAULT_UI_DIRECTORY },
      open: { type: "boolean", default: true },
    },
    allowNegative: true,
  });
  const directory = resolve(positionals[0] ?? ".");
  try {
    await readFile(join(values.ui, "index.html"));
  } catch {
    console.error(
      `No editor UI in ${values.ui}. Reinstall @dkoleev/balance-editor or pass --ui <built editor directory>.`,
    );
    process.exit(1);
  }
  const server = await startBalanceEditor(directory, {
    host: values.host,
    port: Number(values.port),
    uiDirectory: values.ui,
  });
  const { port } = server.address() as { port: number };
  const shownHost = values.host.includes(":")
    ? `[${values.host}]`
    : values.host;
  const url = `http://${shownHost}:${port}/`;
  console.log(`Balance Editor for ${directory}:\n  ${url}`);
  if (values.open) {
    const [command, ...args] =
      process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : [process.platform === "darwin" ? "open" : "xdg-open", url];
    // A missing browser opener (headless Linux) must not stop the server.
    spawn(command, args, { stdio: "ignore", detached: true })
      .on("error", () => {})
      .unref();
  }
}
