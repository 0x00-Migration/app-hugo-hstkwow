import { actions } from "acde:actions";
import { open } from "acde:open";

const siteControls = document.querySelector("#site-controls");
const siteRightControls = document.querySelector("#site-right-controls");
const emptyStage = document.querySelector("#empty-stage");
const studio = document.querySelector("#studio");
const createSiteInitial = document.querySelector("#create-site-initial");
const createSiteModal = document.querySelector("#create-site-modal");
const createSite = document.querySelector("#create-site");
const siteSettingsBtn = document.querySelector("#site-settings-btn");
const siteSettingsModal = document.querySelector("#site-settings-modal");
const siteSettingsForm = document.querySelector("#site-settings-form");
const cancelSiteSettings = document.querySelector("#cancel-site-settings");
const toggleCreateSite = document.querySelector("#toggle-create-site");
const cancelCreateSite = document.querySelector("#cancel-create-site");
const newPostBtn = document.querySelector("#new-post-btn");
const importMdBtn = document.querySelector("#import-md-btn");
const importMdInput = document.querySelector("#import-md-input");
const sites = document.querySelector("#sites");
const siteTheme = document.querySelector("#site-theme");
const postList = document.querySelector("#post-list");
const postSearch = document.querySelector("#post-search");
const postFilter = document.querySelector("#post-filter");
const deletePostBtn = document.querySelector("#delete-post");
const editorPane = document.querySelector("#editor-pane");
const editorEmpty = document.querySelector("#editor-empty");
const editorActive = document.querySelector("#editor-active");
const dirtyIndicator = document.querySelector("#dirty-indicator");
const autoSaveToggle = document.querySelector("#auto-save");
const postTitleInput = document.querySelector("#post-title");
const postDraft = document.querySelector("#post-draft");
const postDate = document.querySelector("#post-date");
const postTags = document.querySelector("#post-tags");
const editor = document.querySelector("#editor");
const editorStats = document.querySelector("#editor-stats");
const tocList = document.querySelector("#toc-list");
const savePost = document.querySelector("#save-post");
const toolbarImageBtn = document.querySelector("#toolbar-image");
const build = document.querySelector("#build");
const buildIncludeDrafts = document.querySelector("#build-include-drafts");
const buildResult = document.querySelector("#build-result");
const buildUrl = document.querySelector("#build-url");
const downloadZip = document.querySelector("#download-zip");
const browserUrl = document.querySelector("#browser-url");
const openBrowser = document.querySelector("#open-browser");
const preview = document.querySelector("#preview");
const previewModeLabel = document.querySelector("#preview-mode-label");
const live = document.querySelector("#live");
const toast = document.querySelector("#toast");
const toastClose = document.querySelector("#toast-close");
const status = document.querySelector("#status");
const deleteSite = document.querySelector("#delete-site");
const confirmModal = document.querySelector("#confirm-modal");
const confirmModalTitle = document.querySelector("#confirm-modal-title");
const confirmModalMessage = document.querySelector("#confirm-modal-message");
const confirmModalOk = document.querySelector("#confirm-modal-ok");
const confirmModalCancel = document.querySelector("#confirm-modal-cancel");
const assetUploadBtn = document.querySelector("#asset-upload-btn");
const assetUploadInput = document.querySelector("#asset-upload-input");
const assetList = document.querySelector("#asset-list");
const historyPanel = document.querySelector("#history-panel");
const historyList = document.querySelector("#history-list");

let site;
let siteList = [];
let postItems = [];
let activePostId = "";
let extraFrontmatterLines = [];
let builtPath;
let savedSource = "";
let previewRequest = 0;
let busy = false;
let searchTimer;
let toastTimer;
let autoSaveTimer;
let insertUploadedImage = false;
let pendingConfirmAction = null;

autoSaveToggle.checked = localStorage.getItem("hugo.autosave") === "1";
autoSaveToggle.addEventListener("change", () => {
  localStorage.setItem("hugo.autosave", autoSaveToggle.checked ? "1" : "0");
  if (autoSaveToggle.checked && isDirty()) scheduleAutoSave();
});

// Layout view switcher (split / write / preview)
const viewButtons = document.querySelectorAll(".view-tabs button[data-view]");
function setView(mode) {
  studio.dataset.view = mode;
  for (const btn of viewButtons) {
    btn.setAttribute("aria-pressed", String(btn.dataset.view === mode));
  }
}
for (const btn of viewButtons) {
  btn.addEventListener("click", () => setView(btn.dataset.view));
}

