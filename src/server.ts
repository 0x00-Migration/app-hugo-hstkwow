import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { createZip, type ZipEntry } from "./zip";

const vendor = join(import.meta.dir, "vendor");
const hugo = process.platform === "linux" ? join(vendor, "hugo") : Bun.which("hugo");
const workspace = join(process.env.ACDE_APP_DATA || join(homedir(), ".local/share/hugo-dopame"), "sites");
const siteId = /^[a-f0-9-]{36}$/;
const fileId = /^[a-f0-9-]{36}\.md$/;
const snapIdPattern = /^\d{13}-[a-f0-9]{8}$/;
const assetNamePattern = /^[a-zA-Z0-9._-]{1,120}\.(png|jpe?g|gif|webp)$/i;
const allowedThemes = new Set(["paper", "night", "journal"]);
const allowedImageExts = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const maxMarkdownBytes = 1024 * 1024;
const maxImageBytes = 5 * 1024 * 1024;
const maxSnapshotsPerPost = 30;

class RequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

async function saveFile(path: string, value: string | Uint8Array) {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, value);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

function requiredText(input: unknown, label: string) {
  if (typeof input !== "string" || !input.trim() || input.trim().length > 160) {
    throw new RequestError(`${label}需要 1–160 个字符。`);
  }
  return input.trim();
}

function normalizeTags(input: unknown): string[] {
  if (input === undefined || input === null) return [];
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,，\n]+/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const tag = item.trim().slice(0, 40);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      result.push(tag);
      if (result.length >= 12) break;
    }
  }
  return result;
}

function siteDirectory(id: string) {
  if (!siteId.test(id)) throw new RequestError("站点不存在。", 404);
  return join(workspace, id);
}

type SiteConfig = {
  title: string;
  theme: string[];
  languageCode?: string;
  hasCJKLanguage?: boolean;
  disableKinds?: string[];
  params?: { description?: string; author?: string };
};

const archivesFrontmatter = `+++\ntitle = "归档"\nlayout = "archives"\nurl = "/archives/"\n+++\n`;

async function ensureArchivesPage(directory: string) {
  const archivesPath = join(directory, "content", "archives.md");
  if (!await Bun.file(archivesPath).exists()) {
    await mkdir(join(directory, "content"), { recursive: true });
    await saveFile(archivesPath, archivesFrontmatter);
  }
}

async function siteConfig(directory: string) {
  try {
    const path = join(directory, "hugo.json");
    const config = JSON.parse(await readFile(path, "utf8")) as SiteConfig;
    let dirty = false;
    if (!Array.isArray(config.theme) || !allowedThemes.has(config.theme[0] || "")) {
      config.theme = ["paper"];
      dirty = true;
    }
    if (config.hasCJKLanguage !== true) {
      config.hasCJKLanguage = true;
      dirty = true;
    }
    if (Array.isArray(config.disableKinds) && (config.disableKinds.includes("taxonomy") || config.disableKinds.includes("term"))) {
      config.disableKinds = config.disableKinds.filter((k) => k !== "taxonomy" && k !== "term");
      dirty = true;
    }
    if (!config.params) {
      config.params = { description: "", author: "" };
      dirty = true;
    }
    if (dirty) await saveFile(path, JSON.stringify(config));
    await ensureArchivesPage(directory);
    return config;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new RequestError("站点不存在。", 404);
    throw error;
  }
}

function optionalText(input: unknown, maxLen = 200) {
  if (typeof input !== "string") return "";
  return input.trim().slice(0, maxLen);
}

