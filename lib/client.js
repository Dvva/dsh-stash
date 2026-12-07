/**
 * dsh-stash —— 客户端半边。
 *
 * 落点：
 *   conversation.input.right  发送按钮左边那颗绿色圆按钮：按一下把输入框内容压进积压篮
 *   conversation.input.dock   输入框上方的条带：当前会话 N 条 · 全部 M 条
 *   总览浮层                  按会话折叠、逐条编辑、每个会话一个「发送到」下拉 + 一键发送
 *
 * 关键事实（2026-12-07 实测）：桌面版 URL 是 `dsh-app://app/`，DOM 上也没有
 * `data-session-id`，客户端拿不到会话 id。所以用 `document.title`（= 会话标题）
 * 做分组 key；要发到别的会话时，由总览里的下拉框选目标（id 来自宿主 /sessions）。
 */
window.__ModuleLoader__.load({
  id: "dsh-stash",
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const { createElement: h, useCallback, useEffect, useMemo, useRef, useState } = React;

    const API = "/dsh-stash/api";
    const CSS_TAG = "dsh-stash/css";
    const POLL_MS = 2000;
    const THEME_KEY = "dsh-stash:theme";
    const TITLE_SUFFIX = /\s*[—–-]\s*DeepSeek Harness\s*$/i;

    /* ------------------------------------------------------------------ css */

    const CSS = [
      /* 主按钮：尺寸/形状对齐发送按钮，颜色改绿 */
      ".ds-fab{position:relative;display:inline-flex;align-items:center;justify-content:center;",
      "width:30px;height:30px;padding:0;border:0;border-radius:999px;cursor:pointer;",
      "background:var(--dsw-alias-state-success-primary,#22a06b);color:#fff;font-size:15px;line-height:1;",
      "transition:filter .15s ease,transform .12s ease}",
      ".ds-fab:hover{filter:brightness(1.09)}",
      ".ds-fab:active{transform:scale(.95)}",
      ".ds-fab:disabled{opacity:.55;cursor:default;transform:none}",
      ".ds-fab[data-ok='1']{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary,#22a06b) 35%,transparent)}",
      ".ds-fab[data-err='1']{background:var(--dsw-alias-state-warning-primary,#d97706)}",
      ".ds-badge{position:absolute;top:-4px;right:-4px;min-width:15px;height:15px;padding:0 4px;border-radius:999px;",
      "background:var(--dsw-alias-bg-base,#1b1c20);color:var(--dsw-alias-state-success-primary,#22a06b);",
      "font-size:10px;line-height:15px;font-weight:600;text-align:center;box-shadow:0 0 0 1px rgba(0,0,0,.28)}",
      /* 输入框上方：紧凑胶囊，实色背景（不透明），靠右，不再通栏 */
      ".ds-dock{display:flex;align-items:center;gap:8px;flex-wrap:wrap;box-sizing:border-box;",
      "width:max-content;max-width:100%;margin:0 0 6px auto;padding:3px 4px 3px 12px;border-radius:999px;",
      "font-size:12px;line-height:18px;color:#1f2329;background:#fff;",
      "border:1px solid rgba(0,0,0,.10);box-shadow:0 1px 3px rgba(0,0,0,.07)}",
      ".ds-dock b{color:inherit;font-weight:600}",
      ".ds-dock .ds-mini{padding:0 8px;height:22px;border-color:rgba(0,0,0,.14);color:inherit}",
      ".ds-dock .ds-mini.ds-primary{color:#fff;border-color:transparent}",
      "@media (prefers-color-scheme: dark){",
      ".ds-dock{color:#e8e8ea;background:#26272b;border-color:rgba(255,255,255,.16);box-shadow:0 1px 3px rgba(0,0,0,.35)}",
      ".ds-dock .ds-mini{border-color:rgba(255,255,255,.22)}",
      "}",
      ".ds-note{color:inherit;opacity:.8}",
      ".ds-sp{flex:1 1 auto}",
      ".ds-mini{height:24px;padding:0 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);",
      "background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}",
      ".ds-mini:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-brand-primary)}",
      ".ds-mini.ds-primary{background:var(--dsw-alias-state-success-primary,#22a06b);color:#fff;border-color:transparent}",
      ".ds-mini.ds-primary:hover{filter:brightness(1.08)}",
      ".ds-mini:disabled{opacity:.5;cursor:default}",
      ".ds-list{display:flex;flex-direction:column;gap:4px;width:100%;margin-top:4px}",
      ".ds-row{display:flex;gap:6px;align-items:flex-start;padding:4px 6px;border-radius:6px}",
      ".ds-row:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}",
      ".ds-text{flex:1 1 auto;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary)}",
      ".ds-del{border:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font-size:12px;padding:0 4px}",
      ".ds-del:hover{color:#e5534b}",
      ".ds-edit{flex:1 1 auto;box-sizing:border-box;width:100%;min-height:54px;padding:6px 8px;border-radius:6px;",
      "border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-l2,#fff);",
      "color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.55;resize:vertical;outline:none}",
      /* 总览 */
      ".ds-mask{position:fixed;inset:0;z-index:90;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)}",
      ".ds-panel{max-height:80vh;overflow:auto;box-sizing:border-box;padding:14px;",
      "border-radius:14px;border:.5px solid var(--dsw-alias-border-l2);box-shadow:0 24px 64px rgba(0,0,0,.35);",
      "background:#ffffff;color:#1f2329}",
      ".ds-panel.ds-dark{background:#26272b;color:#e8e8ea}",
      ".ds-panel.ds-light{background:#ffffff;color:#1f2329}",
      ".ds-head{display:flex;align-items:center;gap:8px}",
      ".ds-head h3{margin:0;font-size:15px;font-weight:600;flex:1 1 auto}",
      ".ds-hint{margin:6px 0 12px;font-size:12px;line-height:18px;opacity:.72}",
      ".ds-group{margin-top:8px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2);overflow:hidden}",
      ".ds-gh{display:flex;align-items:center;gap:8px;padding:8px 10px;font-size:12.5px;flex-wrap:wrap;",
      "background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent)}",
      ".ds-caret{border:0;background:transparent;color:inherit;cursor:pointer;font-size:12px;padding:0 2px;opacity:.8}",
      ".ds-gh b{font-weight:600;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".ds-count{opacity:.65;font-size:12px}",
      ".ds-select{height:24px;max-width:220px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);",
      "background:transparent;color:inherit;font:inherit;font-size:12px;padding:0 4px;outline:none}",
      ".ds-body{padding:6px 10px 10px}",
      ".ds-foot{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;align-items:center}",
      ".ds-empty{font-size:12px;opacity:.7;padding:8px 0}",
    ].join("");

    function injectStyles() {
      const old = document.getElementById(CSS_TAG);
      if (old) old.remove();
      const el = document.createElement("style");
      el.id = CSS_TAG;
      el.textContent = CSS;
      document.head.appendChild(el);
    }

    /* ---------------------------------------------------------------- store */

    const state = { items: [], rev: -1, error: "", sessions: [], sessionsAt: 0 };
    const listeners = new Set();
    function emit() {
      for (const fn of listeners) fn();
    }
    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
    function useStore() {
      const [, force] = useState(0);
      useEffect(() => subscribe(() => force((n) => n + 1)), []);
      return state;
    }

    async function request(path, init) {
      const res = await fetch(API + path, {
        headers: { "content-type": "application/json" },
        ...init,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload.ok === false) {
        throw new Error(payload.error || "请求失败 " + res.status);
      }
      return payload;
    }

    let pollTimer = null;
    let inFlight = false;
    async function refresh() {
      if (inFlight) return;
      inFlight = true;
      try {
        const payload = await request("/state");
        state.items = Array.isArray(payload.items) ? payload.items : [];
        state.rev = payload.rev;
        state.error = "";
      } catch (error) {
        state.error = String(error?.message ?? error);
      } finally {
        inFlight = false;
        emit();
      }
    }
    function startPolling() {
      if (pollTimer) return;
      void refresh();
      pollTimer = setInterval(() => void refresh(), POLL_MS);
    }

    async function loadSessions(force) {
      if (!force && Date.now() - state.sessionsAt < 30000 && state.sessions.length > 0) {
        return state.sessions;
      }
      const payload = await request("/sessions");
      state.sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
      state.sessionsAt = Date.now();
      emit();
      return state.sessions;
    }

    /* ----------------------------------------------------- session identity */

    /** 会话标题 = document.title 去掉「— DeepSeek Harness」后缀。 */
    function currentTitle() {
      try {
        return String(document.title || "").replace(TITLE_SUFFIX, "").trim();
      } catch {
        return "";
      }
    }

    function groupKeyOf(item) {
      return item.sessionKey || item.sessionTitle || "未命名会话";
    }

    function composerEl() {
      for (const selector of [
        '[data-lexical-editor="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
      ]) {
        for (const el of document.querySelectorAll(selector)) {
          if (el && el.offsetParent !== null) return el;
        }
      }
      return null;
    }

    function readComposerText() {
      const el = composerEl();
      return el ? String(el.innerText || "") : "";
    }

    function selectComposerAll() {
      const el = composerEl();
      if (!el) return false;
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    }

    /** 取 Lexical 的 editor 实例：Lexical 会把 __lexicalEditor 挂在 contenteditable 根节点上。 */
    function lexicalEditorOf(el) {
      try {
        if (el && el.__lexicalEditor) return el.__lexicalEditor;
        const key = Object.keys(el || {}).find((k) => k.indexOf("lexicalEditor") >= 0);
        return key ? el[key] : null;
      } catch {
        return null;
      }
    }

    /** 拼一个 Lexical 序列化状态（多行拆成多个 paragraph，空行留空段落）。 */
    function buildLexicalState(text) {
      const paragraph = (line) => ({
        children:
          line === ""
            ? []
            : [{ detail: 0, format: 0, mode: "normal", style: "", text: line, type: "text", version: 1 }],
        direction: "ltr",
        format: "",
        indent: 0,
        type: "paragraph",
        version: 1,
        textFormat: 0,
        textStyle: "",
      });
      return {
        root: {
          children: String(text)
            .split(/\r?\n/)
            .map((line) => paragraph(line)),
          direction: "ltr",
          format: "",
          indent: 0,
          type: "root",
          version: 1,
        },
      };
    }

    /**
     * 直接走 Lexical 的编辑器 API 替换内容（不依赖焦点、不依赖 execCommand，
     * 后台窗口也能写；这是最可靠的一条路）。
     */
    function writeViaLexical(el, text) {
      const editor = lexicalEditorOf(el);
      if (!editor) return false;
      if (typeof editor.parseEditorState !== "function" || typeof editor.setEditorState !== "function") {
        return false;
      }
      try {
        const next = editor.parseEditorState(buildLexicalState(text));
        editor.setEditorState(next);
        return true;
      } catch {
        return false;
      }
    }

    /** 把诊断信息打到宿主日志，不影响主流程（fire-and-forget）。 */
    function reportDiag(detail) {
      try {
        void request("/debug", { method: "POST", body: JSON.stringify(detail) }).catch(() => {});
      } catch {
        /* 忽略 */
      }
    }

    /** 用 paste 事件往 Lexical 里塞文本（Lexical 的 paste 处理不校验 isTrusted）。 */
    function pasteIntoComposer(el, text) {
      try {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        const event = new ClipboardEvent("paste", {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
        });
        el.dispatchEvent(event);
        return true;
      } catch {
        return false;
      }
    }

    /** 清空输入框：优先 Lexical API，其次原生编辑命令；绝不直接改写节点（会破坏状态、输入框锁死）。 */
    function clearComposer() {
      const el = composerEl();
      if (!el) return false;
      if (writeViaLexical(el, "")) {
        if (String(el.innerText || "").trim() === "") return true;
      }
      el.focus();
      if (!selectComposerAll()) return false;
      try {
        document.execCommand("delete");
      } catch {
        return false;
      }
      return String(el.innerText || "").trim() === "";
    }

    /** 忽略空白差异判断写入是否生效（Lexical 会把空行渲染成不同数量的换行）。 */
    function containsText(haystack, needle) {
      const strip = (value) => String(value || "").replace(/\s+/g, "");
      const target = strip(needle);
      return Boolean(target) && strip(haystack).includes(target);
    }

    /**
     * 写入输入框。四级降级（按可靠性排序）：
     * 1) Lexical editor API（setEditorState）—— 不依赖焦点，后台窗口也能写；
     * 2) execCommand('insertText') —— 浏览器原生编辑命令，Lexical 能正确同步；
     * 3) dispatch paste 事件 —— Lexical 的 paste 处理，不校验 isTrusted；
     * 4) 返回 false，由调用方复制到剪贴板并提示。
     * 失败时把现场打到宿主日志，便于定位（不再靠猜）。
     */
    function writeComposer(text) {
      const el = composerEl();
      const diag = {
        where: "writeComposer",
        hasFocus: document.hasFocus(),
        textLen: text.length,
      };
      if (!el) {
        reportDiag({ ...diag, fail: "no-composer" });
        return false;
      }
      diag.activeIsEl = document.activeElement === el;
      const probe = text.slice(0, 20);

      // 1) Lexical API
      try {
        if (writeViaLexical(el, text)) {
          diag.step = "lexical";
          diag.ok = containsText(el.innerText, probe);
          if (diag.ok) return true;
        } else {
          diag.lexical = "unavailable";
        }
      } catch (error) {
        diag.lexicalError = String(error && error.message ? error.message : error);
      }

      el.focus();
      if (!selectComposerAll()) {
        reportDiag({ ...diag, step: "no-selection", ok: false });
        return false;
      }
      diag.beforeLen = String(el.innerText || "").length;

      // 2) execCommand
      try {
        document.execCommand("insertText", false, text);
      } catch (error) {
        diag.execError = String(error && error.message ? error.message : error);
      }
      diag.afterExecLen = String(el.innerText || "").length;
      let ok = containsText(el.innerText, probe);
      let step = "insertText";

      // 3) paste 事件（先清干净，避免半截残留）
      if (!ok) {
        step = "paste";
        clearComposer();
        diag.afterClearLen = String(el.innerText || "").length;
        pasteIntoComposer(el, text);
        ok = containsText(el.innerText, probe);
      }
      diag.step = step;
      diag.afterLen = String(el.innerText || "").length;
      diag.ok = ok;
      if (!ok) reportDiag(diag);
      return ok;
    }

    /* ------------------------------------------------- 切换会话 + 直接发送 */

    function isVisible(el) {
      return Boolean(el && el.offsetParent !== null);
    }

    /** 侧栏会话列表项（UIA 里是 role=treeitem）。 */
    function sessionItems() {
      const out = [];
      for (const el of document.querySelectorAll('[role="treeitem"]')) {
        if (isVisible(el)) out.push(el);
      }
      return out;
    }

    /** 按标题在侧栏里找到会话并点开；找不到返回 false。 */
    function switchSession(title) {
      const target = String(title || "").trim();
      if (!target) return false;
      const items = sessionItems();
      const hit = items.find((el) => String(el.innerText || el.textContent || "").includes(target));
      if (!hit) return false;
      try {
        hit.scrollIntoView({ block: "nearest" });
      } catch {
        /* 忽略 */
      }
      const diag = {
        where: "switchSession",
        titleLen: target.length,
        itemCount: items.length,
        tag: hit.tagName,
        role: hit.getAttribute("role") || "",
      };
      try {
        // 原生 click 走完整事件链，比手搓 MouseEvent 更接近真实点击
        hit.click();
      } catch (error) {
        reportDiag({ ...diag, fail: "click-threw", error: String(error && error.message ? error.message : error) });
        throw error;
      }
      return true;
    }

    async function waitUntil(check, timeout, step) {
      const span = timeout || 5000;
      const tick = step || 120;
      const started = Date.now();
      while (Date.now() - started < span) {
        try {
          if (check()) return true;
        } catch {
          /* 忽略 */
        }
        await new Promise((resolve) => setTimeout(resolve, tick));
      }
      return false;
    }

    /** 点发送按钮；找不到就派发 Enter 让 composer 自己提交。返回走的路。 */
    function submitComposer() {
      const buttons = [];
      for (const el of document.querySelectorAll("button")) {
        if (isVisible(el) && !el.disabled) buttons.push(el);
      }
      const labelOf = (el) =>
        `${el.getAttribute("aria-label") || ""}/${el.getAttribute("title") || ""}/${String(el.innerText || "").trim().slice(0, 8)}`;
      const send = buttons.find((el) => {
        // 不能误中插件自己的「暂存」按钮：它的 title 里有「不发送」。
        if (el.classList.contains("ds-fab")) return false;
        const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`.trim();
        if (!label || /不发送/.test(label)) return false;
        return /^发送|^send/i.test(label);
      });
      reportDiag({
        where: "submitComposer",
        picked: send ? labelOf(send) : "none",
        candidates: buttons.map(labelOf),
      });
      if (send) {
        send.click();
        return "button";
      }
      const el = composerEl();
      if (!el) return "";
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(event);
      return "enter";
    }

    /**
     * 非当前会话：按标题切过去 → 等输入框就位 → 写入 → 提交。
     * 任何一步失败都把现场打到宿主日志，并抛出可直接展示的中文原因。
     */
    async function openAndSend(group) {
      const title = String(group.title || "").trim();
      const text = mergeText(group.items);
      const diag = { where: "openAndSend", title, textLen: text.length, treeItems: sessionItems().length };
      const switched = switchSession(title);
      diag.switched = switched;
      if (!switched) {
        reportDiag({ ...diag, fail: "no-session-item" });
        throw new Error(`没在左侧会话列表里找到「${readableTitle(group)}」，请手动切过去再点「合并到输入框」`);
      }
      const arrived = await waitUntil(() => currentTitle() === title && composerEl(), 6000);
      diag.arrived = arrived;
      const wrote = await writeComposerAsync(text);
      diag.wrote = wrote;
      if (!wrote) {
        reportDiag({ ...diag, fail: "write-failed" });
        throw new Error(`已切到「${readableTitle(group)}」，但写不进输入框，请手动粘贴`);
      }
      const via = submitComposer();
      diag.via = via;
      reportDiag({ ...diag, sent: Boolean(via) });
      return { switched: true, wrote, via, arrived };
    }

    /**
     * 写入并给 Lexical 留出渲染时间再确认。
     * 关键事实（2026-12-07 实测）：setEditorState 之后 React 的渲染是异步的，
     * 同步读 el.innerText 会读到旧值 —— 之前就是因此误判「没写进去」，又清空重试。
     */
    async function writeComposerAsync(text) {
      const el = composerEl();
      if (!el) {
        reportDiag({ where: "writeComposerAsync", fail: "no-composer" });
        return false;
      }
      const probe = text.slice(0, 20);
      if (writeViaLexical(el, text)) {
        const ok = await waitUntil(() => containsText(el.innerText, probe), 1200, 60);
        reportDiag({ where: "writeComposerAsync", step: "lexical", ok, len: String(el.innerText || "").length });
        return ok;
      }
      return writeComposer(text);
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    }

    /* --------------------------------------------------------------- actions */

    async function stashCurrentDraft() {
      const text = readComposerText();
      if (!text.trim()) throw new Error("输入框是空的");
      const title = currentTitle();
      await request("/add", {
        method: "POST",
        body: JSON.stringify({ text, sessionKey: title, sessionTitle: title }),
      });
      const cleared = clearComposer();
      await refresh();
      return { cleared };
    }

    async function removeItem(id) {
      await request("/remove", { method: "POST", body: JSON.stringify({ id }) });
      await refresh();
    }

    async function updateItem(id, text) {
      await request("/update", { method: "POST", body: JSON.stringify({ id, text }) });
      await refresh();
    }

    function mergeText(items) {
      return items.map((item, index) => `${index + 1}. ${String(item.text || "").trim()}`).join("\n\n");
    }

    function groupAll(items) {
      const map = new Map();
      for (const item of items) {
        const key = groupKeyOf(item);
        if (!map.has(key)) map.set(key, { key, title: key, items: [] });
        map.get(key).items.push(item);
      }
      return Array.from(map.values()).sort((a, b) => {
        if (a.key === currentTitle()) return -1;
        if (b.key === currentTitle()) return 1;
        return b.items.length - a.items.length;
      });
    }

    /** 发一组：当前会话写回输入框；其它会话需要一个明确的目标 id。 */
    async function sendGroup(group, targetId, isCurrent) {
      const text = mergeText(group.items);
      if (isCurrent) {
        if (await writeComposerAsync(text)) return { via: "composer" };
        const copied = await copyText(text);
        throw new Error(copied ? "写不进输入框，已复制到剪贴板" : "写不进输入框，也没能复制");
      }
      if (!targetId) throw new Error("没选目标会话");
      await request("/deliver", {
        method: "POST",
        body: JSON.stringify({ sessionId: targetId, text, title: "积压发送" }),
      });
      return { via: "schedule" };
    }

    /* ------------------------------------------------------------ components */

    /** 把 `session-xxxxxxxx` 这类原始标题换成能读的名字（附第一条的时间）。 */
    function readableTitle(group) {
      const raw = String(group.title || "").trim();
      if (!raw) return "未命名会话";
      const m = raw.match(/^session[-_ ]?([0-9a-z]{4,})/i);
      if (!m) return raw;
      const first = group.items && group.items[0];
      const stamp = first && first.createdAt ? new Date(first.createdAt) : null;
      const pad = (n) => String(n).padStart(2, "0");
      const when = stamp
        ? `${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}:${pad(stamp.getMinutes())}`
        : "";
      return when ? `会话 ${m[1].slice(0, 6)}（${when} 起）` : `会话 ${m[1].slice(0, 6)}`;
    }

    function StashButton() {
      const store = useStore();
      const [busy, setBusy] = useState(false);
      const [flash, setFlash] = useState(null);
      const [tip, setTip] = useState("");

      const title = currentTitle();
      const mine = store.items.filter((item) => groupKeyOf(item) === title);

      const onClick = useCallback(async () => {
        if (busy) return;
        setBusy(true);
        try {
          const result = await stashCurrentDraft();
          setFlash("ok");
          setTip(result && result.cleared ? "已暂存" : "已暂存（输入框没清掉，请手动清）");
        } catch (error) {
          setFlash("err");
          setTip(String(error?.message ?? error));
        } finally {
          setBusy(false);
          setTimeout(() => {
            setFlash(null);
            setTip("");
          }, 1600);
        }
      }, [busy]);

      return h(
        "button",
        {
          type: "button",
          className: "ds-fab",
          "data-ok": flash === "ok" ? "1" : undefined,
          "data-err": flash === "err" ? "1" : undefined,
          title: tip || "暂存：把输入框里的内容压进积压篮（不发送、不调模型）",
          "aria-label": "暂存当前输入",
          onClick,
          disabled: busy,
        },
        h("span", { "aria-hidden": "true" }, flash === "ok" ? "✓" : "＋"),
        mine.length > 0 ? h("span", { className: "ds-badge" }, mine.length > 99 ? "99+" : String(mine.length)) : null,
      );
    }

    function StashDock() {
      const store = useStore();
      const [showAll, setShowAll] = useState(false);
      const [msg, setMsg] = useState("");
      const [busy, setBusy] = useState(false);

      const title = currentTitle();
      const mine = store.items.filter((item) => groupKeyOf(item) === title);
      const total = store.items.length;
      if (total === 0) return null;

      async function onSendMine() {
        setBusy(true);
        setMsg("");
        try {
          const result = await sendGroup({ items: mine }, "", true);
          setMsg(result.via === "composer" ? `已把 ${mine.length} 条合并到输入框，按 Enter 发送` : "已投递");
        } catch (error) {
          setMsg(String(error?.message ?? error));
        } finally {
          setBusy(false);
          setTimeout(() => setMsg(""), 4000);
        }
      }

      return h(
        "div",
        { className: "ds-dock" },
        h(
          "span",
          null,
          "当前会话积压 ",
          h("b", null, String(mine.length)),
          " 条 · 全部积压 ",
          h("b", null, String(total)),
          " 条",
        ),
        msg ? h("span", { className: "ds-note" }, msg) : null,
        h("span", { className: "ds-sp" }),
        mine.length > 0
          ? h("button", { type: "button", className: "ds-mini ds-primary", onClick: onSendMine, disabled: busy }, busy ? "处理中…" : "合并到输入框")
          : null,
        h("button", { type: "button", className: "ds-mini", onClick: () => setShowAll(true) }, "全部积压"),
        showAll ? h(StashDialog, { onClose: () => setShowAll(false) }) : null,
      );
    }

    function EditableRow({ item }) {
      const [editing, setEditing] = useState(false);
      const [draft, setDraft] = useState(item.text);
      const [saving, setSaving] = useState(false);
      const ref = useRef(null);

      useEffect(() => {
        if (editing && ref.current) {
          ref.current.focus();
          ref.current.setSelectionRange(draft.length, draft.length);
        }
      }, [editing]);

      async function save() {
        if (saving) return;
        const next = draft.trim();
        if (!next || next === item.text) {
          setDraft(item.text);
          setEditing(false);
          return;
        }
        setSaving(true);
        try {
          await updateItem(item.id, next);
          setEditing(false);
        } finally {
          setSaving(false);
        }
      }

      if (editing) {
        return h(
          "div",
          { className: "ds-row" },
          h("textarea", {
            ref,
            className: "ds-edit",
            value: draft,
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === "Escape") {
                setDraft(item.text);
                setEditing(false);
              }
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void save();
              }
            },
            onBlur: () => void save(),
          }),
          h("button", { type: "button", className: "ds-del", onMouseDown: (e) => e.preventDefault(), onClick: () => void save() }, saving ? "…" : "保存"),
        );
      }

      return h(
        "div",
        { className: "ds-row" },
        h("span", { className: "ds-text" }, item.text),
        h("button", { type: "button", className: "ds-mini", onClick: () => setEditing(true) }, "编辑"),
        h("button", { type: "button", className: "ds-del", onClick: () => void removeItem(item.id) }, "删除"),
      );
    }

    function StashDialog({ onClose }) {
      const store = useStore();
      const current = currentTitle();
      const groups = useMemo(() => groupAll(store.items), [store.items]);
      const [collapsed, setCollapsed] = useState(() => new Set());
      const [targets, setTargets] = useState({});
      const [msg, setMsg] = useState("");
      const [busyKey, setBusyKey] = useState("");
      const [theme, setTheme] = useState(() => {
        try {
          return localStorage.getItem(THEME_KEY) || "auto";
        } catch {
          return "auto";
        }
      });
      /** 面板宽度 = 输入框宽度的 3/4，限制在 [420, 860]。 */
      const [width, setWidth] = useState(0);

      useEffect(() => {
        loadSessions(false).catch(() => {});
        const el = composerEl();
        const base = el ? el.getBoundingClientRect().width : 0;
        const target = base ? Math.round(base * 0.75) : 560;
        setWidth(Math.max(420, Math.min(target, 860)));
      }, []);

      function toggleCollapse(key) {
        setCollapsed((prev) => {
          const next = new Set(prev);
          next.has(key) ? next.delete(key) : next.add(key);
          return next;
        });
      }

      function setTarget(key, id) {
        setTargets((prev) => ({ ...prev, [key]: id }));
      }

      function cycleTheme() {
        const order = ["auto", "light", "dark"];
        const next = order[(order.indexOf(theme) + 1) % order.length];
        setTheme(next);
        try {
          localStorage.setItem(THEME_KEY, next);
        } catch {
          /* ignore */
        }
      }

      /** 猜一个目标：先看用户选的，再按标题在会话列表里找。 */
      function guessTarget(group) {
        const picked = targets[group.key];
        if (picked) return picked;
        const hit = (store.sessions || []).find((row) => row.title && row.title.trim() === group.key.trim());
        return hit ? hit.id : "";
      }

      /** 合并到输入框：当前会话直接写；别的会话先切过去、写入、再点发送。 */
      async function mergeOne(group) {
        const isCurrent = group.key === current;
        setBusyKey(group.key);
        setMsg("");
        try {
          if (isCurrent) {
            const result = await sendGroup(group, "", true);
            setMsg(
              result.via === "composer"
                ? `「${readableTitle(group)}」已合并到输入框，按 Enter 发送`
                : `「${readableTitle(group)}」已投递`,
            );
          } else {
            const result = await openAndSend(group);
            const where = `已切到「${readableTitle(group)}」`;
            if (result.via === "button") setMsg(`${where}，并点了发送`);
            else if (result.via === "enter") setMsg(`${where}，已按 Enter 提交（如没发出去请手动回车）`);
            else setMsg(`${where}，内容已进输入框，但没找到发送按钮，请手动回车`);
          }
        } catch (error) {
          setMsg(`「${readableTitle(group)}」失败：${String(error?.message ?? error)}`);
        } finally {
          setBusyKey("");
          void refresh();
        }
      }

      /** 删除这一组的全部积压（逐条删，服务端是串行落盘）。 */
      async function removeGroup(group) {
        const count = group.items.length;
        setBusyKey(group.key);
        setMsg("");
        try {
          for (const item of group.items) await removeItem(item.id);
          setMsg(`已删除「${readableTitle(group)}」的 ${count} 条积压`);
        } catch (error) {
          setMsg(`删除失败：${String(error?.message ?? error)}`);
        } finally {
          setBusyKey("");
        }
      }

      async function sendOne(group) {
        const isCurrent = group.key === current;
        setBusyKey(group.key);
        setMsg("");
        try {
          const targetId = isCurrent ? "" : guessTarget(group);
          const result = await sendGroup(group, targetId, isCurrent);
          setMsg(
            result.via === "composer"
              ? `「${group.title}」已合并到输入框，按 Enter 发送`
              : `「${group.title}」已投递`,
          );
        } catch (error) {
          setMsg(`「${group.title}」失败：${String(error?.message ?? error)}`);
        } finally {
          setBusyKey("");
        }
      }

      // 跟随系统时按 prefers-color-scheme 决定实色背景，不再用可能带透明度的主题变量
      const autoDark =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;
      const effective = theme === "auto" ? (autoDark ? "dark" : "light") : theme;
      const panelClass = "ds-panel " + (effective === "dark" ? "ds-dark" : "ds-light");

      return h(
        "div",
        { className: "ds-mask", onClick: onClose },
        h(
          "div",
          { className: panelClass, style: width ? { width: width + "px" } : undefined, onClick: (event) => event.stopPropagation() },
          h(
            "div",
            { className: "ds-head" },
            h("h3", null, `积压总览 · ${groups.length} 个会话 · ${store.items.length} 条`),
            h("button", { type: "button", className: "ds-mini", onClick: cycleTheme, title: "切换主题：跟随 / 浅色 / 深色" }, theme === "auto" ? "主题·跟随" : theme === "light" ? "主题·浅色" : "主题·深色"),
            h("button", { type: "button", className: "ds-mini", onClick: onClose }, "关闭"),
          ),
          h("p", { className: "ds-hint" }, "按会话分组。「合并到输入框」：当前会话直接写进输入框；别的会话会先切过去、写进输入框并发送。「发送到该会话」用下拉框选目标后台投递。「删除该会话消息」清掉这一组。"),
          groups.length === 0
            ? h("div", { className: "ds-empty" }, "还没有积压。在输入框写好内容后，点发送按钮左边的绿色按钮。")
            : groups.map((group) => {
                const isCurrent = group.key === current;
                const open = !collapsed.has(group.key);
                const targetId = guessTarget(group);
                return h(
                  "div",
                  { className: "ds-group", key: group.key },
                  h(
                    "div",
                    { className: "ds-gh" },
                    h("button", { type: "button", className: "ds-caret", onClick: () => toggleCollapse(group.key) }, open ? "▾" : "▸"),
                    h("b", { title: group.title }, readableTitle(group)),
                    h("span", { className: "ds-count" }, `${group.items.length} 条`),
                    isCurrent
                      ? h("span", { className: "ds-count" }, "当前")
                      : h(
                          "select",
                          {
                            className: "ds-select",
                            value: targetId,
                            onChange: (event) => setTarget(group.key, event.target.value),
                          },
                          h("option", { value: "" }, store.sessions.length ? "选择目标会话…" : "会话列表不可用"),
                          (store.sessions || []).map((row) =>
                            h("option", { key: row.id, value: row.id }, (row.title || row.id.slice(0, 8)) + (row.live ? " ·运行中" : "")),
                          ),
                        ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: isCurrent ? "ds-mini ds-primary" : "ds-mini",
                        disabled: Boolean(busyKey),
                        title: isCurrent ? "把这一组合并进当前输入框" : "切到这个会话，把内容写进输入框并发送",
                        onClick: () => void mergeOne(group),
                      },
                      busyKey === group.key ? "处理中…" : "合并到输入框",
                    ),
                    !isCurrent
                      ? h(
                          "button",
                          {
                            type: "button",
                            className: "ds-mini ds-primary",
                            disabled: Boolean(busyKey) || !targetId,
                            onClick: () => void sendOne(group),
                          },
                          "发送到该会话",
                        )
                      : null,
                    h(
                      "button",
                      {
                        type: "button",
                        className: "ds-mini",
                        disabled: Boolean(busyKey),
                        title: "删除这个会话分组下的全部积压",
                        onClick: () => void removeGroup(group),
                      },
                      "删除该会话消息",
                    ),
                  ),
                  open
                    ? h("div", { className: "ds-body" }, h("div", { className: "ds-list" }, group.items.map((item) => h(EditableRow, { key: item.id, item }))))
                    : null,
                );
              }),
          msg ? h("p", { className: "ds-hint" }, msg) : null,
          h(
            "div",
            { className: "ds-foot" },
            h(
              "button",
              {
                type: "button",
                className: "ds-mini",
                onClick: async () => {
                  for (const group of groups) {
                    const ids = group.items.map((item) => item.id);
                    for (const id of ids) await removeItem(id);
                  }
                  setMsg("已清空全部积压");
                },
              },
              "清空全部",
            ),
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ apply */

    function safeSlot(label, register) {
      try {
        register();
      } catch (error) {
        console.warn(`[dsh-stash] slot ${label} 注册失败：`, error);
      }
    }

    function apply(ctx) {
      injectStyles();
      startPolling();

      safeSlot("stash-button", () =>
        ctx.slots.inject("conversation.input.right", () =>
          ctx.slots.register({ name: "conversation.input.right", id: "dsh-stash-button", order: 40 }, StashButton),
        ),
      );

      safeSlot("stash-dock", () =>
        ctx.slots.inject("conversation.input.dock", () =>
          ctx.slots.register({ name: "conversation.input.dock", id: "dsh-stash-dock", order: 12 }, StashDock),
        ),
      );

      // 自检：把客户端能看到的身份线索写进宿主日志
      void request("/debug", {
        method: "POST",
        body: JSON.stringify({
          url: location.href,
          title: currentTitle(),
          hasComposer: Boolean(composerEl()),
          itemCount: 0,
        }),
      }).catch(() => {});
    }

    exports.name = "dsh-stash";
    exports.inject = ["slots"];
    exports.apply = apply;
    return module.exports;
  },
});