async function api(path, method = "GET", body, signal) {
  const response = await fetch(`/api/sites${path}`, {
    method,
    signal,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function hideToast() {
  clearTimeout(toastTimer);
  toast.hidden = true;
}

function say(text, error = false) {
  clearTimeout(toastTimer);
  status.textContent = text;
  toast.toggleAttribute("data-error", error);
  toast.hidden = !text;
  if (text) {
    toastTimer = setTimeout(hideToast, error ? 8000 : 4500);
  }
}

toastClose.addEventListener("click", hideToast);

function openConfirm({ title, message, onConfirm }) {
  confirmModalTitle.textContent = title;
  confirmModalMessage.textContent = message;
  pendingConfirmAction = onConfirm;
  confirmModal.hidden = false;
  confirmModalCancel.focus();
}

function closeConfirm() {
  confirmModal.hidden = true;
  pendingConfirmAction = null;
}

confirmModalCancel.addEventListener("click", closeConfirm);
confirmModalOk.addEventListener("click", () => {
  const action = pendingConfirmAction;
  closeConfirm();
  if (action) void action();
});

// Frontmatter <-> clean editor helpers
function splitSource(raw, fallbackTitle = "") {
  let title = fallbackTitle;
  let draft = false;
  let tags = [];
  let date = "";
  const extra = [];
  let body = raw;

  const toml = raw.match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?/);
  if (toml) {
    body = raw.slice(toml[0].length).replace(/^\r?\n/, "");
    for (const line of toml[1].split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const tMatch = trimmed.match(/^title\s*=\s*("(?:[^"\\]|\\.)*")$/);
      if (tMatch) {
        try { title = JSON.parse(tMatch[1]); } catch { /* ignore */ }
        continue;
      }
      const dateMatch = trimmed.match(/^date\s*=\s*("(?:[^"\\]|\\.)*"|[^\s#]+)$/);
      if (dateMatch) {
        date = dateMatch[1].replace(/^["']|["']$/g, "");
        continue;
      }
      const dMatch = trimmed.match(/^draft\s*=\s*(true|false)$/);
      if (dMatch) {
        draft = dMatch[1] === "true";
        continue;
      }
      const tagMatch = trimmed.match(/^tags\s*=\s*(\[[^\]]*\])$/);
      if (tagMatch) {
        try { tags = JSON.parse(tagMatch[1]); } catch { /* ignore */ }
        continue;
      }
      extra.push(line);
    }
    return { title, draft, tags, date, extra, body };
  }

  const yaml = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (yaml) {
    body = raw.slice(yaml[0].length).replace(/^\r?\n/, "");
    const tLine = yaml[1].match(/^title:\s*(.+)$/m)?.[1]?.trim();
    if (tLine) title = tLine.replace(/^["']|["']$/g, "");
    const dateLine = yaml[1].match(/^date:\s*(.+)$/m)?.[1]?.trim();
    if (dateLine) date = dateLine.replace(/^["']|["']$/g, "");
    const dLine = yaml[1].match(/^draft:\s*(true|false)\s*$/m)?.[1];
    if (dLine) draft = dLine === "true";
    const tagLine = yaml[1].match(/^tags:\s*\[([^\]]*)\]\s*$/m)?.[1];
    if (tagLine) tags = tagLine.split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    return { title, draft, tags, date, extra, body };
  }

  return { title, draft, tags, date, extra, body };
}

function composeSource() {
  if (!activePostId) return "";
  const title = postTitleInput.value.trim() || "无标题文章";
  const tags = postTags.value.split(/[,，]+/).map((t) => t.trim()).filter(Boolean);
  const dateVal = postDate.value.trim();
  const lines = ["+++", `title = ${JSON.stringify(title)}`];
  if (dateVal) lines.push(`date = ${JSON.stringify(dateVal)}`);
  if (postDraft.checked) lines.push("draft = true");
  if (tags.length) lines.push(`tags = ${JSON.stringify(tags)}`);
  for (const extra of extraFrontmatterLines) lines.push(extra);
  lines.push("+++");
  return `${lines.join("\n")}\n\n${editor.value}`;
}

function isDirty() {
  return Boolean(activePostId) && composeSource() !== savedSource;
}

function syncDirtyState() {
  const dirty = isDirty();
  dirtyIndicator.hidden = !dirty;
  if (dirty && autoSaveToggle.checked) scheduleAutoSave();
}

function scheduleAutoSave() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    if (autoSaveToggle.checked && isDirty() && !busy && activePostId) {
      void saveCurrentPost(true);
    }
  }, 1200);
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!confirmModal.hidden) closeConfirm();
    else if (!siteSettingsModal.hidden) siteSettingsModal.hidden = true;
    else if (!createSiteModal.hidden) createSiteModal.hidden = true;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
    if (activePostId && !busy) {
      event.preventDefault();
      void saveCurrentPost(false);
    }
  }
});

async function run(work, { lockInputs = true } = {}) {
  if (busy) return;
  busy = true;
  const selector = lockInputs ? "button, input, select, textarea" : "button, select";
  const locked = Array.from(document.querySelectorAll(selector));
  for (const control of locked) control.disabled = true;
  try {
    await work();
  } catch (error) {
    say(error.message, true);
  } finally {
    busy = false;
    for (const control of locked) control.disabled = false;
    savePost.disabled = !activePostId;
    deletePostBtn.disabled = !activePostId;
  }
}

const allowedTags = new Set(
  "A ARTICLE ASIDE B BLOCKQUOTE BR CODE DD DEL DETAILS DIV DL DT EM FOOTER H1 H2 H3 H4 H5 H6 HEADER HR I IMG LI NAV OL P PRE S SECTION SPAN STRONG SUB SUMMARY SUP TABLE TBODY TD TH THEAD TIME TR UL".split(" "),
);
const allowedClasses = new Set([
  "badge", "tags", "tag", "top-nav", "site-brand", "nav-links", "site-header", "site-desc",
  "site-nav", "site-footer", "article-header", "article-body", "toc-box", "post-list",
  "post-card", "post-meta", "summary", "read-more", "lead", "archive-group", "archive-list",
  "tag-cloud", "tag-pill", "pager",
]);