async function createSite(args: Record<string, unknown>) {
  const title = requiredText(args.title, "站点名称");
  const theme = typeof args.theme === "string" && allowedThemes.has(args.theme) ? args.theme : "";
  if (!theme) throw new RequestError("请选择主题（paper / night / journal）。");
  const description = optionalText(args.description, 240);
  const author = optionalText(args.author, 80);
  const id = crypto.randomUUID();
  const directory = siteDirectory(id);
  await mkdir(join(directory, "content"), { recursive: true });
  await mkdir(join(directory, "static", "images"), { recursive: true });
  try {
    await saveFile(join(directory, "hugo.json"), JSON.stringify({
      title,
      theme: [theme],
      languageCode: "zh-CN",
      hasCJKLanguage: true,
      params: { description, author },
    }));
    await ensureArchivesPage(directory);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  return { id, title, theme, description, author };
}

async function updateSite(id: string, directory: string, args: Record<string, unknown>) {
  const config = await siteConfig(directory);
  const params = config.params ?? (config.params = { description: "", author: "" });
  let changed = false;
  if (args.title !== undefined) {
    const title = requiredText(args.title, "站点名称");
    if (title !== config.title) {
      config.title = title;
      changed = true;
    }
  }
  if (args.theme !== undefined) {
    if (typeof args.theme !== "string" || !allowedThemes.has(args.theme)) {
      throw new RequestError("不支持的主题。");
    }
    if (config.theme[0] !== args.theme) {
      config.theme = [args.theme];
      changed = true;
    }
  }
  if (args.description !== undefined) {
    const description = optionalText(args.description, 240);
    if (description !== (params.description || "")) {
      params.description = description;
      changed = true;
    }
  }
  if (args.author !== undefined) {
    const author = optionalText(args.author, 80);
    if (author !== (params.author || "")) {
      params.author = author;
      changed = true;
    }
  }
  if (changed) {
    await saveFile(join(directory, "hugo.json"), JSON.stringify(config));
    if (preview?.site === id) stopPreview();
  }
  return {
    id,
    title: config.title,
    theme: config.theme[0]!,
    description: params.description || "",
    author: params.author || "",
  };
}

async function listSites() {
  await mkdir(workspace, { recursive: true });
  const sites = await readdir(workspace, { withFileTypes: true });
  const results = await Promise.all(sites.filter((item) => item.isDirectory() && siteId.test(item.name)).map(async (item) => {
    try {
      const config = await siteConfig(siteDirectory(item.name));
      return {
        id: item.name,
        title: config.title,
        theme: config.theme[0]!,
        description: config.params?.description || "",
        author: config.params?.author || "",
      };
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) return null;
      throw error;
    }
  }));
  return results.filter((result) => result !== null);
}

