// Run the official upstream agentify-website checks against this site at the pinned commit.
// Usage: node tools/official-check.mjs
// Env: AGENTIC_WEB_DIR=/path/to/agentic-web (optional existing checkout at the pinned commit)
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UPSTREAM_REPO = "https://github.com/cognizant-ai-labs/agentic-web.git";
const UPSTREAM_COMMIT = "be495ff20bb06af2034dd466513d21cba6d7f4e5";
const UPSTREAM_DATE = "2026-12-14";
const PROOFS = path.join(ROOT, "proofs");
let upstreamDirForSanitize = "";

function sanitizeProof(text) {
  let out = String(text);
  if (upstreamDirForSanitize) {
    const insideRoot = upstreamDirForSanitize.startsWith(ROOT + path.sep);
    const replacement = insideRoot ? ".cache/agentic-web" : "<upstream>";
    out = out.split(upstreamDirForSanitize).join(replacement);
  }
  out = out.split(`${ROOT}${path.sep}`).join("");
  out = out.split(ROOT).join(".");
  return out;
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function git(args, cwd) {
  return run("git", args, { cwd, maxBuffer: 1024 * 1024 * 16 });
}

async function ensureUpstream() {
  if (process.env.AGENTIC_WEB_DIR) {
    const dir = path.resolve(process.env.AGENTIC_WEB_DIR);
    const { stdout } = await git(["rev-parse", "HEAD"], dir);
    if (stdout.trim() !== UPSTREAM_COMMIT) {
      throw new Error(`AGENTIC_WEB_DIR is at ${stdout.trim()}, expected pinned commit ${UPSTREAM_COMMIT}.`);
    }
    return dir;
  }
  const dir = path.join(ROOT, ".cache", "agentic-web");
  if (await exists(path.join(dir, ".git"))) {
    try {
      const { stdout } = await git(["rev-parse", "HEAD"], dir);
      if (stdout.trim() === UPSTREAM_COMMIT) return dir;
    } catch {
      // re-fetch below
    }
  }
  if (await exists(dir)) await rm(dir, { recursive: true, force: true });
  await mkdir(path.dirname(dir), { recursive: true });
  await git(["init", dir], ROOT);
  await git(["remote", "add", "origin", UPSTREAM_REPO], dir);
  await git(["fetch", "--depth", "1", "origin", UPSTREAM_COMMIT], dir);
  await git(["checkout", "--detach", "FETCH_HEAD"], dir);
  const { stdout } = await git(["rev-parse", "HEAD"], dir);
  if (stdout.trim() !== UPSTREAM_COMMIT) {
    throw new Error(`Fetched ${stdout.trim()}, expected ${UPSTREAM_COMMIT}.`);
  }
  return dir;
}

async function listFiles(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(full, base));
    else files.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return files.sort();
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function verifyRuntime(upstreamDir) {
  const siteRuntime = path.join(ROOT, "runtime");
  const upstreamRuntime = path.join(upstreamDir, "skills", "agentify-website", "runtime");
  const siteFiles = await listFiles(siteRuntime);
  const upstreamFiles = await listFiles(upstreamRuntime);
  const issues = [];
  if (JSON.stringify(siteFiles) !== JSON.stringify(upstreamFiles)) {
    issues.push(`File lists differ: site=${siteFiles.length}, upstream=${upstreamFiles.length}`);
  }
  const hash = createHash("sha256");
  let totalBytes = 0;
  for (const rel of siteFiles) {
    const siteBuf = await readFile(path.join(siteRuntime, rel));
    let upBuf = null;
    try {
      upBuf = await readFile(path.join(upstreamRuntime, rel));
    } catch {
      issues.push(`Missing upstream file: ${rel}`);
    }
    if (upBuf && !siteBuf.equals(upBuf)) issues.push(`Runtime file differs: ${rel}`);
    hash.update(rel);
    hash.update("\0");
    hash.update(siteBuf);
    totalBytes += siteBuf.length;
  }
  const lines = [
    "Runtime provenance check",
    `Upstream repo: ${UPSTREAM_REPO}`,
    `Pinned commit: ${UPSTREAM_COMMIT} (${UPSTREAM_DATE})`,
    `Upstream path: skills/agentify-website/runtime/`,
    `Files: ${siteFiles.length}`,
    `Bytes: ${totalBytes}`,
    `Aggregate sha256 (relative path + bytes): ${hash.digest("hex")}`,
    `Copied unchanged: ${issues.length === 0 ? "YES" : "NO"}`,
    ...issues.map((issue) => `ISSUE: ${issue}`),
    "Runtime license: Apache-2.0 (see runtime/LICENSE.txt and NOTICE)",
    "",
  ];
  await writeFile(path.join(PROOFS, "runtime-provenance.txt"), lines.join("\n"));
  if (issues.length) throw new Error(`Runtime copy differs from upstream: ${issues.join("; ")}`);
  return { files: siteFiles.length, bytes: totalBytes };
}

async function runCapture(command, args, label, cwd) {
  let output = "";
  let code = 0;
  try {
    const result = await run(command, args, { cwd, maxBuffer: 1024 * 1024 * 16 });
    output = result.stdout + (result.stderr ? `\n[stderr]\n${result.stderr}` : "");
  } catch (error) {
    code = error.code || 1;
    output = `${error.stdout || ""}${error.stderr || ""}${error.message ? `\n${error.message}\n` : ""}`;
  }
  const raw = `$ ${command} ${args.join(" ")}\n${output.trimEnd()}\nEXIT ${code}\n`;
  const text = sanitizeProof(raw);
  if (text.includes(ROOT)) throw new Error(`Proof ${label} still contains the machine path.`);
  await writeFile(path.join(PROOFS, label), text);
  process.stdout.write(text);
  if (code !== 0) process.exitCode = 1;
  return code;
}

async function startServer() {
  const child = spawn("node", ["tools/serve.mjs", "--port", "0"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  for (let i = 0; i < 100; i += 1) {
    const match = /Open (http:\/\/[^\s]+)/.exec(stdout);
    if (match) return { child, baseUrl: match[1] };
    if (stderr.includes("Cannot") || child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill("SIGKILL");
  throw new Error(`Server did not start: ${stdout} ${stderr}`);
}

await mkdir(PROOFS, { recursive: true });
const upstreamDir = await ensureUpstream();
upstreamDirForSanitize = upstreamDir;
console.log(`Using upstream checkout: ${sanitizeProof(upstreamDir)} @ ${UPSTREAM_COMMIT}`);
const runtime = await verifyRuntime(upstreamDir);
console.log(`Runtime unchanged: ${runtime.files} files, ${runtime.bytes} bytes`);

const buildScript = path.join(upstreamDir, "skills", "agentify-website", "scripts", "build_network.mjs");
await runCapture("node", [
  buildScript,
  path.join(ROOT, "adlint.hocon"),
  "--manifest",
  path.join(ROOT, "agent-manifest.json"),
  "--check",
], "official-build-check.txt", ROOT);

const partnerScript = path.join(upstreamDir, "skills", "agentify-website", "scripts", "check_partner.mjs");
const { child, baseUrl } = await startServer();
try {
  const networkUrl = new URL("adlint", baseUrl).href;
  await runCapture("node", [partnerScript, networkUrl], "check-partner-self.txt", ROOT);
  await runCapture("node", [partnerScript, networkUrl, "--origin", "http://localhost:8082"], "check-partner-storefront-origin.txt", ROOT);
} finally {
  child.kill("SIGKILL");
}
console.log(process.exitCode ? "Official checks FAILED" : "Official checks OK");