async function renderSite(path, modeText = "实时预览") {
  const request = ++previewRequest;
  try {
    const response = await fetch(path, { cache: "no-store" });
    if (!response.ok) throw new Error(await response.text());
    const html = await response.text();
    if (request !== previewRequest) return false;
    const template = document.createElement("template");
    template.innerHTML = html;
    const content = template.content.querySelector("main");
    if (!content) throw new Error("Hugo 未返回可预览的页面。");
    preview.dataset.theme = content.getAttribute("data-theme") || "paper";
    previewModeLabel.textContent = modeText;

    function render(source, container) {
      for (const item of source.childNodes) {
        if (item.nodeType === 3) {
          container.append(document.createTextNode(item.textContent));
        } else if (allowedTags.has(item.tagName)) {
          const element = document.createElement(item.tagName.toLowerCase());
          if (item.id && /^H[1-6]$/.test(item.tagName)) element.id = `pv-${item.id}`;
          if (item.tagName === "DETAILS" && item.hasAttribute("open")) element.open = true;
          if (item.classList) {
            for (const cls of item.classList) {
              if (allowedClasses.has(cls)) element.classList.add(cls);
            }
          }
          if (item.tagName === "A" && item.getAttribute("href")) {
            const rawHref = item.getAttribute("href");
            if (rawHref.startsWith("#")) {
              element.href = rawHref;
              element.addEventListener("click", (event) => {
                event.preventDefault();
                const target = preview.querySelector(`#pv-${CSS.escape(rawHref.slice(1))}`);
                target?.scrollIntoView({ behavior: "smooth", block: "start" });
              });
            } else {
              const link = new URL(rawHref, new URL(path, window.location.href));
              if (link.origin === window.location.origin && (link.pathname.startsWith("/preview/") || link.pathname.startsWith("/built/"))) {
                element.href = link.pathname + link.search;
                element.addEventListener("click", (event) => {
                  event.preventDefault();
                  const isBuilt = element.getAttribute("href").startsWith("/built/");
                  void renderSite(element.getAttribute("href"), isBuilt ? "静态构建预览" : "实时预览");
                });
              }
            }
          } else if (item.tagName === "IMG" && item.getAttribute("src")) {
            const imgUrl = new URL(item.getAttribute("src"), new URL(path, window.location.href));
            if (imgUrl.origin === window.location.origin && (imgUrl.pathname.startsWith("/preview/") || imgUrl.pathname.startsWith("/built/"))) {
              element.src = imgUrl.pathname + imgUrl.search;
              element.alt = item.getAttribute("alt") || "";
            }
          }
          render(item, element);
          container.append(element);
        }
      }
    }

    preview.replaceChildren();
    render(content, preview);
    preview.scrollTop = 0;
    return true;
  } catch (error) {
    if (request === previewRequest) preview.textContent = `预览加载失败：${error.message}`;
    return false;
  }
}

function refreshPreview(post = "", revision = "") {
  live.hidden = true;
  const path = post ? `${post.slice(0, -3)}/` : "";
  return renderSite(`/preview/${site}/${path}?${revision ? "revision=" + revision : "updated=" + Date.now()}`, "实时预览");
}

