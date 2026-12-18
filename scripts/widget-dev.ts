/**
 * Local preview of the showcase view with a mock MCP Apps host.
 * pnpm widget:dev [--port 5179] [--offline]
 * Open http://localhost:5179/ and pick a scenario; query options: theme, locale, host, previews, slow, mode, fs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fixtureGetListings, HARNESS_EUR_RATE, SCENARIOS } from "../test/harness/scenarios.js";
import { isAllowedImageUrl, loadImages, type LoadedImages } from "../src/kp/images.js";
import { buildShowResult, LOAD_BUDGET_CHARS, PREVIEWS_META_KEY } from "../src/tools/show.js";
import { buildShowcaseHtml } from "../src/widgets.js";

const argv = process.argv.slice(2);
const PORT = Number(argv[argv.indexOf("--port") + 1]) || 5179;
const OFFLINE = argv.includes("--offline");
const CACHE_DIR = join(tmpdir(), "kp-widget-dev-images");
mkdirSync(CACHE_DIR, { recursive: true });

const cachePath = (url: string): string => join(CACHE_DIR, createHash("sha1").update(url).digest("hex") + ".txt");

/** kp_load_images for the dev host: disk cache first, KP only for misses (never with --offline). */
async function devLoadImages(urls: string[], opts: { budgetChars: number; deadlineMs: number }): Promise<LoadedImages> {
  const out: LoadedImages = { images: {}, deferred: [], failed: [] };
  const found = new Map<string, string>();
  const misses: string[] = [];
  for (const url of urls) {
    if (!isAllowedImageUrl(url)) continue;
    const p = cachePath(url);
    if (existsSync(p)) found.set(url, readFileSync(p, "utf8"));
    else misses.push(url);
  }
  if (misses.length && !OFFLINE) {
    const fetched = await loadImages(misses, { budgetChars: Number.MAX_SAFE_INTEGER, deadlineMs: 20_000 });
    for (const [url, data] of Object.entries(fetched.images)) {
      writeFileSync(cachePath(url), data);
      found.set(url, data);
    }
  }
  let used = 0;
  let full = false;
  for (const url of urls) {
    const data = found.get(url);
    if (!data) out.failed.push(url);
    else if (full || used + data.length > opts.budgetChars) { full = true; out.deferred.push(url); }
    else { used += data.length; out.images[url] = data; }
  }
  return out;
}

const HOSTS: Record<string, Record<string, unknown>> = {
  full: { openLinks: {}, serverTools: {}, message: { text: {} }, updateModelContext: { text: {} } },
  direct: { openLinks: {}, serverTools: {}, message: { text: {} }, updateModelContext: { text: {} }, sandbox: { csp: { resourceDomains: ["https://images.kupujemprodajem.com"] } } },
  notools: { openLinks: {}, message: { text: {} } },
  minimal: {},
};

function mockBundle(q: URLSearchParams): string {
  const scenario = SCENARIOS[q.get("s") ?? "one"] ?? SCENARIOS.one;
  const cfg = {
    query: q.toString(),
    args: scenario?.args ?? {},
    mode: q.get("mode") ?? "",
    slow: Number(q.get("slow") ?? "0"),
    resultDelay: Number(q.get("delay") ?? "250"),
    caps: HOSTS[q.get("host") ?? "full"] ?? HOSTS.full,
    ctx: {
      theme: q.get("theme") ?? "light",
      locale: q.get("locale") ?? "en-US",
      displayMode: "inline",
      availableDisplayModes: q.get("fs") === "0" ? ["inline"] : ["inline", "fullscreen"],
      platform: "web",
    },
  };
  return [
    "(function(){",
    "var CFG=" + JSON.stringify(cfg).replace(/</g, "\\u003c") + ";",
    "var log=window.__kpLog=[];",
    "function wait(ms){return new Promise(function(r){setTimeout(r,ms)})}",
    "function App(){this._ctx=CFG.ctx;window.__kpApp=this;}",
    "App.prototype.connect=function(){var s=this;setTimeout(function(){s._play()},0);return Promise.resolve();};",
    "App.prototype._play=function(){var s=this;",
    "  if(s.ontoolinput)s.ontoolinput({arguments:CFG.args});",
    "  if(CFG.mode==='pending')return;",
    "  setTimeout(function(){",
    "    if(CFG.mode==='cancelled'){s.ontoolcancelled&&s.ontoolcancelled({});window.__kpReady=true;return;}",
    "    fetch('/api/result?'+CFG.query).then(function(r){return r.json()}).then(function(res){s.ontoolresult&&s.ontoolresult(res);window.__kpReady=true;});",
    "  },CFG.resultDelay);};",
    "App.prototype.getHostContext=function(){return this._ctx};",
    "App.prototype.getHostCapabilities=function(){return CFG.caps};",
    "App.prototype.callServerTool=function(p){log.push(['callServerTool',p]);",
    "  if(!CFG.caps.serverTools)return Promise.reject(new Error('no serverTools'));",
    "  return wait(CFG.slow).then(function(){return fetch('/api/load-images',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(p.arguments)})}).then(function(r){return r.json()});};",
    "['openLink','sendMessage','updateModelContext'].forEach(function(m){App.prototype[m]=function(p){log.push([m,p]);console.log('[host]',m,JSON.stringify(p));return Promise.resolve({});};});",
    "App.prototype.requestDisplayMode=function(p){var s=this;log.push(['requestDisplayMode',p]);s._ctx=Object.assign({},s._ctx,{displayMode:p.mode});",
    "  setTimeout(function(){s.onhostcontextchanged&&s.onhostcontextchanged({displayMode:p.mode})},0);return Promise.resolve({mode:p.mode});};",
    "globalThis.ExtApps={App:App};",
    "})();",
  ].join("\n");
}

