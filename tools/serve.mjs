// Local static server for AdLint Web Agent and the second-origin demo storefront.
// Fresh implementation for this project:
// - serves under /adlint-web-agent/ by default (subpath compatible),
// - sends Access-Control-Allow-Origin: * on public agent artifacts and data pack,
// - sends a restrictive Content-Security-Policy (no third-party scripts),
// - sends the reference runtime's sandbox-worker CSP on runtime/sandbox-worker.js,
// - never blocks framing of bridge/action-bridge.html,
// - logs no header values except Origin (never keys or cookie values).
import { appendFileSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { once } from "node:events";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
};

const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
const LLM_CONNECT = [
  "https://api.otari.ai",
  "https://eu.api.otari.ai",
  "https://openrouter.ai",
  "https://api.openai.com",
  "https://api.anthropic.com",
  "https://generativelanguage.googleapis.com",
  "https://api.groq.com",
].join(" ");

const PUBLIC_FILES = new Set([
  "agent-manifest.json",
  "adlint.network.json",
  "links.json",
  "agent-mcp.json",
  ".well-known/nsdeploy.json",
  ".well-known/nsdeploy-agent.json",
  "bridge/agent-manifest.json",
  "data/ad-specs.json",
  "data/policy-snapshot.json",
  "data/samples.json",
]);