function updateEditorInsights() {
  const body = editor.value;
  const cjk = (body.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (body.replace(/[\u4e00-\u9fff]/g, " ").match(/[A-Za-z0-9_]+/g) || []).length;
  const words = cjk + latin;
  const minutes = Math.max(1, Math.ceil(words / 300));
  editorStats.textContent = `约 ${words} 字 · 预计阅读 ${minutes} 分钟`;

  const headings = [];
  const lines = body.split(/\r?\n/);
  let offset = 0;
  let inCodeBlock = false;
  for (const line of lines) {
    if (/^```/.test(line.trim())) inCodeBlock = !inCodeBlock;
    else if (!inCodeBlock) {
      const m = line.match(/^(#{1,4})\s+(.+)$/);
      if (m) headings.push({ level: m[1].length, text: m[2].trim(), offset });
    }
    offset += line.length + 1;
  }
  tocList.replaceChildren(
    ...headings.map((h) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `${"·".repeat(Math.max(0, h.level - 1))}${h.text}`;
      btn.setAttribute("aria-label", `跳转到标题 ${h.text}`);
      btn.addEventListener("click", () => {
        editor.focus();
        editor.setSelectionRange(h.offset, h.offset);
        const approxLine = editor.value.slice(0, h.offset).split("\n").length;
        editor.scrollTop = Math.max(0, (approxLine - 3) * 25);
      });
      return btn;
    }),
  );
  syncDirtyState();
}

function insertAtCursor(snippet, wrapStart, wrapEnd) {
  const start = editor.selectionStart ?? editor.value.length;
  const end = editor.selectionEnd ?? editor.value.length;
  const selected = editor.value.slice(start, end);
  const replacement = wrapStart !== undefined ? `${wrapStart}${selected || snippet}${wrapEnd ?? wrapStart}` : snippet;
  editor.setRangeText(replacement, start, end, "end");
  if (wrapStart !== undefined && !selected) {
    const innerStart = start + wrapStart.length;
    editor.setSelectionRange(innerStart, innerStart + snippet.length);
  }
  editor.focus();
  updateEditorInsights();
}

function prefixCurrentLines(prefix) {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const lineStart = editor.value.lastIndexOf("\n", start - 1) + 1;
  const lineEndIdx = editor.value.indexOf("\n", end);
  const lineEnd = lineEndIdx === -1 ? editor.value.length : lineEndIdx;
  const block = editor.value.slice(lineStart, lineEnd);
  const updated = block.split("\n").map((line, i) => {
    if (prefix === "1. ") return `${i + 1}. ${line}`;
    return `${prefix}${line}`;
  }).join("\n");
  editor.setRangeText(updated, lineStart, lineEnd, "end");
  editor.focus();
  updateEditorInsights();
}

function applyFormat(kind) {
  if (!activePostId) return;
  switch (kind) {
    case "h1": prefixCurrentLines("# "); break;
    case "h2": prefixCurrentLines("## "); break;
    case "h3": prefixCurrentLines("### "); break;
    case "bold": insertAtCursor("加粗文字", "**", "**"); break;
    case "italic": insertAtCursor("斜体文字", "*", "*"); break;
    case "inline-code": insertAtCursor("code", "`", "`"); break;
    case "code": insertAtCursor("\n```txt\n代码示例\n```\n"); break;
    case "ul": prefixCurrentLines("- "); break;
    case "ol": prefixCurrentLines("1. "); break;
    case "task": prefixCurrentLines("- [ ] "); break;
    case "quote": prefixCurrentLines("> "); break;
    case "link": insertAtCursor("链接文字", "[", "](https://example.com)"); break;
    case "table": insertAtCursor("\n| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |\n"); break;
    case "hr": insertAtCursor("\n---\n"); break;
  }
}

// Smart keyboard editing inside #editor (Tab, Shift+Tab, Enter list continuation, Cmd+B/I/K, pair wrap)
editor.addEventListener("keydown", (event) => {
  if (!activePostId) return;

  if (event.metaKey || event.ctrlKey) {
    const key = event.key.toLowerCase();
    if (key === "b") { event.preventDefault(); applyFormat("bold"); return; }
    if (key === "i") { event.preventDefault(); applyFormat("italic"); return; }
    if (key === "k") { event.preventDefault(); applyFormat("link"); return; }
  }

  if (event.key === "Tab") {
    event.preventDefault();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    if (start === end && !event.shiftKey) {
      editor.setRangeText("  ", start, end, "end");
      updateEditorInsights();
      return;
    }
    const lineStart = editor.value.lastIndexOf("\n", start - 1) + 1;
    const lineEndIdx = editor.value.indexOf("\n", end);
    const lineEnd = lineEndIdx === -1 ? editor.value.length : lineEndIdx;
    const lines = editor.value.slice(lineStart, lineEnd).split("\n");
    const updated = event.shiftKey
      ? lines.map((l) => l.replace(/^ {1,2}|\t/, "")).join("\n")
      : lines.map((l) => `  ${l}`).join("\n");
    editor.setRangeText(updated, lineStart, lineEnd, "select");
    updateEditorInsights();
    return;
  }

  if (event.key === "Enter" && !event.isComposing && !event.shiftKey) {
    const pos = editor.selectionStart;
    if (pos === editor.selectionEnd) {
      const lineStart = editor.value.lastIndexOf("\n", pos - 1) + 1;
      const line = editor.value.slice(lineStart, pos);
      const taskMatch = line.match(/^(\s*[-*]\s+\[[ xX]\]\s+)(.*)$/);
      const ulMatch = line.match(/^(\s*[-*+]\s+)(.*)$/);
      const olMatch = line.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
      const quoteMatch = line.match(/^(\s*>\s+)(.*)$/);

      if (taskMatch) {
        event.preventDefault();
        if (!taskMatch[2].trim()) editor.setRangeText("", lineStart, pos, "end");
        else editor.setRangeText(`\n${taskMatch[1].replace(/\[[xX]\]/, "[ ]")}`, pos, pos, "end");
        updateEditorInsights();
        return;
      }
      if (ulMatch) {
        event.preventDefault();
        if (!ulMatch[2].trim()) editor.setRangeText("", lineStart, pos, "end");
        else editor.setRangeText(`\n${ulMatch[1]}`, pos, pos, "end");
        updateEditorInsights();
        return;
      }
      if (olMatch) {
        event.preventDefault();
        if (!olMatch[4].trim()) editor.setRangeText("", lineStart, pos, "end");
        else editor.setRangeText(`\n${olMatch[1]}${Number(olMatch[2]) + 1}${olMatch[3]}`, pos, pos, "end");
        updateEditorInsights();
        return;
      }
      if (quoteMatch) {
        event.preventDefault();
        if (!quoteMatch[2].trim()) editor.setRangeText("", lineStart, pos, "end");
        else editor.setRangeText(`\n${quoteMatch[1]}`, pos, pos, "end");
        updateEditorInsights();
        return;
      }
    }
  }

  const pairs = { "`": "`", "*": "*", "~": "~", "(": ")", "[": "]" };
  if (pairs[event.key] && editor.selectionStart !== editor.selectionEnd) {
    event.preventDefault();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const selected = editor.value.slice(start, end);
    editor.setRangeText(`${event.key}${selected}${pairs[event.key]}`, start, end, "end");
    editor.setSelectionRange(start + 1, end + 1);
    updateEditorInsights();
  }
});

// Paste & Drag-drop image upload directly into editor
async function uploadAndInsertImage(file) {
  if (!site || !file) return;
  await run(async () => {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`/api/sites/${site}/assets`, { method: "POST", body: form });
    if (!response.ok) throw new Error(await response.text());
    const uploaded = await response.json();
    await loadAssets();
    if (activePostId) {
      insertAtCursor(`\n${uploaded.markdown}\n`);
      say(`已上传并插入图片 ${uploaded.name}。`);
    } else {
      say(`已上传图片 ${uploaded.name}。`);
    }
  });
}

editor.addEventListener("paste", (event) => {
  const imageItem = Array.from(event.clipboardData?.items || []).find((i) => i.type.startsWith("image/"));
  if (!imageItem) return;
  const file = imageItem.getAsFile();
  if (!file) return;
  event.preventDefault();
  void uploadAndInsertImage(file);
});

editorPane.addEventListener("dragover", (event) => {
  if (Array.from(event.dataTransfer?.types || []).includes("Files")) {
    event.preventDefault();
    editorPane.classList.add("drag-over");
  }
});
editorPane.addEventListener("dragleave", () => editorPane.classList.remove("drag-over"));
editorPane.addEventListener("drop", (event) => {
  editorPane.classList.remove("drag-over");
  const file = Array.from(event.dataTransfer?.files || []).find((f) => f.type.startsWith("image/"));
  if (!file) return;
  event.preventDefault();
  void uploadAndInsertImage(file);
});

function renderPostList() {
  if (!postItems.length) {
    const li = document.createElement("li");
    li.className = "empty-list-hint";
    li.textContent = postSearch.value.trim() || postFilter.value ? "没有匹配的文章。" : "暂无文章，在上方输入标题新建一篇吧。";
    postList.replaceChildren(li);
    return;
  }
  postList.replaceChildren(
    ...postItems.map((item) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "post-item-btn";
      if (item.id === activePostId) btn.setAttribute("aria-current", "true");

      const titleRow = document.createElement("div");
      titleRow.className = "post-item-title";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = item.title;
      titleRow.append(titleSpan);
      if (item.draft) {
        const draftPill = document.createElement("span");
        draftPill.className = "pill draft";
        draftPill.textContent = "草稿";
        titleRow.append(draftPill);
      }

      btn.append(titleRow);
      if (item.tags?.length) {
        const metaRow = document.createElement("div");
        metaRow.className = "post-item-meta";
        for (const tag of item.tags) {
          const pill = document.createElement("span");
          pill.className = "pill";
          pill.textContent = `#${tag}`;
          metaRow.append(pill);
        }
        btn.append(metaRow);
      }

      btn.addEventListener("click", () => {
        if (item.id === activePostId) return;
        if (isDirty()) {
          say("请先保存当前文章。", true);
          return;
        }
        void run(async () => {
          activePostId = item.id;
          renderPostList();
          await loadPost();
          await refreshPreview(activePostId);
        });
      });

      li.append(btn);
      return li;
    }),
  );
}