function parsePostMeta(source: string, fallback: string) {
  let title = fallback;
  let draft = false;
  let tags: string[] = [];
  let date = "";

  const toml = source.match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+/)?.[1];
  if (toml) {
    const titleRaw = toml.match(/^title\s*=\s*("(?:[^"\\]|\\.)*")\s*$/m)?.[1];
    if (titleRaw) {
      try { title = JSON.parse(titleRaw) as string; } catch { /* ignore invalid string */ }
    }
    const dateRaw = toml.match(/^date\s*=\s*("(?:[^"\\]|\\.)*"|[^\s#]+)\s*$/m)?.[1];
    if (dateRaw) date = dateRaw.replace(/^["']|["']$/g, "");
    const draftRaw = toml.match(/^draft\s*=\s*(true|false)\s*$/m)?.[1];
    if (draftRaw) draft = draftRaw === "true";
    const tagsRaw = toml.match(/^tags\s*=\s*(\[[^\]]*\])\s*$/m)?.[1];
    if (tagsRaw) {
      try { tags = normalizeTags(JSON.parse(tagsRaw)); } catch { /* ignore invalid array */ }
    }
    return { title, draft, tags, date };
  }

  const yaml = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (yaml) {
    const titleLine = yaml.match(/^title:\s*(.+)$/m)?.[1]?.trim();
    if (titleLine) title = titleLine.replace(/^["']|["']$/g, "");
    const dateLine = yaml.match(/^date:\s*(.+)$/m)?.[1]?.trim();
    if (dateLine) date = dateLine.replace(/^["']|["']$/g, "");
    const draftLine = yaml.match(/^draft:\s*(true|false)\s*$/m)?.[1];
    if (draftLine) draft = draftLine === "true";
    const tagsInline = yaml.match(/^tags:\s*\[([^\]]*)\]\s*$/m)?.[1];
    if (tagsInline) {
      tags = normalizeTags(tagsInline.split(",").map((t) => t.trim().replace(/^["']|["']$/g, "")));
    }
    return { title, draft, tags, date };
  }

  const heading = source.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (heading) title = heading;
  return { title, draft, tags, date };
}

function buildFrontmatter(title: string, draft = false, tags: string[] = [], date = new Date().toISOString()) {
  const lines = ["+++", `title = ${JSON.stringify(title)}`, `date = ${JSON.stringify(date)}`];
  if (draft) lines.push("draft = true");
  if (tags.length) lines.push(`tags = ${JSON.stringify(tags)}`);
  lines.push("+++");
  return lines.join("\n");
}

type SnapshotMeta = { id: string; createdAt: string; title: string; chars: number };
type Snapshot = SnapshotMeta & { source: string };

function historyDirectory(directory: string, postId: string) {
  return join(directory, "history", postId.replace(/\.md$/, ""));
}

async function listSnapshots(directory: string, postId: string): Promise<SnapshotMeta[]> {
  const dir = historyDirectory(directory, postId);
  try {
    const files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort().reverse();
    const items = await Promise.all(files.map(async (file) => {
      try {
        const snap = JSON.parse(await readFile(join(dir, file), "utf8")) as Snapshot;
        return { id: snap.id, createdAt: snap.createdAt, title: snap.title, chars: snap.chars };
      } catch {
        return null;
      }
    }));
    return items.filter((item): item is SnapshotMeta => item !== null);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function recordSnapshot(directory: string, postId: string, source: string) {
  const dir = historyDirectory(directory, postId);
  await mkdir(dir, { recursive: true });
  const existing = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort().reverse();
  if (existing.length > 0) {
    try {
      const latest = JSON.parse(await readFile(join(dir, existing[0]!), "utf8")) as Snapshot;
      if (latest.source === source) return latest;
    } catch { /* proceed to save new snapshot */ }
  }
  const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const { title } = parsePostMeta(source, postId);
  const snapshot: Snapshot = {
    id,
    createdAt: new Date().toISOString(),
    title,
    chars: source.length,
    source,
  };
  await saveFile(join(dir, `${id}.json`), JSON.stringify(snapshot));
  if (existing.length >= maxSnapshotsPerPost) {
    for (const stale of existing.slice(maxSnapshotsPerPost - 1)) {
      await rm(join(dir, stale), { force: true });
    }
  }
  return snapshot;
}

async function getSnapshot(directory: string, postId: string, snapId: string): Promise<Snapshot> {
  if (!snapIdPattern.test(snapId)) throw new RequestError("历史版本不存在。", 404);
  const path = join(historyDirectory(directory, postId), `${snapId}.json`);
  try {
    return JSON.parse(await readFile(path, "utf8")) as Snapshot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new RequestError("历史版本不存在。", 404);
    throw error;
  }
}

async function posts(directory: string, query?: { q?: string; tag?: string; draft?: string }) {
  const contents = join(directory, "content");
  const names = (await readdir(contents)).filter((name) => fileId.test(name));
  const items = await Promise.all(names.map(async (id) => {
    const filePath = join(contents, id);
    const [source, info] = await Promise.all([readFile(filePath, "utf8"), stat(filePath)]);
    const meta = parsePostMeta(source, id);
    return { id, ...meta, updatedAt: info.mtime.toISOString(), _source: source };
  }));
  const q = query?.q?.trim().toLowerCase() || "";
  const tag = query?.tag?.trim().toLowerCase() || "";
  const draftFilter = query?.draft || "";
  return items
    .filter((item) => {
      if (draftFilter === "true" && !item.draft) return false;
      if (draftFilter === "false" && item.draft) return false;
      if (tag && !item.tags.some((t) => t.toLowerCase() === tag)) return false;
      if (q) {
        const hay = `${item.title}\n${item.tags.join(" ")}\n${item._source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ _source, ...rest }) => rest);
}

async function createPost(directory: string, args: Record<string, unknown>) {
  const title = requiredText(args.title, "文章标题");
  const id = `${crypto.randomUUID()}.md`;
  if (args.markdown !== undefined && (typeof args.markdown !== "string" || Buffer.byteLength(args.markdown) > maxMarkdownBytes)) {
    throw new RequestError("Markdown 文本不能超过 1 MB。");
  }
  const draft = args.draft === true;
  const tags = normalizeTags(args.tags);
  const date = typeof args.date === "string" && args.date.trim() ? args.date.trim() : new Date().toISOString();
  const source = `${buildFrontmatter(title, draft, tags, date)}\n\n${args.markdown ?? ""}`;
  await saveFile(join(directory, "content", id), source);
  await recordSnapshot(directory, id, source);
  return { id, title, draft, tags, date, source };
}

async function importMarkdownPost(directory: string, args: Record<string, unknown>) {
  const content = args.content;
  if (typeof content !== "string" || !content.trim()) throw new RequestError("导入的 Markdown 内容不能为空。");
  if (Buffer.byteLength(content) > maxMarkdownBytes) throw new RequestError("Markdown 文件不能超过 1 MB。");
  const rawFilename = typeof args.filename === "string" ? basename(args.filename).replace(/\.[^.]+$/, "").trim() : "";
  const hasFrontmatter = /^\+\+\+\r?\n[\s\S]*?\r?\n\+\+\+/.test(content) || /^---\r?\n[\s\S]*?\r?\n---/.test(content);
  let source = content;
  if (!hasFrontmatter) {
    const heading = content.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const title = (heading || rawFilename || "导入的文章").slice(0, 160);
    source = `${buildFrontmatter(title, false, [])}\n\n${content}`;
  }
  const id = `${crypto.randomUUID()}.md`;
  await saveFile(join(directory, "content", id), source);
  await recordSnapshot(directory, id, source);
  const meta = parsePostMeta(source, id);
  return { id, ...meta, source };
}

async function listAssets(site: string, directory: string) {
  const imagesDir = join(directory, "static", "images");
  try {
    const names = (await readdir(imagesDir)).filter((name) => assetNamePattern.test(name)).sort();
    return Promise.all(names.map(async (name) => {
      const info = await stat(join(imagesDir, name));
      return {
        name,
        size: info.size,
        url: `/preview/${site}/images/${encodeURIComponent(name)}`,
        markdown: `![${name.replace(/\.[^.]+$/, "")}](images/${name})`,
      };
    }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function uploadAsset(site: string, directory: string, request: Request) {
  let filename = "";
  let bytes: Uint8Array;
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new RequestError("请选择要上传的图片文件。");
    filename = file.name;
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    const payload = await request.json() as { filename?: unknown; dataBase64?: unknown };
    if (typeof payload.filename !== "string" || typeof payload.dataBase64 !== "string") {
      throw new RequestError("请提供图片文件名和内容。");
    }
    filename = payload.filename;
    bytes = new Uint8Array(Buffer.from(payload.dataBase64, "base64"));
  }
  if (!bytes.length) throw new RequestError("图片文件为空。");
  if (bytes.length > maxImageBytes) throw new RequestError("图片不能超过 5 MB。");
  const ext = extname(filename).toLowerCase();
  if (!allowedImageExts.has(ext)) {
    throw new RequestError("仅支持 PNG、JPG、GIF 或 WebP 图片。");
  }
  const stem = basename(filename, extname(filename))
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "image";
  const safeName = `${stem}-${crypto.randomUUID().slice(0, 6)}${ext}`;
  const imagesDir = join(directory, "static", "images");
  await mkdir(imagesDir, { recursive: true });
  await saveFile(join(imagesDir, safeName), bytes);
  return {
    name: safeName,
    size: bytes.length,
    url: `/preview/${site}/images/${encodeURIComponent(safeName)}`,
    markdown: `![${stem}](images/${safeName})`,
  };
}

async function collectFiles(root: string, current = root, entries: ZipEntry[] = []): Promise<ZipEntry[]> {
  const items = await readdir(current, { withFileTypes: true });
  for (const item of items) {
    const full = join(current, item.name);
    if (item.isDirectory()) {
      await collectFiles(root, full, entries);
    } else if (item.isFile()) {
      const [data, info] = await Promise.all([readFile(full), stat(full)]);
      entries.push({ name: relative(root, full), data: new Uint8Array(data), mtime: info.mtime });
    }
  }
  return entries;
}

function requireHugo() {
  if (!hugo) throw new RequestError("找不到 Hugo。Mac 开发环境可用 brew install hugo 安装。", 503);
  return hugo;
}

const themeFlags = ["--themesDir", join(vendor, "themes")];
type Preview = { site: string; port: number; child: ReturnType<typeof Bun.spawn> };
let preview: Preview | undefined;
let starting: Promise<Preview> | undefined;

async function availablePort() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const port = 49152 + Math.floor(Math.random() * 16384);
    try {
      const socket = await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } });
      socket.end();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ECONNREFUSED") return port;
      throw error;
    }
  }
  throw new RequestError("没有找到可用的预览端口。", 503);
}

export function stopPreview() {
  preview?.child.kill();
  preview = undefined;
}

async function startPreview(id: string): Promise<Preview> {
  const binary = requireHugo();
  stopPreview();
  const port = await availablePort();
  const root = `/preview/${id}/`;
  const child = Bun.spawn([
    binary, "server", "-s", siteDirectory(id), ...themeFlags, "--bind", "127.0.0.1",
    "--port", String(port), "--baseURL", `http://acde.local${root}`, "--appendPort=false",
    "--buildDrafts", "--disableLiveReload", "--disableFastRender", "--renderToMemory",
  ], { stdout: "ignore", stderr: "pipe" });
  const stderr = child.stderr ? new Response(child.stderr as ReadableStream<Uint8Array>).text() : Promise.resolve("");
  const result = { site: id, port, child };
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (child.exitCode !== null) throw new RequestError((await stderr).trim() || "Hugo 预览无法启动。", 503);
      try {
        const response = await fetch(`http://127.0.0.1:${port}${root}`, { signal: AbortSignal.timeout(500) });
        if (response.ok || response.status === 404) {
          await response.body?.cancel();
          preview = result;
          return result;
        }
        await response.body?.cancel();
      } catch { /* The server may still be starting. */ }
      await Bun.sleep(125);
    }
    throw new RequestError("Hugo 预览启动超时。", 503);
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function previewFor(id: string) {
  while (starting) await starting;
  if (preview?.site === id && preview.child.exitCode === null) return preview;
  starting = startPreview(id);
  try {
    return await starting;
  } finally {
    starting = undefined;
  }
}

let browserPreview: (Preview & { build: string }) | undefined;

export function stopBrowserPreview() {
  browserPreview?.child.kill();
  browserPreview = undefined;
}

async function openBuildInBrowser(id: string, buildId: string) {
  if (!siteId.test(buildId)) throw new RequestError("找不到构建结果。", 404);
  const snapshot = join(siteDirectory(id), "builds", buildId);
  if (!await Bun.file(join(snapshot, "index.html")).exists()) {
    throw new RequestError("找不到构建首页，请重新构建。", 404);
  }
  if (browserPreview?.site === id && browserPreview.build === buildId && browserPreview.child.exitCode === null) {
    return { url: `http://127.0.0.1:${browserPreview.port}/` };
  }

  stopBrowserPreview();
  const launcher = join(workspace, "..", "browser-preview");
  await mkdir(launcher, { recursive: true });
  await saveFile(join(launcher, "hugo.json"), JSON.stringify({
    staticDir: [snapshot],
    disableKinds: ["section", "taxonomy", "term", "rss", "sitemap", "robotstxt", "404"],
  }));
  const port = await availablePort();
  const url = `http://127.0.0.1:${port}/`;
  const child = Bun.spawn([
    requireHugo(), "server", "-s", launcher, "--bind", "127.0.0.1", "--port", String(port),
    "--baseURL", url, "--appendPort=false", "--watch=false", "--disableLiveReload", "--renderToMemory",
  ], { stdout: "ignore", stderr: "pipe" });
  const stderr = new Response(child.stderr).text();
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (child.exitCode !== null) throw new RequestError((await stderr).trim() || "浏览器预览启动失败。", 503);
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(500) });
        await response.body?.cancel();
        if (response.ok) {
          browserPreview = { site: id, build: buildId, port, child };
          return { url };
        }
      } catch { /* Hugo may still be starting. */ }
      await Bun.sleep(125);
    }
    throw new RequestError("浏览器预览启动超时。", 503);
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function buildSite(directory: string, id: string, includeDrafts = false) {
  const binary = requireHugo();
  const buildId = crypto.randomUUID();
  const destination = join(directory, "builds", buildId);
  await mkdir(destination, { recursive: true });
  const args = [
    binary, "-s", directory, ...themeFlags, "--baseURL", "https://example.invalid/", "-d", destination,
  ];
  if (includeDrafts) args.push("--buildDrafts");
  const child = Bun.spawn(args, { env: { ...process.env, HUGO_RELATIVEURLS: "true" }, stdout: "ignore", stderr: "pipe" });
  const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
  try {
    const [code, error] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    if (code !== 0) throw new RequestError(error.trim() || "Hugo 构建失败。", 422);
    return { path: `/built/${id}/${buildId}/`, buildId };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request: Request) {
    try {
      const url = new URL(request.url);
      const [area, segment, id, ...tail] = url.pathname.split("/").slice(1);
      if (area === "preview" && segment && request.method === "GET") {
        const dir = siteDirectory(segment);
        await siteConfig(dir);
        if (id === "images" && tail.length === 1 && assetNamePattern.test(decodeURIComponent(tail[0] || ""))) {
          const imgFile = Bun.file(join(dir, "static", "images", decodeURIComponent(tail[0]!)));
          if (await imgFile.exists()) {
            return new Response(imgFile, { headers: { "Cache-Control": "no-store" } });
          }
        }
        const server = await previewFor(segment);
        const address = `http://127.0.0.1:${server.port}${url.pathname}`;
        const revision = url.searchParams.get("revision");
        if (revision && /^[a-f0-9]{64}$/.test(revision)) {
          for (let attempt = 0; attempt < 24; attempt++) {
            const response = await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(2000) });
            const body = await response.text();
            if (response.ok && body.includes(`data-revision="${revision}"`)) {
              return new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
            }
            await Bun.sleep(125);
          }
          throw new RequestError("文章已保存，Hugo 尚未完成预览刷新。", 503);
        }
        const reply = await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(3000) });
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (reply.headers.has("Content-Type")) headers.set("Content-Type", reply.headers.get("Content-Type")!);
        const location = reply.headers.get("Location");
        if (location) {
          const redirected = new URL(location, `http://127.0.0.1:${server.port}`);
          headers.set("Location", redirected.pathname + redirected.search);
        }
        return new Response(reply.body, { status: reply.status, headers });
      }
      if (area === "built" && segment && id && siteId.test(id) && request.method === "GET") {
        const root = join(siteDirectory(segment), "builds", id);
        const input = decodeURIComponent(tail.join("/"));
        const filePath = resolve(root, input.endsWith("/") || !input ? input + "index.html" : input);
        if (!filePath.startsWith(root + sep)) throw new RequestError("文件不存在。", 404);
        const file = Bun.file(filePath);
        if (!await file.exists()) throw new RequestError("文件不存在。", 404);
        return new Response(file);
      }
      if (area !== "api" || segment !== "sites") throw new RequestError("页面不存在。", 404);

      if (!id) {
        if (request.method === "GET") return Response.json(await listSites());
        if (request.method === "POST") return Response.json(await createSite(await request.json()), { status: 201 });
      }
      if (!id) throw new RequestError("请求无效。");
      const directory = siteDirectory(id);
      const config = await siteConfig(directory);
      if (!tail.length && request.method === "PATCH") {
        return Response.json(await updateSite(id, directory, await request.json()));
      }
      if (!tail.length && request.method === "DELETE") {
        const trash = join(workspace, "..", "trash");
        await mkdir(trash, { recursive: true });
        await rename(directory, join(trash, id));
        if (preview?.site === id) stopPreview();
        if (browserPreview?.site === id) stopBrowserPreview();
        return Response.json({ deleted: id });
      }
      if (tail[0] === "posts" && !tail[1]) {
        if (request.method === "GET") {
          return Response.json(await posts(directory, {
            q: url.searchParams.get("q") || undefined,
            tag: url.searchParams.get("tag") || undefined,
            draft: url.searchParams.get("draft") || undefined,
          }));
        }
        if (request.method === "POST") return Response.json(await createPost(directory, await request.json()), { status: 201 });
      }
      if (tail[0] === "posts" && tail[1] === "import" && !tail[2] && request.method === "POST") {
        return Response.json(await importMarkdownPost(directory, await request.json()), { status: 201 });
      }
      if (tail[0] === "posts" && fileId.test(tail[1] || "")) {
        const postId = tail[1]!;
        const path = join(directory, "content", postId);
        if (!await Bun.file(path).exists()) throw new RequestError("文章不存在。", 404);

        if (!tail[2]) {
          if (request.method === "GET") {
            const source = await readFile(path, "utf8");
            return Response.json({ id: postId, ...parsePostMeta(source, postId), source });
          }
          if (request.method === "PUT") {
            const { source } = await request.json();
            if (typeof source !== "string" || Buffer.byteLength(source) > maxMarkdownBytes) {
              throw new RequestError("Markdown 文本不能超过 1 MB。");
            }
            await saveFile(path, source);
            await recordSnapshot(directory, postId, source);
            const meta = parsePostMeta(source, postId);
            return Response.json({
              ...meta,
              revision: new Bun.CryptoHasher("sha256").update(source).digest("hex"),
            });
          }
          if (request.method === "DELETE") {
            const trashPosts = join(directory, "trash-posts");
            await mkdir(trashPosts, { recursive: true });
            await rename(path, join(trashPosts, postId));
            return Response.json({ deleted: postId });
          }
        }
        if (tail[2] === "history" && !tail[3] && request.method === "GET") {
          return Response.json(await listSnapshots(directory, postId));
        }
        if (tail[2] === "history" && tail[3] && !tail[4] && request.method === "GET") {
          return Response.json(await getSnapshot(directory, postId, tail[3]));
        }
        if (tail[2] === "history" && tail[3] && tail[4] === "restore" && request.method === "POST") {
          const snap = await getSnapshot(directory, postId, tail[3]);
          const currentSource = await readFile(path, "utf8");
          await recordSnapshot(directory, postId, currentSource);
          await saveFile(path, snap.source);
          const meta = parsePostMeta(snap.source, postId);
          return Response.json({
            ...meta,
            source: snap.source,
            revision: new Bun.CryptoHasher("sha256").update(snap.source).digest("hex"),
          });
        }
      }
      if (tail[0] === "assets" && !tail[1]) {
        if (request.method === "GET") return Response.json(await listAssets(id, directory));
        if (request.method === "POST") return Response.json(await uploadAsset(id, directory, request), { status: 201 });
      }
      if (tail[0] === "assets" && tail[1] && !tail[2] && request.method === "DELETE") {
        const name = decodeURIComponent(tail[1]);
        if (!assetNamePattern.test(name)) throw new RequestError("图片不存在。", 404);
        await rm(join(directory, "static", "images", name), { force: true });
        return Response.json({ deleted: name });
      }
      if (tail[0] === "build" && request.method === "POST") {
        let includeDrafts = false;
        const text = await request.text();
        if (text.trim()) {
          const parsed = JSON.parse(text) as { includeDrafts?: unknown };
          includeDrafts = parsed.includeDrafts === true;
        }
        return Response.json(await buildSite(directory, id, includeDrafts));
      }
      if (tail[0] === "builds" && tail[1] && siteId.test(tail[1]) && tail[2] === "export.zip" && (request.method === "GET" || request.method === "POST")) {
        const buildDir = join(directory, "builds", tail[1]);
        if (!await Bun.file(join(buildDir, "index.html")).exists()) {
          throw new RequestError("找不到构建结果，请先构建静态网站。", 404);
        }
        const entries = await collectFiles(buildDir);
        const zip = createZip(entries);
        const safeTitle = config.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "-").replace(/^-+|-+$/g, "") || "hugo-site";
        const filename = `${safeTitle}-${tail[1].slice(0, 8)}.zip`;
        if (request.method === "POST") {
          let savedPath = "";
          const downloadsDir = join(homedir(), "Downloads");
          try {
            const info = await stat(downloadsDir);
            if (info.isDirectory()) {
              savedPath = join(downloadsDir, filename);
              await saveFile(savedPath, zip);
            }
          } catch { /* fallback to app exports dir */ }
          if (!savedPath) {
            const exportsDir = join(workspace, "..", "exports");
            await mkdir(exportsDir, { recursive: true });
            savedPath = join(exportsDir, filename);
            await saveFile(savedPath, zip);
          }
          return Response.json({
            filename,
            savedPath,
            size: zip.length,
            downloadUrl: `/api/sites/${id}/builds/${tail[1]}/export.zip`,
          });
        }
        return new Response(new Uint8Array(zip), {
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="hugo-site.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`,
            "Cache-Control": "no-store",
          },
        });
      }
      if (tail[0] === "open-build" && request.method === "POST") {
        const { buildId, openExternally } = await request.json();
        if (typeof buildId !== "string") throw new RequestError("缺少构建 ID。");
        const { url: previewUrl } = await openBuildInBrowser(id, buildId);
        let opened = false;
        if (openExternally === true && process.platform === "darwin") {
          const browser = Bun.spawn(["/usr/bin/open", previewUrl], { stdout: "ignore", stderr: "ignore" });
          opened = await browser.exited === 0;
        }
        return Response.json({ url: previewUrl, opened });
      }
      throw new RequestError("接口不存在。", 404);
    } catch (error) {
      if (error instanceof RequestError) return new Response(error.message, { status: error.status });
      console.error(error);
      return new Response("操作失败，请检查输入后重试。", { status: 500 });
    }
  },
};
