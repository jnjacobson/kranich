import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fetchQueue } from "./lib/github.mjs";
import { globToRegExp } from "./lib/glob.mjs";

const DEFAULT_LONG_LIVED = ["main", "master", "develop", "dev", "staging", "production"];
const DEFAULT_GENERATED = [
  "composer.lock", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb", "Cargo.lock", "Gemfile.lock", "poetry.lock", "uv.lock", "go.sum",
  "**/__snapshots__/**", "*.snap", "*.min.js", "*.min.css", "*.map",
];
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const org = process.env.ORG?.trim();
if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(org)) {
  console.error("ORG must be set to a GitHub organization, e.g. ORG=my-company (see .env.example).");
  process.exit(1);
}
// An unset or empty variable means the default: compose passes unset variables on as empty strings.
const list = (value, fallback = []) => {
  const items = (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return items.length ? items : fallback;
};
const skipRepos = new Set(list(process.env.SKIP_REPOS));
const longLived = new Set(list(process.env.LONG_LIVED_BRANCHES, DEFAULT_LONG_LIVED));
const generated = list(process.env.GENERATED_FILES, DEFAULT_GENERATED).map(globToRegExp);
const isGenerated = (path) => generated.some((pattern) => pattern.test(path));
const allowedHosts = new Set([...LOCAL_HOSTS, ...list(process.env.ALLOWED_HOSTS).map((name) => name.toLowerCase())]);
const refreshMinutes = Math.max(1, Number(process.env.REFRESH_MINUTES) || 5);
const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";

function token() {
  const fromEnv = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (fromEnv) return fromEnv;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("No GitHub token: set GH_TOKEN or log in with `gh auth login`.");
  }
}

const MIN_MANUAL_INTERVAL_MS = 10_000;

let cache = null;
let lastError = null;
let inFlight = null;
let lastAttempt = 0;
function refresh() {
  inFlight ??= Promise.resolve()
    .then(() => {
      lastAttempt = Date.now();
      return fetchQueue({ org, skipRepos, longLived, isGenerated, token: token() });
    })
    .then((data) => {
      cache = data;
      lastError = null;
    })
    .catch((e) => {
      lastError = e.message;
      console.error(`Refresh failed: ${e.message}`);
    })
    .finally(() => (inFlight = null));
  return inFlight;
}

const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};
const queue = (res) => (cache ? json(res, 200, { ...cache, refreshMinutes, lastError }) : json(res, 502, { error: lastError }));

createServer(async (req, res) => {
  // A website can point a domain of its own at 127.0.0.1 and read this API through it; its requests still carry that domain as Host.
  const requestHost = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (!allowedHosts.has(requestHost)) return json(res, 403, { error: "Host not allowed" });
  const { pathname } = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && pathname === "/api/queue") {
      if (!cache) await refresh();
      return queue(res);
    }
    if (req.method === "POST" && pathname === "/api/refresh") {
      // Throttled so that neither a held key nor another page can burn the GitHub rate limit.
      if (inFlight || Date.now() - lastAttempt >= MIN_MANUAL_INTERVAL_MS) await refresh();
      return queue(res);
    }
    const file = req.method === "GET" && STATIC[pathname];
    if (!file) return json(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": file[1], "Cache-Control": "no-cache" });
    res.end(await readFile(new URL(`./public/${file[0]}`, import.meta.url)));
  } catch (e) {
    console.error(e);
    json(res, 500, { error: e.message });
  }
}).listen(port, host, () => {
  console.log(`kranich for ${org} on http://${host === "0.0.0.0" ? "localhost" : host}:${port}, refreshing every ${refreshMinutes} min`);
  refresh();
  setInterval(refresh, refreshMinutes * 60_000);
});