async function loadPostList(preferredId) {
  const params = new URLSearchParams();
  if (postSearch.value.trim()) params.set("q", postSearch.value.trim());
  if (postFilter.value) params.set("draft", postFilter.value);
  const qs = params.toString() ? `?${params.toString()}` : "";
  postItems = await api(`/${site}/posts${qs}`);
  if (preferredId && postItems.some((p) => p.id === preferredId)) {
    activePostId = preferredId;
  } else if (!postItems.some((p) => p.id === activePostId)) {
    activePostId = postItems[0]?.id || "";
  }
  renderPostList();
  return postItems;
}

async function loadHistory() {
  if (!site || !activePostId) {
    historyPanel.hidden = true;
    historyList.replaceChildren();
    return;
  }
  historyPanel.hidden = false;
  const items = await api(`/${site}/posts/${activePostId}/history`);
  if (!items.length) {
    const li = document.createElement("li");
    li.textContent = "保存文章后自动记录版本。";
    historyList.replaceChildren(li);
    return;
  }
  historyList.replaceChildren(
    ...items.map((snap) => {
      const li = document.createElement("li");
      const info = document.createElement("span");
      info.className = "history-meta truncate";
      const when = new Date(snap.createdAt).toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
      info.textContent = `${when} · ${snap.chars}字`;
      info.title = `${snap.title} (${when})`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sm";
      btn.textContent = "恢复";
      btn.setAttribute("aria-label", `恢复 ${when} 的版本`);
      btn.addEventListener("click", () => {
        void run(async () => {
          const restored = await api(`/${site}/posts/${activePostId}/history/${snap.id}/restore`, "POST");
          applyLoadedSource(restored.source, restored.title);
          await loadPostList(activePostId);
          await loadHistory();
          await refreshPreview(activePostId, restored.revision);
          say("已恢复历史版本并更新预览。");
        });
      });
      li.append(info, btn);
      return li;
    }),
  );
}