async function resultFor(q: URLSearchParams): Promise<unknown> {
  const scenario = SCENARIOS[q.get("s") ?? "one"] ?? SCENARIOS.one;
  if (!scenario) throw new Error("no scenarios");
  const result = await buildShowResult(scenario.args, {
    getListings: fixtureGetListings,
    loadImages: devLoadImages,
    eurRate: () => HARNESS_EUR_RATE,
    rendersApps: true,
  });
  const previews = q.get("previews") ?? "meta";
  const meta = result._meta?.[PREVIEWS_META_KEY];
  // corrupt=1: blank the second listing after the server's own check, to exercise the widget's guard.
  const sc = result.structuredContent;
  const items = sc && Array.isArray(sc.items) ? sc.items : [];
  const second: unknown = items[1];
  if (q.get("corrupt") === "1" && second && typeof second === "object" && "listing" in second && second.listing && typeof second.listing === "object") {
    Object.assign(second.listing, { id: 0, title: "", url: "https://www.kupujemprodajem.com/a/b/c/oglas/0" });
  }
  if (previews === "none") delete result._meta;
  if (previews === "structured" && result.structuredContent) {
    delete result._meta;
    result.structuredContent = { ...result.structuredContent, previews: meta ?? {} };
  }
  return result;
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}

interface LoadImagesBody { urls?: unknown }

function indexPage(): string {
  const rows = Object.entries(SCENARIOS).map(([key, s]) =>
    "<li>" + s.label + ": " + ["light", "dark"].map((t) => '<a href="/view?s=' + key + "&theme=" + t + '">' + t + "</a>").join(" ") + "</li>");
  return "<!doctype html><meta charset=utf-8><title>KP showcase dev</title><body style='font:14px system-ui;padding:20px'>" +
    "<h1>KP showcase scenarios</h1><ul>" + rows.join("") + "</ul>" +
    "<p>Options: host=full|direct|notools|minimal, previews=meta|structured|none, slow=ms, mode=pending|cancelled, locale=sr-RS, fs=0, corrupt=1</p>";
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const q = url.searchParams;
  void (async () => {
    try {
      if (url.pathname === "/") return send(res, 200, "text/html; charset=utf-8", indexPage());
      if (url.pathname === "/view") return send(res, 200, "text/html; charset=utf-8", buildShowcaseHtml(mockBundle(q)));
      if (url.pathname === "/api/result") return send(res, 200, "application/json", JSON.stringify(await resultFor(q)));
      if (url.pathname === "/api/load-images" && req.method === "POST") {
        const body: LoadImagesBody = JSON.parse(await readBody(req));
        const urls = Array.isArray(body.urls) ? body.urls.filter((u): u is string => typeof u === "string").slice(0, 12) : [];
        const loaded = await devLoadImages(urls, { budgetChars: LOAD_BUDGET_CHARS, deadlineMs: 8_000 });
        return send(res, 200, "application/json", JSON.stringify({ content: [{ type: "text", text: "ok" }], structuredContent: loaded }));
      }
      send(res, 404, "text/plain", "not found");
    } catch (err) {
      send(res, 500, "text/plain", err instanceof Error ? err.stack ?? err.message : String(err));
    }
  })();
}).listen(PORT, () => {
  console.log("KP showcase dev server: http://localhost:" + PORT + "/" + (OFFLINE ? " (offline)" : ""));
});
