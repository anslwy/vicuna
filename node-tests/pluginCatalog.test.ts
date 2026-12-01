import assert from "node:assert/strict";
import test from "node:test";
import { cardAction, filterCatalog, formatDownloads, githubRepoUrl, pageOf, safeImageUrl, sortCatalog, type CatalogEntry } from "../src/lib/pluginCatalog.ts";

const entry = (over: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id: "lagoon", name: "Lagoon Themes", description: "Deep teal dark theme.", author: "anslwy", source: "vicuna-app/vicuna-theme-lagoon",
  kinds: ["theme"], tags: ["teal"], installed: null, conflict: false, compatible: true, ...over
});

test("image URLs: https GitHub only", () => {
  for (const ok of ["https://raw.githubusercontent.com/a/b/main/i.svg", "https://github.com/a/b/raw/main/s.jpg"]) assert.equal(safeImageUrl(ok), ok);
  for (const bad of [
    "http://raw.githubusercontent.com/a.svg", "https://evil.example/i.svg", "https://raw.githubusercontent.com.evil.example/x",
    "javascript:alert(1)", "data:image/svg+xml,<svg/>", "https://github.com/a\" onerror=\"x", "https://github.com//evil.example/x",
    "https://github.com/a b", 42, null
  ]) assert.equal(safeImageUrl(bad), null, String(bad));
});

test("search matches every word across fields", () => {
  const list = [entry(), entry({ id: "scratchpad", name: "Scratchpad", description: "Notes panel.", kinds: ["panel"], tags: ["notes"] })];
  assert.deepEqual(filterCatalog(list, "").map((e) => e.id), ["lagoon", "scratchpad"]);
  assert.deepEqual(filterCatalog(list, "NOTES").map((e) => e.id), ["scratchpad"]);
  assert.deepEqual(filterCatalog(list, "panel notes").map((e) => e.id), ["scratchpad"]);
  assert.deepEqual(filterCatalog(list, "teal anslwy").map((e) => e.id), ["lagoon"]);
  assert.deepEqual(filterCatalog(list, "nothing"), []);
});

test("card action", () => {
  assert.equal(cardAction(entry()), "install");
  assert.equal(cardAction(entry({ installed: "1.0.0" })), "upgrade");
  assert.equal(cardAction(entry({ installed: "1.0.0", conflict: true })), "conflict");
  assert.equal(cardAction(entry({ compatible: false })), "incompatible");
});

test("githubRepoUrl resolves GitHub sources and ignores local/non-GitHub sources", () => {
  const expected = "https://github.com/vicuna-app/vicuna-theme-lagoon";
  for (const src of [
    "vicuna-app/vicuna-theme-lagoon",
    "  vicuna-app/vicuna-theme-lagoon/  ",
    "vicuna-app/vicuna-theme-lagoon.git",
    "github.com/vicuna-app/vicuna-theme-lagoon",
    "https://github.com/vicuna-app/vicuna-theme-lagoon",
    "https://github.com/vicuna-app/vicuna-theme-lagoon/",
    "https://github.com/vicuna-app/vicuna-theme-lagoon.git",
    "http://github.com/vicuna-app/vicuna-theme-lagoon",
    "HTTPS://GITHUB.COM/vicuna-app/vicuna-theme-lagoon.GIT",
  ]) {
    assert.equal(githubRepoUrl(src), expected, src);
  }
  // Plugins installed before the org move still record the old owner.
  assert.equal(githubRepoUrl("anslwy/vicuna-theme-lagoon"), "https://github.com/anslwy/vicuna-theme-lagoon");
  assert.equal(githubRepoUrl("https://github.com/anslwy/vicuna-theme-lagoon.git"), "https://github.com/anslwy/vicuna-theme-lagoon");
  assert.equal(githubRepoUrl("my_org/my.plugin-1"), "https://github.com/my_org/my.plugin-1");
  for (const nonGh of [
    "",
    "   ",
    null,
    undefined,
    42,
    "/home/user/my-plugin",
    "./my-plugin",
    "../my-plugin",
    "file:///home/user/my-plugin",
    "C:\\plugins\\my-plugin",
    "C:/plugins/my-plugin",
    "https://example.com/vicuna-plugin.json",
    "https://github.com/vicuna-app/vicuna-theme-lagoon/releases/download/v1.0.0/vicuna-plugin.json",
    "https://gitlab.com/vicuna-app/vicuna-theme-lagoon",
    "vicuna-app/vicuna/extra",
    "only-one-segment",
    "../evil",
    "owner/..",
    "owner/repo with space",
    "owner/repo?q=1",
  ]) {
    assert.equal(githubRepoUrl(nonGh), null, String(nonGh));
  }
});

test("sort by downloads / recency, unknown stats last, ties by name", () => {
  const list = [
    entry({ id: "a", name: "Alpha", downloads: 10, updatedAt: "2026-11-01" }),
    entry({ id: "b", name: "Beta", downloads: 500, addedAt: "2026-09-01" }),
    entry({ id: "c", name: "Charlie" }),
    entry({ id: "d", name: "Delta", downloads: 10, updatedAt: "2026-11-20T08:00:00Z" }),
  ];
  const ids = (s: Parameters<typeof sortCatalog>[1]) => sortCatalog(list, s).map((e) => e.id).join("");
  assert.equal(ids("downloads"), "badc");
  assert.equal(ids("recent"), "dabc");
  assert.equal(ids("oldest"), "badc");
  assert.equal(list.map((e) => e.id).join(""), "abcd", "input untouched");
});

test("pagination is 1-based, clamped, 6 per page", () => {
  const xs = Array.from({ length: 13 }, (_, i) => i);
  assert.deepEqual(pageOf(xs, 1), { items: [0, 1, 2, 3, 4, 5], page: 1, pages: 3 });
  assert.deepEqual(pageOf(xs, 3).items, [12]);
  assert.equal(pageOf(xs, 9).page, 3);
  assert.equal(pageOf(xs, 0).page, 1);
  assert.deepEqual(pageOf([], 2), { items: [], page: 1, pages: 1 });
});

test("download counts are compact", () => {
  assert.deepEqual([0, 999, 1000, 1234, 12_345, 1_500_000, 2_000_000].map(formatDownloads), ["0", "999", "1k", "1.2k", "12k", "1.5M", "2M"]);
});