async function loadAssets() {
  if (!site) {
    assetList.replaceChildren();
    return;
  }
  const items = await api(`/${site}/assets`);
  if (!items.length) {
    const li = document.createElement("li");
    li.textContent = "暂无图片，上传或直接粘贴到编辑器即可插入。";
    assetList.replaceChildren(li);
    return;
  }
  assetList.replaceChildren(
    ...items.map((asset) => {
      const li = document.createElement("li");
      const info = document.createElement("div");
      info.className = "asset-meta";
      const img = document.createElement("img");
      img.className = "asset-thumb";
      img.src = asset.url;
      img.alt = asset.name;
      const name = document.createElement("span");
      name.className = "truncate";
      name.textContent = asset.name;
      name.title = `${asset.name} (${Math.max(1, Math.round(asset.size / 1024))} KB)`;
      info.append(img, name);

      const controls = document.createElement("div");
      controls.style.display = "flex";
      controls.style.gap = ".25rem";

      const insertBtn = document.createElement("button");
      insertBtn.type = "button";
      insertBtn.className = "sm";
      insertBtn.textContent = "插入";
      insertBtn.setAttribute("aria-label", `将图片 ${asset.name} 插入到正文`);
      insertBtn.addEventListener("click", () => {
        if (!activePostId) {
          say("请先新建或选择一篇文章。", true);
          return;
        }
        insertAtCursor(`\n${asset.markdown}\n`);
        say(`已插入图片 ${asset.name}，点击「保存文章」生效。`);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "danger sm";
      delBtn.textContent = "删";
      delBtn.setAttribute("aria-label", `删除图片 ${asset.name}`);
      delBtn.addEventListener("click", () => {
        void run(async () => {
          await api(`/${site}/assets/${encodeURIComponent(asset.name)}`, "DELETE");
          await loadAssets();
          say(`已删除图片 ${asset.name}。`);
        });
      });

      controls.append(insertBtn, delBtn);
      li.append(info, controls);
      return li;
    }),
  );
}

function applyLoadedSource(rawSource, fallbackTitle = "") {
  const parsed = splitSource(rawSource, fallbackTitle);
  postTitleInput.value = parsed.title;
  postDraft.checked = parsed.draft;
  postDate.value = parsed.date ? parsed.date.slice(0, 10) : "";
  postTags.value = parsed.tags.join(", ");
  extraFrontmatterLines = parsed.extra;
  editor.value = parsed.body;
  savedSource = composeSource();
  updateEditorInsights();
}

async function loadPost() {
  editorEmpty.hidden = Boolean(activePostId);
  editorActive.hidden = !activePostId;
  savePost.disabled = !activePostId;
  deletePostBtn.disabled = !activePostId;
  if (!activePostId) {
    postTitleInput.value = "";
    postDraft.checked = false;
    postDate.value = "";
    postTags.value = "";
    extraFrontmatterLines = [];
    editor.value = "";
    savedSource = "";
    dirtyIndicator.hidden = true;
    editorStats.textContent = "";
    tocList.replaceChildren();
    historyPanel.hidden = true;
    historyList.replaceChildren();
    return;
  }
  const data = await api(`/${site}/posts/${activePostId}`);
  applyLoadedSource(data.source, data.title);
  await loadHistory();
}

function showBuildLink(path) {
  builtPath = path;
  browserUrl.hidden = true;
  buildResult.hidden = !path;
  if (path) {
    buildUrl.setAttribute("href", path);
  } else {
    buildUrl.removeAttribute("href");
  }
}

async function loadSite(id) {
  const available = await api("");
  siteList = available;
  sites.replaceChildren(...available.map((item) => new Option(item.title, item.id)));
  const hasSites = available.length > 0;
  siteControls.hidden = !hasSites;
  siteRightControls.hidden = !hasSites;
  emptyStage.hidden = hasSites;
  studio.hidden = !hasSites;
  createSiteModal.hidden = true;
  closeConfirm();

  if (!hasSites) {
    site = undefined;
    activePostId = "";
    savedSource = "";
    showBuildLink();
    editor.value = "";
    dirtyIndicator.hidden = true;
    localStorage.removeItem("hugo.site");
    preview.replaceChildren();
    assetList.replaceChildren();
    return;
  }

  const active = available.find((entry) => entry.id === id) || available[0];
  site = active.id;
  sites.value = site;
  siteTheme.value = active.theme || "paper";
  localStorage.setItem("hugo.site", site);
  showBuildLink(localStorage.getItem(`hugo.build.${site}`));
  postSearch.value = "";
  postFilter.value = "";
  activePostId = "";
  await loadPostList();
  await loadPost();
  await refreshPreview();
  await loadAssets();
}

async function handleCreateSiteForm(form) {
  const fields = Object.fromEntries(new FormData(form));
  await run(async () => {
    const created = await api("", "POST", fields);
    form.elements.title.value = "";
    createSiteModal.hidden = true;
    await loadSite(created.id);
    say("站点已创建。");
  });
}

createSiteInitial.addEventListener("submit", (event) => {
  event.preventDefault();
  void handleCreateSiteForm(createSiteInitial);
});

createSite.addEventListener("submit", (event) => {
  event.preventDefault();
  void handleCreateSiteForm(createSite);
});

siteSettingsBtn.addEventListener("click", () => {
  if (busy || !site) return;
  const current = siteList.find((s) => s.id === site);
  if (!current) return;
  siteSettingsForm.elements.title.value = current.title || "";
  siteSettingsForm.elements.description.value = current.description || "";
  siteSettingsForm.elements.author.value = current.author || "";
  siteSettingsModal.hidden = false;
  siteSettingsForm.elements.title.focus();
});

cancelSiteSettings.addEventListener("click", () => {
  siteSettingsModal.hidden = true;
  siteSettingsBtn.focus();
});

siteSettingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!site) return;
  const fields = Object.fromEntries(new FormData(siteSettingsForm));
  void run(async () => {
    const updated = await api(`/${site}`, "PATCH", fields);
    const entry = siteList.find((s) => s.id === site);
    if (entry) Object.assign(entry, updated);
    const opt = sites.selectedOptions[0];
    if (opt) opt.textContent = updated.title;
    siteSettingsModal.hidden = true;
    await refreshPreview(activePostId || "");
    say("站点信息已更新并刷新预览。");
  });
});