function parseArgs(argv) {
  const options = {
    folder: ROOT,
    basePath: null,
    host: "127.0.0.1",
    port: 8081,
    openAs: null,
    log: null,
    mode: "site",
    peerOrigin: "http://127.0.0.1:8081",
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (["--folder", "--base-path", "--host", "--port", "--open-as", "--log", "--mode", "--peer-origin"].includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value.`);
      i += 1;
      if (arg === "--folder") options.folder = path.resolve(value);
      else if (arg === "--base-path") options.basePath = value;
      else if (arg === "--host") options.host = value;
      else if (arg === "--port") options.port = Number(value);
      else if (arg === "--open-as") options.openAs = value;
      else if (arg === "--log") options.log = value;
      else if (arg === "--mode") options.mode = value;
      else if (arg === "--peer-origin") options.peerOrigin = value;
    } else {
      if (options.folder === ROOT) options.folder = path.resolve(arg);
      else throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  if (!["site", "storefront"].includes(options.mode)) throw new Error("--mode must be site or storefront.");
  if (options.basePath === null) options.basePath = options.mode === "storefront" ? "/" : "/adlint-web-agent";
  if (!options.basePath.startsWith("/")) options.basePath = `/${options.basePath}`;
  options.basePath = options.basePath.replace(/\/+$/, "") || "/";
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error("--port needs a number from 0 to 65535.");
  return options;
}

const USAGE = `Usage: node tools/serve.mjs [--folder DIR] [--base-path /adlint-web-agent] [--port 8081] [--host 127.0.0.1] [--open-as HOST] [--log FILE] [--mode site|storefront] [--peer-origin URL]`;

class StaticServer {
  constructor(options) {
    this.options = options;
    this.root = null;
    this.server = null;
  }

  async start() {
    this.root = await realpath(this.options.folder);
    try {
      await stat(path.join(this.root, "agent-manifest.json"));
    } catch {
      if (this.options.mode === "site") console.error("Note: no agent-manifest.json in folder; other sites cannot call this network.");
    }
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) this.send(req, res, String(req.url).split("?")[0], 500, {}, "Server error");
      });
    });
    this.server.listen(this.options.port, this.options.host);
    await once(this.server, "listening");
    return this.server.address().port;
  }

  openUrl(port) {
    const host = this.options.openAs || this.options.host;
    const shown = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    const base = this.options.basePath === "/" ? "/" : `${this.options.basePath}/`;
    return `http://${shown}:${port}${base}`;
  }

  pageCsp() {
    if (this.options.mode === "storefront") {
      return [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "connect-src 'self' " + this.options.peerOrigin,
        `frame-src ${this.options.peerOrigin}`,
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
        "object-src 'none'",
      ].join("; ");
    }
    return [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "font-src 'self'",
      `connect-src 'self' ${LLM_CONNECT} http://127.0.0.1:* http://localhost:*`,
      "frame-src 'self'",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      "require-trusted-types-for 'script'",
      "trusted-types agentify-website",
    ].join("; ");
  }

  bridgeCsp() {
    return this.pageCsp().replace("frame-ancestors 'self'", "frame-ancestors *");
  }

  async handle(req, res) {
    let urlPath = "/";
    try {
      urlPath = new URL(req.url, "http://localhost").pathname;
    } catch {
      this.send(req, res, urlPath, 400, {}, "Bad request");
      return;
    }
    if (req.method === "OPTIONS") {
      const rel = this.relativePath(decodeURIComponent(urlPath));
      if (rel && PUBLIC_FILES.has(rel)) {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      }
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      this.send(req, res, urlPath, 405, { Allow: "GET, HEAD, OPTIONS" }, "Method not allowed");
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      this.send(req, res, urlPath, 400, {}, "Bad request");
      return;
    }
    const base = this.options.basePath;
    if (base !== "/" && decoded === "/") {
      this.send(req, res, urlPath, 302, { Location: `${base}/` }, "");
      return;
    }
    const rel = this.relativePath(decoded);
    if (rel === null) {
      this.send(req, res, urlPath, 404, {}, "Not found");
      return;
    }
    const target = await this.resolveFile(rel);
    if (target === null) {
      this.send(req, res, urlPath, 403, {}, "Forbidden");
      return;
    }
    let info;
    try {
      info = await stat(target);
    } catch {
      this.send(req, res, urlPath, 404, {}, "Not found");
      return;
    }
    if (info.isDirectory()) {
      if (!decoded.endsWith("/")) {
        this.send(req, res, urlPath, 301, { Location: `${decoded}/` }, "");
        return;
      }
      await this.sendFile(req, res, urlPath, rel, path.join(target, "index.html"));
      return;
    }
    await this.sendFile(req, res, urlPath, rel, target);
  }

  relativePath(urlPath) {
    const base = this.options.basePath;
    let rel;
    if (base === "/") rel = urlPath.replace(/^\/+/, "");
    else {
      if (urlPath === base) return "";
      if (!urlPath.startsWith(`${base}/`)) return null;
      rel = urlPath.slice(base.length + 1);
    }
    rel = rel.replace(/^\/+/, "");
    const parts = rel.split("/");
    if (parts.some((p) => p === "..")) return null;
    if (parts.some((p) => p.startsWith(".") && p !== ".well-known")) return null;
    if (parts.some((p) => p === "node_modules" || p === ".cache")) return null;
    return rel;
  }

  async resolveFile(rel) {
    const target = path.resolve(this.root, rel || ".");
    if (target !== this.root && !target.startsWith(`${this.root}${path.sep}`)) return null;
    try {
      const real = await realpath(target);
      if (real !== this.root && !real.startsWith(`${this.root}${path.sep}`)) return null;
      return real;
    } catch {
      return target;
    }
  }

  async sendFile(req, res, urlPath, rel, file) {
    let body;
    try {
      body = await readFile(file);
    } catch {
      this.send(req, res, urlPath, 404, {}, "Not found");
      return;
    }
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    const headers = {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    };
    if (PUBLIC_FILES.has(rel)) headers["Access-Control-Allow-Origin"] = "*";
    if (this.options.mode === "site" && rel === "runtime/sandbox-worker.js") {
      headers["Content-Security-Policy"] = WORKER_CSP;
    } else if (this.options.mode === "site" && rel === "bridge/action-bridge.html") {
      headers["Content-Security-Policy"] = this.bridgeCsp();
    } else if (type.startsWith("text/html") || type.includes("javascript")) {
      headers["Content-Security-Policy"] = this.pageCsp();
    }
    this.send(req, res, urlPath, 200, headers, body);
  }

  send(req, res, urlPath, status, headers, body) {
    headers["Cache-Control"] = "no-store";
    headers["Content-Length"] = Buffer.byteLength(body);
    this.log(req, urlPath, status);
    res.writeHead(status, headers);
    res.end(req.method === "HEAD" ? "" : body);
  }

  log(req, urlPath, status) {
    if (!this.options.log) return;
    const cookies = [];
    for (const part of String(req.headers.cookie || "").split(";")) {
      const name = part.split("=")[0].trim();
      if (name) cookies.push(name);
    }
    const record = {
      time: Date.now(),
      method: req.method,
      path: urlPath,
      status,
      origin: req.headers.origin || null,
      authorization: req.headers.authorization !== undefined,
      cookies,
    };
    appendFileSync(this.options.log, `${JSON.stringify(record)}\n`);
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const server = new StaticServer(options);
  try {
    const port = await server.start();
    console.log(`Open ${server.openUrl(port)}`);
  } catch (error) {
    if (error.code === "EADDRINUSE") console.error(`Port ${options.port} is in use.`);
    else console.error(`Cannot serve ${options.folder}: ${error.message}`);
    process.exitCode = 2;
  }
}

await main();

export { StaticServer, parseArgs };
