import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "hugo-smoke-"));
process.env.ACDE_APP_DATA = directory;
const { default: backend, stopPreview, stopBrowserPreview } = await import(resolve(process.argv[2] || "src/server.ts"));

async function request(path: string, method = "GET", args?: object) {
  const response = await backend.fetch(new Request(`http://acde.local${path}`, {
    method,
    headers: args ? { "Content-Type": "application/json" } : {},
    body: args ? JSON.stringify(args) : undefined,
  }));
  assert.ok(response.ok, `${method} ${path} failed: ${await response.clone().text()}`);
  return response;
}

// Minimal valid 1x1 transparent PNG
const tinyPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

try {
  // 1. Create site & switch theme
  const site = await (await request("/api/sites", "POST", { title: "Hugo 验收站点", theme: "paper" })).json();
  const api = `/api/sites/${site.id}`;
  const preview = `/preview/${site.id}/`;
  assert.match(await (await request(preview)).text(), /Hugo 验收站点/);
  assert.match(await (await request(`${preview}site.css`)).text(), /#f8f8f3/);

  const switched = await (await request(api, "PATCH", { theme: "night", description: "我的技术与实验记录", author: "测试作者" })).json();
  assert.equal(switched.theme, "night");
  assert.equal(switched.description, "我的技术与实验记录");
  assert.equal(switched.author, "测试作者");
  assert.match(await (await request(`${preview}site.css`)).text(), /#141a21/);
  const homeWithMeta = await (await request(preview)).text();
  assert.match(homeWithMeta, /我的技术与实验记录/);
  assert.match(homeWithMeta, /测试作者/);

  // 2. Upload image asset & verify live preview serves it
  const asset = await (await request(`${api}/assets`, "POST", { filename: "chart.png", dataBase64: tinyPngBase64 })).json();
  assert.match(asset.name, /^chart-[a-f0-9]{6}\.png$/);
  const assets = await (await request(`${api}/assets`)).json();
  assert.equal(assets.length, 1);
  const previewImg = await request(asset.url);
  assert.equal(previewImg.status, 200);

  // 3. Create article with tags, edit with image, verify live preview + version history restore
  const article = await (await request(`${api}/posts`, "POST", {
    title: "第一篇",
    tags: ["实验", "记录"],
    markdown: "初始版本正文。\n",
  })).json();
  const path = article.id.replace(/\.md$/, "") + "/";

  const v2Source = `${article.source}\n## 已保存的测试段落\n\n${asset.markdown}\n`;
  const { revision } = await (await request(`${api}/posts/${article.id}`, "PUT", { source: v2Source })).json();
  const articleHtml = await (await request(`${preview}${path}?revision=${revision}`)).text();
  assert.match(articleHtml, /<h2[^>]*>已保存的测试段落<\/h2>/);
  assert.match(articleHtml, /#实验/);
  assert.match(articleHtml, new RegExp(asset.name));

  // Verify history snapshots & restore
  const history = await (await request(`${api}/posts/${article.id}/history`)).json();
  assert.ok(history.length >= 2, "Expected at least 2 snapshots");
  const oldest = history[history.length - 1];
  const restored = await (await request(`${api}/posts/${article.id}/history/${oldest.id}/restore`, "POST")).json();
  assert.match(restored.source, /初始版本正文/);
  assert.doesNotMatch(restored.source, /已保存的测试段落/);

  // Re-apply v2 so static build contains both heading and image
  const reapplied = await (await request(`${api}/posts/${article.id}`, "PUT", { source: v2Source })).json();
  await request(`${preview}${path}?revision=${reapplied.revision}`);

  // 4. Draft article + search/filter + Markdown import
  const draftPost = await (await request(`${api}/posts`, "POST", {
    title: "未公开草稿",
    draft: true,
    markdown: "仅草稿可见内容。\n",
  })).json();
  const draftsOnly = await (await request(`${api}/posts?draft=true`)).json();
  assert.equal(draftsOnly.length, 1);
  assert.equal(draftsOnly[0].id, draftPost.id);
  const searched = await (await request(`${api}/posts?q=${encodeURIComponent("测试段落")}`)).json();
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, article.id);

  const imported = await (await request(`${api}/posts/import`, "POST", {
    filename: "notes.md",
    content: "# 导入的笔记\n\n来自本地 Markdown 文件。",
  })).json();
  assert.equal(imported.title, "导入的笔记");

  // 5. Static build (drafts excluded by default) + ZIP export + browser preview
  const build = await (await request(`${api}/build`, "POST")).json();
  const builtHome = await (await request(build.path)).text();
  assert.match(builtHome, /href="\.\/site\.css"/);
  assert.match(builtHome, /导入的笔记/);
  assert.doesNotMatch(builtHome, /未公开草稿/);

  const builtArticle = await (await request(build.path + path)).text();
  assert.match(builtArticle, /href="\.\.\/site\.css"/);
  assert.match(builtArticle, /已保存的测试段落/);
  assert.match(builtArticle, /文章目录/);
  assert.match(builtArticle, new RegExp(asset.name));
  const builtArchives = await (await request(`${build.path}archives/`)).text();
  assert.match(builtArchives, /文章归档/);
  assert.match(builtArchives, /第一篇/);
  const builtTags = await (await request(`${build.path}tags/`)).text();
  assert.match(builtTags, /全部标签/);
  assert.match(builtTags, /#实验/);
  const builtImg = await request(`${build.path}images/${asset.name}`);
  assert.equal(builtImg.status, 200);

  const zipResp = await request(`${api}/builds/${build.buildId}/export.zip`);
  assert.equal(zipResp.headers.get("content-type"), "application/zip");
  const zipBytes = new Uint8Array(await zipResp.arrayBuffer());
  assert.equal(zipBytes[0], 0x50); // 'P'
  assert.equal(zipBytes[1], 0x4b); // 'K'
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);
  const zipAscii = new TextDecoder("latin1").decode(zipBytes);
  assert.match(zipAscii, /index\.html/);
  assert.match(zipAscii, /site\.css/);

  const { url } = await (await request(`${api}/open-build`, "POST", { buildId: build.buildId })).json();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const browserArticle = await fetch(url + path);
  assert.ok(browserArticle.ok);
  assert.equal(await browserArticle.text(), builtArticle);

  // 6. Delete article & recoverable site deletion
  await request(`${api}/posts/${draftPost.id}`, "DELETE");
  assert.equal((await (await request(`${api}/posts?draft=true`)).json()).length, 0);

  await request(api, "DELETE");
  assert.deepEqual(await (await request("/api/sites")).json(), []);
  const recoveredArticle = await readFile(join(directory, "trash", site.id, "content", article.id), "utf8");
  assert.match(recoveredArticle, /已保存的测试段落/);
  console.log("Verified all core features and 4 bonus features (themes, media library, history restore, draft/tags/search, import & ZIP export).");
} finally {
  stopBrowserPreview?.();
  stopPreview?.();
  await rm(directory, { recursive: true, force: true });
}
