// Seitenverzeichnis für URL-Vorbelegung und Lückenanalyse: Pfade aus der Sitemap (live oder Datei), Titel/H1 aus content/**/*.json.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const SITE = (process.env.SITE_URL || "https://www.betreibermanager.de").replace(/\/$/, "");

export async function sitemapPaths(file) {
  const xml = file ? readFileSync(file, "utf8") : await (await fetch(`${SITE}/sitemap.xml`)).text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1].trim()).pathname.replace(/\/$/, "") || "/");
}

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : f.endsWith(".json") ? [p] : [];
  });
}

/** url → {title, h1} aus allen Content-JSON-Objekten mit Feld `url` */
export function contentTitles(root = "content") {
  const map = new Map();
  const visit = (o) => {
    if (Array.isArray(o)) return o.forEach(visit);
    if (!o || typeof o !== "object") return;
    if (typeof o.url === "string" && o.url.startsWith("/")) {
      const prev = map.get(o.url) ?? {};
      map.set(o.url, { title: prev.title ?? o.metaTitle ?? o.title ?? null, h1: prev.h1 ?? o.h1 ?? o.headline ?? null });
    }
    Object.values(o).forEach(visit);
  };
  for (const f of walk(root)) {
    try {
      visit(JSON.parse(readFileSync(f, "utf8")));
    } catch {
      /* ungültige Datei überspringen */
    }
  }
  return map;
}

export async function sitePages({ sitemapFile } = {}) {
  const titles = contentTitles();
  return (await sitemapPaths(sitemapFile)).map((p) => ({ path: p, ...(titles.get(p) ?? {}) }));
}
