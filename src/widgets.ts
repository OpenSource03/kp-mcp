import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

/**
 * Hosts sandbox the view and block CDN scripts, so the ext-apps browser bundle is inlined. Its last
 * statement is "export{...};"; it is rewritten to assign globalThis.ExtApps so it runs as a classic script.
 */
function loadExtAppsBundle(): string {
  const raw = readFileSync(require.resolve("@modelcontextprotocol/ext-apps/app-with-deps"), "utf8");
  const rewritten = raw.replace(/export\{([^}]+)\};?\s*$/, (_, body: string) => {
    const pairs = body.split(",").map((part) => {
      const [local, exported] = part.split(" as ").map((s) => s.trim());
      return (exported ?? local) + ":" + local;
    });
    return "globalThis.ExtApps={" + pairs.join(",") + "};";
  });
  if (rewritten === raw) throw new Error("ext-apps bundle no longer ends in export{...}; update src/widgets.ts");
  return rewritten;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
// widgets/ sits at the package root, one level above dist/ (or src/ in dev).
export const WIDGETS_DIR = join(__dirname, "..", "widgets");

// "</script" inside inlined code would end the script element early.
function scriptSafe(js: string): string {
  return js.replace(/<\/script/gi, "<\\/script");
}

/** Builds the showcase HTML around a given ext-apps bundle; the dev server passes a mock bundle. */
export function buildShowcaseHtml(extAppsBundle: string): string {
  const html = readFileSync(join(WIDGETS_DIR, "showcase.html"), "utf8");
  const js = readFileSync(join(WIDGETS_DIR, "showcase.js"), "utf8");
  return html
    .replace("/*__EXT_APPS_BUNDLE__*/", () => scriptSafe(extAppsBundle))
    .replace("/*__SHOWCASE_JS__*/", () => scriptSafe(js));
}

/** Placeholder for views created by kp-mcp 0.x, so old conversations do not show a broken frame. */
function buildLegacyHtml(extAppsBundle: string): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"></head>' +
    '<body style="margin:0;padding:12px 14px;font:13px/1.4 system-ui,-apple-system,sans-serif;color:#6b7280">' +
    "This view was created by an older version of the KP connector. Ask again to see the listings." +
    "<script>" + scriptSafe(extAppsBundle) + "</script>" +
    '<script>try{new globalThis.ExtApps.App({name:"kp-legacy",version:"2.0.0"},{},{autoResize:true}).connect().catch(function(){})}catch(e){}</script>' +
    "</body></html>"
  );
}

let cached: { showcase: string; legacy: string } | undefined;

/** Inlined widget HTML, built on first use. */
export function getWidgets(): { showcase: string; legacy: string } {
  if (!cached) {
    const bundle = loadExtAppsBundle();
    cached = { showcase: buildShowcaseHtml(bundle), legacy: buildLegacyHtml(bundle) };
  }
  return cached;
}

export const WIDGET_URIS = {
  showcase: "ui://kp/showcase.html",
  legacySearch: "ui://kp/search.html",
  legacyListing: "ui://kp/listing.html",
} as const;
