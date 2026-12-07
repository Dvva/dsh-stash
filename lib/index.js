/**
 * dsh-stash —— 宿主半边。
 *
 * 只做三件事：
 *   1. 把「暂存条目」落盘到 $DSH_HOME/stash/items.json（原子替换，写坏自动备份）；
 *   2. 通过 /dsh-stash/api 路由对外提供增删查改；
 *   3. 提供合并文本的投递兜底（内核 schedule 服务，1.2 秒后作为用户消息进入会话）。
 *
 * 为什么落盘：用户明确要求「攒的文本不能丢」，前端 localStorage 会随清理 / 换
 * 浏览器配置蒸发，所以真相存在宿主侧 JSON 文件里。
 *
 * @module dsh-stash
 */

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 加载器行名，必须与 package.json 的 name、cordis.patch.yml 的 name 一致。 */
export const name = 'dsh-stash';

/** 需要的宿主服务：只依赖 webServer，其它能力一律惰性获取。 */
export const inject = ['webServer'];

/** 路由前缀，与客户端 lib/client.js 里的 API 常量一致。 */
const API_PREFIX = '/dsh-stash/api';

const MAX_BODY_BYTES = 1024 * 1024;

/** 单条文本上限（字符），防止误把整篇文档塞进来。 */
const MAX_ITEM_CHARS = 20000;

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh');
}

function dataDir() {
  return join(dshHome(), 'stash');
}

function dataFile() {
  return join(dataDir(), 'items.json');
}

function emptyDoc() {
  return { version: 1, rev: 0, items: [], updatedAt: Date.now() };
}

/** 读一份文档；坏文件改名留档后返回空文档，绝不让插件因坏数据拒绝启动。 */
async function readDoc() {
  const file = dataFile();
  if (!existsSync(file)) return emptyDoc();
  try {
    const raw = await readFile(file, 'utf8');
    const parsed = JSON.parse(raw);
    return normalize(parsed);
  } catch {
    try {
      await rename(file, `${file}.corrupt-${Date.now()}`);
    } catch {
      /* 改名失败也不影响后续重建 */
    }
    return emptyDoc();
  }
}

function normalize(raw) {
  const base = emptyDoc();
  if (!raw || typeof raw !== 'object') return base;
  const items = Array.isArray(raw.items) ? raw.items : [];
  return {
    version: 1,
    rev: Number.isFinite(raw.rev) ? Number(raw.rev) : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? Number(raw.updatedAt) : Date.now(),
    items: items
      .filter((item) => item && typeof item.text === 'string')
      .map((item) => ({
        id: typeof item.id === 'string' && item.id ? item.id : randomUUID(),
        text: String(item.text).slice(0, MAX_ITEM_CHARS),
        createdAt: Number.isFinite(item.createdAt) ? Number(item.createdAt) : Date.now(),
        sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
        sessionTitle: typeof item.sessionTitle === 'string' ? item.sessionTitle : '',
        sessionKey: typeof item.sessionKey === 'string' ? item.sessionKey : '',
      })),
  };
}

