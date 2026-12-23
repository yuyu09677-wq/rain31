// fish-ncm：部署到你自己的 Cloudflare。首页是设置页；/mcp/<密钥> 是 MCP；每分钟 cron 自动陪聊
import { session, mk, J, CORS } from "./core.js";
import { mcp } from "./mcp.js";
import PAGE from "./page.html";

const QR = "https://api-enhanced-orcin-eta.vercel.app";
export const VER = "2026-12-23f"; // 发版时和仓库根目录 version.json 一起改
const RAW = "https://raw.githubusercontent.com/ikey-in/fish-ncm/main/";
const CF = "https://api.cloudflare.com/client/v4";
const cfj = async (tok, path, init) => { const r = await fetch(CF + path, { ...(init || {}), headers: { authorization: "Bearer " + tok, ...((init || {}).headers || {}) } }); return r.json().catch(() => ({ success: false, errors: [{ message: "HTTP " + r.status }] })); };
const cfErr = (x) => ((x && x.errors) || []).map((e) => e.message).join("；") || "Cloudflare 没回应";
async function latest() { try { return await (await fetch(RAW + "version.json?t=" + Date.now(), { cf: { cacheTtl: 0 } })).json(); } catch (e) { return {}; } }
const qget = async (p) => (await fetch(QR + p + (p.includes("?") ? "&" : "?") + "timestamp=" + Date.now())).json();
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("fish-ncm|" + s)))].map((v) => v.toString(16).padStart(2, "0")).join("");
const rid = (n) => { const ab = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", b = crypto.getRandomValues(new Uint8Array(n)); return [...b].map((v) => ab[v % ab.length]).join(""); };
const getCfg = async (env) => JSON.parse((await env.KV.get("cfg")) || "{}");
const putCfg = (env, c) => env.KV.put("cfg", JSON.stringify(c));

async function api(r, env, p) {
  const b = await r.json().catch(() => ({}));
  const pwH = await env.KV.get("pw");
  if (p === "/api/info") return J({ hasPw: !!pwH });
  if (p === "/api/pw") {
    if (pwH) return J({ ok: false, msg: "已经设置过密码了" }, 403);
    if (String(b.pw || "").length < 4) return J({ ok: false, msg: "密码至少 4 位" }, 400);
    try { await env.KV.put("pw", await hash(b.pw)); } catch (e) { return J({ ok: false, msg: "Cloudflare KV 写不进去（多半是今天免费写入额度用完了，北京时间早上 8 点重置）：" + String(e && e.message || e).slice(0, 80) }, 500); } return J({ ok: true });
  }
  if (!pwH || (await hash(r.headers.get("x-pw") || "")) !== pwH) return J({ ok: false, msg: "密码不对" }, 401);
  const c = await getCfg(env), origin = new URL(r.url).origin;
  const view = () => ({ ok: true, nick: c.nick || "", uid: c.uid || "", login: !!c.cookie, ai: { base: (c.ai || {}).base || "", model: (c.ai || {}).model || "", hasKey: !!(c.ai || {}).key }, persona: c.persona || "", me: c.me || "", on: !!c.on, mcp: c.mk && c.cookie ? origin + "/mcp/" + c.mk : "" });
  if (p === "/api/state") return J(view());
  if (p === "/api/qr") {
    const k = (await qget("/login/qr/key")).data.unikey, q = (await qget("/login/qr/create?key=" + k + "&qrimg=true")).data;
    return J({ ok: true, key: k, img: q.qrimg });
  }
  if (p === "/api/qrcheck") {
    const x = await qget("/login/qr/check?key=" + encodeURIComponent(String(b.key || "")) + "&noCookie=true");
    if (x.code !== 803) return J({ ok: true, code: x.code, nick: x.nickname || "" });
    const ck = String(x.cookie || "").split(";").map((s) => s.trim()).filter((s) => /^(MUSIC_U|__csrf)=/.test(s)).filter((s, i, a) => a.findIndex((y) => y.split("=")[0] === s.split("=")[0]) === i).join("; ");
    const did = [...crypto.getRandomValues(new Uint8Array(26))].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    let pf = {}; try { pf = (await mk({ cookie: ck, did }).request("login")).profile || {}; } catch (e) {}
    if (!pf.userId) return J({ ok: false, msg: "登录没成功，再扫一次" });
    Object.assign(c, { cookie: ck, did, uid: String(pf.userId), nick: pf.nickname || "" }); c.mk || (c.mk = rid(24));
    await putCfg(env, c); return J({ ...view(), code: 803 });
  }
  if (p === "/api/upinfo") { const up = JSON.parse((await env.KV.get("up")) || "{}"), L = await latest(); return J({ ok: true, ver: VER, latest: L.ver || "", note: L.note || "", hasTok: !!up.tok, name: up.name || "" }); }
  if (p === "/api/uptok") {
    const tok = String(b.tok || "").trim(); if (!tok) return J({ ok: false, msg: "先粘贴令牌" });
    const v = await cfj(tok, "/user/tokens/verify"); if (!v.success) return J({ ok: false, msg: "令牌不对：" + cfErr(v) });
    const accs = ((await cfj(tok, "/accounts")).result || []); if (!accs.length) return J({ ok: false, msg: "这个令牌看不到账户，建令牌时用「编辑 Cloudflare Workers」模板" });
    const host = new URL(r.url).hostname, guess = [String(b.name || "").trim(), host.endsWith(".workers.dev") ? host.split(".")[0] : "", "fish-ncm"].filter(Boolean);
    for (const a of accs) for (const n of guess) { const x = await cfj(tok, "/accounts/" + a.id + "/workers/scripts/" + n + "/settings"); if (x.success) { await env.KV.put("up", JSON.stringify({ tok, acc: a.id, name: n })); return J({ ok: true, name: n }); } }
    return J({ ok: false, msg: "找不到这个 Worker。如果你部署时改过名字，在下面填 Worker 名字再试", needName: 1 });
  }
  if (p === "/api/update") {
    const up = JSON.parse((await env.KV.get("up")) || "{}"); if (!up.tok) return J({ ok: false, msg: "先保存令牌" });
    const L = await latest(); if (!L.ver) return J({ ok: false, msg: "连不上 GitHub，过会儿再试" });
    const code = await (await fetch(RAW + "dist/worker.js?t=" + Date.now(), { cf: { cacheTtl: 0 } })).text().catch(() => "");
    if (code.length < 1e5 || !code.includes(L.ver)) return J({ ok: false, msg: "新版本没下载完整，过会儿再试" });
    const base = "/accounts/" + up.acc + "/workers/scripts/" + up.name, st = await cfj(up.tok, base + "/settings");
    if (!st.success) return J({ ok: false, msg: "读不到 Worker 设置：" + cfErr(st) });
    const kv = (st.result.bindings || []).filter((x) => x.type === "kv_namespace").map((x) => ({ type: "kv_namespace", name: x.name, namespace_id: x.namespace_id }));
    const fd = new FormData();
    fd.append("metadata", new Blob([JSON.stringify({ main_module: "worker.js", compatibility_date: st.result.compatibility_date || "2025-11-01", bindings: kv, keep_bindings: ["secret_text", "plain_text"] })], { type: "application/json" }));
    fd.append("worker.js", new Blob([code], { type: "application/javascript+module" }), "worker.js");
    const x = await cfj(up.tok, base, { method: "PUT", body: fd });
    return x.success ? J({ ok: true, ver: L.ver }) : J({ ok: false, msg: "更新失败：" + cfErr(x) });
  }
  if (p === "/api/save") {
    const ai = c.ai || {};
    c.ai = { base: String(b.base || "").trim() || ai.base || "", model: String(b.model || "").trim() || ai.model || "", key: String(b.key || "").trim() || ai.key || "" };
    c.persona = String(b.persona || "").slice(0, 8000); c.me = /^\d+$/.test(String(b.me || "")) ? String(b.me) : ""; c.on = !!b.on; c.mk || (c.mk = rid(24));
    await putCfg(env, c); return J(view());
  }
  if (p === "/api/models") {
    const ai = c.ai || {}, base = (String(b.base || "").trim() || ai.base || "").replace(/\/+$/, ""), key = String(b.key || "").trim() || ai.key || "";
    if (!/^https?:\/\//.test(base)) return J({ ok: false, msg: "先填 API 地址" });
    try {
      const x = await fetch(base + "/models", { headers: key ? { Authorization: "Bearer " + key } : {} });
      const t = await x.text(); let d = null; try { d = JSON.parse(t); } catch (e) {}
      if (!x.ok) return J({ ok: false, msg: "拉取失败（" + x.status + "）" + ((d && d.error && (d.error.message || d.error)) || "").toString().slice(0, 80) });
      const arr = Array.isArray(d) ? d : (d && (d.data || d.models)) || [];
      const ids = [...new Set(arr.map((m) => typeof m === "string" ? m : m && (m.id || m.name)).filter(Boolean).map(String))].sort();
      return ids.length ? J({ ok: true, models: ids }) : J({ ok: false, msg: "没拉到模型，检查地址是不是到 /v1" });
    } catch (e) { return J({ ok: false, msg: "连不上这个地址" }); }
  }
  if (p === "/api/mem" || p === "/api/memadd" || p === "/api/memdel") {
    let M = []; try { M = JSON.parse((await env.KV.get("mem")) || "[]"); } catch (e) {}
    if (p === "/api/memadd") { const t = String(b.text || "").trim().slice(0, 200); t && M.push({ t: Date.now(), by: "你", text: t }); }
    if (p === "/api/memdel") M = M.filter((x) => x.t !== Number(b.t));
    M = M.slice(-60); p !== "/api/mem" && await env.KV.put("mem", JSON.stringify(M)); return J({ ok: true, mem: M });
  }
  if (p === "/api/newlink") { c.mk = rid(24); await putCfg(env, c); return J(view()); }
  if (p === "/api/logout") { delete c.cookie; delete c.did; c.on = false; await putCfg(env, c); return J(view()); }
  return J({ ok: false }, 404);
}

export default {
  async fetch(r, env) {
    const p = new URL(r.url).pathname;
    if (r.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (p.startsWith("/api/") && r.method === "POST") return api(r, env, p);
    if (p.startsWith("/mcp/")) {
      const c = await getCfg(env);
      if (!c.mk || p.slice(5).replace(/\/$/, "") !== c.mk || !c.cookie) return J({ error: "MCP 链接不对，或者小号还没登录" }, 401);
      const res = await mcp(r, env, c, mk), h = new Headers(res.headers);
      Object.entries(CORS).forEach(([k, v]) => h.set(k, v));
      return new Response(res.body, { status: res.status, headers: h });
    }
    return new Response(PAGE, { headers: { "content-type": "text/html;charset=utf-8", "cache-control": "no-cache" } });
  },
  async scheduled(ev, env, ctx) {
    ctx.waitUntil((async () => {
      const c = await getCfg(env);
      if (!c.on || !c.cookie || !(c.ai || {}).key) return;
      const me0 = c.me, nk0 = c.nick;
      try { await session(c, env, Date.now() + 52e3); } catch (e) { const m = String((e && (e.stack || e.message)) || e).slice(0, 800); if ((await env.KV.get("lastErr")) !== m) await env.KV.put("lastErr", m); }
      if ((c.me && c.me !== me0) || c.nick !== nk0) { const c2 = await getCfg(env); c2.me = c.me || c2.me; c2.nick = c.nick; await putCfg(env, c2); }
    })());
  },
};