toggleCreateSite.addEventListener("click", () => {
  if (busy) return;
  if (isDirty()) {
    say("请先保存当前文章。", true);
    return;
  }
  createSiteModal.hidden = false;
  createSite.elements.title.focus();
});

cancelCreateSite.addEventListener("click", () => {
  createSiteModal.hidden = true;
  toggleCreateSite.focus();
});

sites.addEventListener("change", () => {
  if (isDirty()) {
    sites.value = site;
    say("请先保存当前文章。", true);
    return;
  }
  void run(() => loadSite(sites.value));
});

siteTheme.addEventListener("change", () => {
  if (!site) return;
  const nextTheme = siteTheme.value;
  void run(async () => {
    await api(`/${site}`, "PATCH", { theme: nextTheme });
    const entry = siteList.find((s) => s.id === site);
    if (entry) entry.theme = nextTheme;
    await refreshPreview(activePostId || "");
    say("主题已切换并更新预览。");
  });
});

deleteSite.addEventListener("click", () => {
  if (!site || busy) return;
  if (isDirty()) {
    say("请先保存当前文章。", true);
    return;
  }
  const title = sites.selectedOptions[0]?.textContent || "当前站点";
  const target = site;
  openConfirm({
    title: "删除站点",
    message: `将「${title}」及其文章、构建结果移到回收目录？`,
    onConfirm: () => run(async () => {
      await api(`/${target}`, "DELETE");
      localStorage.removeItem(`hugo.build.${target}`);
      await loadSite();
      say("站点已移到回收目录。");
    }),
  });
});

newPostBtn.addEventListener("click", () => {
  if (busy || !site) return;
  if (isDirty()) {
    say("请先保存当前文章。", true);
    return;
  }
  void run(async () => {
    const created = await api(`/${site}/posts`, "POST", { title: "未命名文章" });
    postSearch.value = "";
    postFilter.value = "";
    await loadPostList(created.id);
    await loadPost();
    await refreshPreview(created.id);
    postTitleInput.focus();
    const len = postTitleInput.value.length;
    postTitleInput.setSelectionRange(len, len);
    say("已新建文章，可直接修改标题和正文。");
  });
});

importMdBtn.addEventListener("click", () => {
  if (busy) return;
  if (isDirty()) {
    say("请先保存当前文章。", true);
    return;
  }
  importMdInput.value = "";
  importMdInput.click();
});

importMdInput.addEventListener("change", () => {
  const file = importMdInput.files?.[0];
  if (!file || !site) return;
  void run(async () => {
    const content = await file.text();
    const imported = await api(`/${site}/posts/import`, "POST", { filename: file.name, content });
    postSearch.value = "";
    postFilter.value = "";
    await loadPostList(imported.id);
    await loadPost();
    await refreshPreview(imported.id);
    say(`已导入文章「${imported.title}」。`);
  });
});

postSearch.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (busy || !site) return;
    if (isDirty()) {
      say("请先保存当前文章再筛选。", true);
      return;
    }
    void run(async () => {
      await loadPostList(activePostId);
      await loadPost();
    });
  }, 200);
});

postFilter.addEventListener("change", () => {
  if (busy || !site) return;
  if (isDirty()) {
    say("请先保存当前文章再筛选。", true);
    return;
  }
  void run(async () => {
    await loadPostList(activePostId);
    await loadPost();
  });
});

deletePostBtn.addEventListener("click", () => {
  if (!site || !activePostId || busy) return;
  const current = postItems.find((p) => p.id === activePostId);
  const targetPost = activePostId;
  openConfirm({
    title: "删除文章",
    message: `将文章「${current?.title || targetPost}」移到回收目录？`,
    onConfirm: () => run(async () => {
      await api(`/${site}/posts/${targetPost}`, "DELETE");
      activePostId = "";
      await loadPostList();
      await loadPost();
      await refreshPreview();
      say("文章已移到回收目录。");
    }),
  });
});

postTitleInput.addEventListener("input", syncDirtyState);
postDraft.addEventListener("change", syncDirtyState);
postDate.addEventListener("change", syncDirtyState);
postTags.addEventListener("input", syncDirtyState);
editor.addEventListener("input", updateEditorInsights);

document.querySelector(".toolbar").addEventListener("click", (event) => {
  const btn = event.target.closest("button[data-md]");
  if (btn) applyFormat(btn.dataset.md);
});

toolbarImageBtn.addEventListener("click", () => {
  if (busy || !site) return;
  insertUploadedImage = true;
  assetUploadInput.value = "";
  assetUploadInput.click();
});

assetUploadBtn.addEventListener("click", () => {
  if (busy || !site) return;
  insertUploadedImage = false;
  assetUploadInput.value = "";
  assetUploadInput.click();
});

assetUploadInput.addEventListener("change", () => {
  const file = assetUploadInput.files?.[0];
  if (!file || !site) return;
  const shouldInsert = insertUploadedImage;
  insertUploadedImage = false;
  if (shouldInsert) {
    void uploadAndInsertImage(file);
  } else {
    void run(async () => {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`/api/sites/${site}/assets`, { method: "POST", body: form });
      if (!response.ok) throw new Error(await response.text());
      const uploaded = await response.json();
      await loadAssets();
      say(`已上传图片 ${uploaded.name}，点击「插入」即可引用。`);
    });
  }
});

