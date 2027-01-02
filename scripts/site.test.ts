import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// The website in site/ is deployed as it is, with no build step. These keep it in step with the package and keep
// what search engines read consistent.
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const ORIGIN = "https://bugzero-cli.vercel.app";
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const exists = (file: string) => fs.existsSync(path.join(SITE, file));

/** The pages search engines should list, as file and address. */
const PAGES = [
  { file: "index.html", route: "/" },
  { file: "fix-build-errors.html", route: "/fix-build-errors" },
  { file: "github-action.html", route: "/github-action" },
];

const first = (html: string, pattern: RegExp) => html.match(pattern)?.[1] ?? "";
const meta = (html: string, attribute: string) => first(html, new RegExp(`<meta ${attribute} content="([^"]*)"`));
const title = (html: string) => first(html, /<title>([^<]*)<\/title>/);
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

describe.each(PAGES)("the page at $route", ({ file, route }) => {
  const html = read(`site/${file}`);
  const address = `${ORIGIN}${route}`;

  it("says what it is where a search result shows it", () => {
    expect(title(html)).toMatch(/BugZero/);
    expect(title(html).length).toBeLessThanOrEqual(65);
    expect(meta(html, 'name="description"').length).toBeGreaterThan(70);
    expect(meta(html, 'name="description"').length).toBeLessThanOrEqual(160);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toMatch(/<html lang="en">/);
    expect(html).not.toMatch(/noindex/i);
  });

  it("gives one address for itself, and is in the sitemap", () => {
    expect(first(html, /<link rel="canonical" href="([^"]*)"/)).toBe(address);
    expect(meta(html, 'property="og:url"')).toBe(address);
    expect(read("site/sitemap.xml")).toContain(`<loc>${address}</loc>`);
  });

  it("has a picture for shared links, and structured data that parses", () => {
    expect(meta(html, 'property="og:image"')).toBe(`${ORIGIN}/images/og-image.png`);
    expect(meta(html, 'name="twitter:card"')).toBe("summary_large_image");
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const [, json] of blocks) expect(() => JSON.parse(json)).not.toThrow();
  });

  it("describes every image and reserves its space", () => {
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
      expect(attr(tag, "alt")).toBeDefined();
      expect(Number(attr(tag, "width"))).toBeGreaterThan(0);
      expect(Number(attr(tag, "height"))).toBeGreaterThan(0);
    }
  });

  it("loads only its own files, all of which exist, and links only to pages that do", () => {
    for (const [, source] of html.matchAll(/<(?:img|script)\b[^>]*?\ssrc="([^"]+)"/g)) {
      expect(source).toMatch(/^\//);
      expect(exists(source)).toBe(true);
    }
    for (const [tag] of html.matchAll(/<link\b[^>]*rel="(?:stylesheet|icon|apple-touch-icon)"[^>]*>/g)) {
      expect(exists(attr(tag, "href") ?? "missing")).toBe(true);
    }
    const routes = PAGES.map((page) => page.route);
    for (const [, link] of html.matchAll(/<a\b[^>]*?\shref="(\/[^"#]*)/g)) expect(routes).toContain(link);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
    for (const [, anchor] of html.matchAll(/<a\b[^>]*?\shref="#([^"]+)"/g)) expect(ids).toContain(anchor);
  });

  it("names only commands the CLI has", () => {
    const commands = [...read("apps/bugzero/src/index.ts").matchAll(/\.command\("([a-z]+)/g)].map((match) => match[1]);
    for (const [, command] of html.matchAll(/(?:<code>|\$ )bugzero ([a-z]+)/g)) expect(commands).toContain(command);
  });

  it("gives no email address", () => {
    expect(html).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}/i);
  });
});

describe("the website as a whole", () => {
  it("gives each page its own title and description", () => {
    const pages = PAGES.map((page) => read(`site/${page.file}`));

    expect(new Set(pages.map(title)).size).toBe(PAGES.length);
    expect(new Set(pages.map((html) => meta(html, 'name="description"'))).size).toBe(PAGES.length);
  });

  it("tells crawlers where the sitemap is, and blocks nothing", () => {
    expect(read("site/robots.txt")).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
    expect(read("site/robots.txt")).not.toMatch(/^Disallow: \//m);
  });

  it("serves pages at the addresses it gives", () => {
    expect(JSON.parse(read("site/vercel.json")).cleanUrls).toBe(true);
    expect(read("site/404.html")).toMatch(/noindex/);
  });

  it("has a sharing picture of the size social sites use", () => {
    const png = fs.readFileSync(path.join(SITE, "images", "og-image.png"));

    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it("never hides content that scripts have not marked, and stops moving when asked", () => {
    const css = read("site/assets/styles.css");
    const script = read("site/assets/main.js");

    // Text is only hidden by a class the script adds, so it is there for a crawler or with scripts off.
    expect(css).not.toMatch(/\.reveal\s*\{[^}]*opacity:\s*0/);
    expect(css).toMatch(/\.reveal\.pending\s*\{[^}]*opacity:\s*0/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(script).toMatch(/prefers-reduced-motion: reduce/);
  });

  it("keeps the tag that proves to Google Search Console who owns it", () => {
    expect(read("site/index.html")).toMatch(/<meta name="google-site-verification" content="[\w-]+">/);
  });

  it("uses the package's logo, in the header and on the browser tab", () => {
    expect(read("site/images/logo.svg")).toBe(read("apps/bugzero/logo.svg"));
    expect(read("site/images/favicon.svg")).toBe(read("apps/bugzero/logo.svg"));
    for (const { file } of PAGES) expect(read(`site/${file}`)).toContain('src="/images/logo.svg"');
  });

  it("shows the same demo as the package", () => {
    expect(read("site/demo.svg")).toBe(read("apps/bugzero/demo.svg"));
  });
});