/** 串行写：同一时刻只允许一次读-改-写，避免并发请求互相覆盖。 */
function createStore() {
  const file = dataFile();
  let queue = Promise.resolve();

  async function commit(mutator) {
    queue = queue.then(async () => {
      await mkdir(dataDir(), { recursive: true });
      const doc = await readDoc();
      const next = mutator(doc) || doc;
      next.rev = (Number.isFinite(doc.rev) ? doc.rev : 0) + 1;
      next.updatedAt = Date.now();
      const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await rename(tmp, file);
      return next;
    });
    return queue;
  }

  return { commit, read: readDoc };
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch (error) {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** 把多条暂存合并成一条消息。明确编号，方便模型逐条回应。 */
export function mergeItems(items) {
  const rows = items.map((item, index) => `${index + 1}. ${item.text.trim()}`).join('\n\n');
  return rows;
}

export function apply(ctx, config) {
  const cfg = config && typeof config === 'object' ? config : {};
  const store = createStore();

  try {
    process.stderr.write(`[dsh-stash] data file: ${dataFile()}\n`);
  } catch {
    /* stderr 不可用就算了 */
  }

  /** 内核 schedule 服务：只用于「立即投递到会话」的兜底。 */
  function scheduleService() {
    try {
      const schedule = ctx.get('schedule') || ctx.schedule;
      return schedule && typeof schedule.create === 'function' ? schedule : null;
    } catch {
      return null;
    }
  }

  ctx.inject(['webServer'], (webCtx) => {
    const handler = async (req, res) => {
      let pathname = '/';
      try {
        pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      } catch {
        /* 保持 '/' */
      }
      const path = pathname.startsWith(API_PREFIX) ? pathname.slice(API_PREFIX.length) || '/' : pathname;
      const method = (req.method || 'GET').toUpperCase();

      try {
        // 会话列表：客户端拿不到「当前会话 id」，但可以用标题匹配 + 手动指定目标。
        if (method === 'GET' && path === '/sessions') {
          const sq = ctx.get('sessionQuery') || ctx.sessionQuery;
          if (!sq || typeof sq.listSessions !== 'function') {
            sendJson(res, 503, { ok: false, error: '会话服务不可用（sessionQuery 未加载）' });
            return;
          }
          const records = await sq.listSessions();
          const rows = (records || [])
            .map((rec) => ({
              id: rec?.header?.id,
              createdAt: rec?.header?.createdAt,
              cwd: rec?.header?.cwd || '',
              live: Boolean(rec?.live),
            }))
            .filter((row) => typeof row.id === 'string' && row.id)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
            .slice(0, 120);

          const titles = new Map();
          try {
            const observed = await sq.readTitleSnapshots(rows.map((row) => row.id));
            for (const one of observed || []) {
              if (one && one.status === 'fulfilled' && one.value && one.value.title) {
                titles.set(one.sessionId, one.value.title.title);
              }
            }
          } catch {
            /* 标题拿不到就只返回 id */
          }
          sendJson(res, 200, {
            ok: true,
            sessions: rows.map((row) => ({ ...row, title: titles.get(row.id) || '' })),
          });
          return;
        }

        if (method === 'GET' && path === '/state') {
          const doc = await store.read();
          sendJson(res, 200, { ok: true, rev: doc.rev, items: doc.items, dataFile: dataFile() });
          return;
        }

        if (method === 'POST' && path === '/add') {
          const body = await readJsonBody(req);
          const text = String(body.text ?? '');
          if (!text.trim()) {
            sendJson(res, 400, { ok: false, error: '内容为空' });
            return;
          }
          const item = {
            id: randomUUID(),
            text: text.slice(0, MAX_ITEM_CHARS),
            createdAt: Date.now(),
            sessionId: String(body.sessionId ?? ''),
            sessionTitle: String(body.sessionTitle ?? ''),
            sessionKey: String(body.sessionKey ?? body.sessionTitle ?? ''),
          };
          const doc = await store.commit((current) => {
            current.items.push(item);
            return current;
          });
          sendJson(res, 200, { ok: true, item, rev: doc.rev, count: doc.items.length });
          return;
        }

        if (method === 'POST' && path === '/update') {
          const body = await readJsonBody(req);
          const id = String(body.id ?? '');
          const text = String(body.text ?? '');
          const doc = await store.commit((current) => {
            const hit = current.items.find((item) => item.id === id);
            if (hit) hit.text = text.slice(0, MAX_ITEM_CHARS);
            return current;
          });
          sendJson(res, 200, { ok: true, rev: doc.rev });
          return;
        }

        if (method === 'POST' && path === '/remove') {
          const body = await readJsonBody(req);
          const id = String(body.id ?? '');
          const doc = await store.commit((current) => {
            current.items = current.items.filter((item) => item.id !== id);
            return current;
          });
          sendJson(res, 200, { ok: true, rev: doc.rev, count: doc.items.length });
          return;
        }

        if (method === 'POST' && path === '/clear') {
          const doc = await store.commit((current) => {
            current.items = [];
            return current;
          });
          sendJson(res, 200, { ok: true, rev: doc.rev, count: 0 });
          return;
        }

        // 兜底投递：客户端拿不到输入框写入口时，用内核调度器把合并文本送到会话。
        if (method === 'POST' && path === '/deliver') {
          const body = await readJsonBody(req);
          const sessionId = String(body.sessionId ?? '');
          const text = String(body.text ?? '');
          if (!sessionId) {
            sendJson(res, 400, { ok: false, error: '缺少 sessionId' });
            return;
          }
          if (!text.trim()) {
            sendJson(res, 400, { ok: false, error: '内容为空' });
            return;
          }
          const scheduler = scheduleService();
          if (!scheduler) {
            sendJson(res, 503, { ok: false, error: '当前 profile 没有 schedule 服务' });
            return;
          }
          const at = new Date(Date.now() + 1200);
          const record = await scheduler.create({
            title: String(body.title ?? '暂存发送').slice(0, 120) || '暂存发送',
            prompt: text,
            timing: { kind: 'at', at: at.toISOString() },
            target: { kind: 'session', sessionId },
          });
          sendJson(res, 200, { ok: true, scheduleId: record?.id ?? null, deliveredAt: at.getTime() });
          return;
        }

        // 启动自检：客户端把看到的会话线索报上来，便于定位「拿不到 sessionId」。
        if (method === 'POST' && path === '/debug') {
          const body = await readJsonBody(req);
          try {
            process.stderr.write(`[dsh-stash] client-check ${JSON.stringify(body)}\n`);
          } catch {
            /* stderr 不可用 */
          }
          sendJson(res, 200, { ok: true });
          return;
        }

        sendJson(res, 404, { ok: false, error: `未知接口 ${method} ${path}` });
      } catch (error) {
        try {
          sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        } catch {
          /* 响应已发出 */
        }
      }
    };

    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler }),
      'dsh-stash.routes',
    );
  });

  // 提前把目录建好，便于用户直接去看文件。
  ctx.effect(() => {
    void mkdir(dataDir(), { recursive: true }).catch(() => {});
    return () => {};
  }, 'dsh-stash.ensure-dir');
}

export default { name, inject, apply };