async function saveCurrentPost(silent = false) {
  if (!activePostId) return;
  clearTimeout(autoSaveTimer);
  await run(async () => {
    const id = activePostId;
    const source = composeSource();
    const saved = await api(`/${site}/posts/${id}`, "PUT", { source });
    savedSource = source;
    dirtyIndicator.hidden = true;
    await loadPostList(id);
    await loadHistory();
    if (!silent) say("已保存，正在刷新预览…");
    if (await refreshPreview(id, saved.revision)) {
      say(silent ? "已自动保存并更新预览。" : "已保存，预览已更新。");
    } else {
      say("文章已保存，请查看预览区的提示。", true);
    }
  }, { lockInputs: false });
}

savePost.addEventListener("click", () => { void saveCurrentPost(false); });

build.addEventListener("click", () => {
  if (isDirty()) {
    say("请先保存当前文章，再构建网站。", true);
    return;
  }
  void run(async () => {
    say("正在构建静态网站…");
    const { path } = await api(`/${site}/build`, "POST", { includeDrafts: buildIncludeDrafts.checked });
    localStorage.setItem(`hugo.build.${site}`, path);
    showBuildLink(path);
    say("构建完成，可应用内查看、在浏览器打开或下载 ZIP。");
  });
});

buildUrl.addEventListener("click", (event) => {
  event.preventDefault();
  if (!builtPath || busy) return;
  void renderSite(builtPath, "静态构建预览");
  live.hidden = false;
});

downloadZip.addEventListener("click", () => {
  if (!site || !builtPath) return;
  void run(async () => {
    const buildId = builtPath.split("/").filter(Boolean).at(-1);
    say("正在打包静态站点 ZIP…");
    const result = await api(`/${site}/builds/${buildId}/export.zip`, "POST");
    say(`已导出 ZIP（${Math.max(1, Math.round(result.size / 1024))} KB）至：${result.savedPath}`);
  }, { lockInputs: false });
});

openBrowser.addEventListener("click", () => {
  if (!site || !builtPath) return;
  void run(async () => {
    say("正在启动浏览器预览…");
    const buildId = builtPath.split("/").filter(Boolean).at(-1);
    const { url, opened } = await api(`/${site}/open-build`, "POST", { buildId, openExternally: true });
    browserUrl.href = url;
    browserUrl.textContent = url;
    browserUrl.hidden = false;
    try {
      if (!opened) await open({ kind: "open-link", url });
      say("已请求在系统默认浏览器打开构建结果。");
    } catch {
      say("浏览器预览已启动，可复制 127.0.0.1 地址到浏览器。");
    }
  });
});

live.addEventListener("click", () => { void refreshPreview(activePostId || ""); });

function registerAction(name, execute) {
  actions.handle(name, async (args, call) => {
    if (busy || isDirty()) {
      return { error: { code: "editor_busy", message: "请先保存当前文章，或等待当前操作完成。" } };
    }
    let result;
    await run(async () => {
      try {
        result = { ok: true, output: await execute(args, call.signal) };
      } catch (error) {
        result = { error: { code: "hugo_action_failed", message: error.message } };
        say(error.message, true);
      }
    });
    return result;
  });
}

registerAction("list_sites", async (_args, signal) => {
  const list = await api("", "GET", undefined, signal);
  return { sites: list };
});

registerAction("create_site", async ({ title, theme, description, author }, signal) => {
  const created = await api("", "POST", { title, theme, description, author }, signal);
  await loadSite(created.id);
  say("站点已创建。");
  return created;
});

registerAction("create_article", async ({ siteId, title, markdown, draft, tags }, signal) => {
  const id = siteId || site;
  if (!id) throw new Error("请先创建一个站点。");
  const created = await api(`/${encodeURIComponent(id)}/posts`, "POST", { title, markdown, draft, tags }, signal);
  await loadSite(id);
  activePostId = created.id;
  renderPostList();
  await loadPost();
  await refreshPreview(created.id);
  say("文章已创建并保存。");
  return { id: created.id, title: created.title };
});

registerAction("update_article", async ({ siteId, articleId, source }, signal) => {
  const id = siteId || site;
  const postId = articleId || activePostId;
  if (!id) throw new Error("请先创建一个站点。");
  if (!postId) throw new Error("请先创建或选择一篇文章。");
  const saved = await api(`/${encodeURIComponent(id)}/posts/${encodeURIComponent(postId)}`, "PUT", { source }, signal);
  await loadSite(id);
  activePostId = postId;
  renderPostList();
  await loadPost();
  await refreshPreview(postId, saved.revision);
  say("文章已更新并刷新预览。");
  return { id: postId, title: saved.title, revision: saved.revision };
});

registerAction("build_site", async ({ siteId, includeDrafts }, signal) => {
  const id = siteId || site;
  if (!id) throw new Error("请先创建一个站点。");
  const result = await api(`/${encodeURIComponent(id)}/build`, "POST", { includeDrafts: Boolean(includeDrafts) }, signal);
  localStorage.setItem(`hugo.build.${id}`, result.path);
  await loadSite(id);
  await renderSite(result.path, "静态构建预览");
  live.hidden = false;
  say("构建完成，已打开静态网站。");
  return {
    path: result.path,
    buildId: result.buildId,
    zipUrl: `/api/sites/${encodeURIComponent(id)}/builds/${encodeURIComponent(result.buildId)}/export.zip`,
  };
});

void run(() => loadSite(localStorage.getItem("hugo.site")));
