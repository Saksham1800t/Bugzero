import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// The website in site/ is deployed as it is, with no build step. These keep it in step with the package and keep
// what search engines read consistent.
const ROOT = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

describe("the website", () => {
  const html = read("site/index.html");
  const meta = (attribute: string) => html.match(new RegExp(`<meta ${attribute} content="([^"]*)"`))?.[1] ?? "";
  const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? "";

  it("says what BugZero does where a search result shows it", () => {
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";

    expect(title).toMatch(/BugZero/);
    expect(title).toMatch(/build, lint and test/i);
    expect(title.length).toBeLessThanOrEqual(65);
    expect(meta('name="description"').length).toBeGreaterThan(70);
    expect(meta('name="description"').length).toBeLessThanOrEqual(160);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).not.toMatch(/noindex/i);
  });

  it("gives one address for the page everywhere", () => {
    expect(canonical).toMatch(/^https:\/\/[a-z0-9.-]+\/$/);
    expect(meta('property="og:url"')).toBe(canonical);
    expect(read("site/sitemap.xml")).toContain(`<loc>${canonical}</loc>`);
    expect(read("site/robots.txt")).toContain(`Sitemap: ${canonical}sitemap.xml`);
    expect(read("site/robots.txt")).not.toMatch(/^Disallow: \//m);
  });

  it("describes the package to search engines in valid JSON", () => {
    const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? "";

    expect(JSON.parse(json)).toMatchObject({ "@type": "SoftwareApplication", name: "BugZero", url: canonical });
  });

  it("names only commands the CLI has", () => {
    const commands = [...read("apps/bugzero/src/index.ts").matchAll(/\.command\("([a-z]+)/g)].map((match) => match[1]);
    const named = [...html.matchAll(/(?:<code>|\$ )bugzero ([a-z]+)/g)].map((match) => match[1]);

    expect(named.length).toBeGreaterThan(5);
    for (const command of named) expect(commands).toContain(command);
  });

  it("shows the same demo as the package", () => {
    expect(read("site/demo.svg")).toBe(read("apps/bugzero/demo.svg"));
  });

  it("has every file it asks for, loads nothing from elsewhere, and gives no email address", () => {
    for (const [, file] of html.matchAll(/src="([^"]+)"/g)) expect(fs.existsSync(path.join(ROOT, "site", file))).toBe(true);
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+rel="stylesheet"/);
    expect(html).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}/i);
  });
});
