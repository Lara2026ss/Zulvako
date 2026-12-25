/** Domain 16: LinkedIn — Prospección, búsqueda de empleos/reclutadores, lectura de perfiles/posts y mensajería con Human Gate y límite diario sobre OrbitProfile. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { redactData } from "../security/index.mjs";
import { cdpCall, findChrome, isolatedProfileDir, listCdpTabs } from "./orbit.mjs";

const DEFAULT_DAILY_LIMIT = 15;
const HARD_DAILY_CAP = 20;

const DATE_POSTED_FILTERS = {
  "past-24h": "r86400",
  "past-week": "r604800",
  "past-month": "r2592000",
};

const EXPERIENCE_LEVEL_FILTERS = {
  internship: "1",
  entry: "2",
  associate: "3",
  mid_senior: "4",
  director: "5",
  executive: "6",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function getQuotaFilePath(customPath = null) {
  if (customPath) return customPath;
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZulvakoHost", "linkedin_quota.json");
}

export function loadDailyQuota(quotaPath = null) {
  const file = getQuotaFilePath(quotaPath);
  const today = todayIsoDate();
  const empty = {
    date: today,
    messages_sent: 0,
    connections_sent: 0,
    daily_limit_messages: DEFAULT_DAILY_LIMIT,
    daily_limit_connections: DEFAULT_DAILY_LIMIT,
    recent_actions: [],
  };
  if (!fs.existsSync(file)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed.date !== today) {
      return {
        ...empty,
        daily_limit_messages: Math.min(HARD_DAILY_CAP, Number(parsed.daily_limit_messages) || DEFAULT_DAILY_LIMIT),
        daily_limit_connections: Math.min(HARD_DAILY_CAP, Number(parsed.daily_limit_connections) || DEFAULT_DAILY_LIMIT),
      };
    }
    return {
      ...empty,
      ...parsed,
      daily_limit_messages: Math.min(HARD_DAILY_CAP, Number(parsed.daily_limit_messages) || DEFAULT_DAILY_LIMIT),
      daily_limit_connections: Math.min(HARD_DAILY_CAP, Number(parsed.daily_limit_connections) || DEFAULT_DAILY_LIMIT),
    };
  } catch {
    return empty;
  }
}

export function recordDailyAction(kind, targetUrl, quotaPath = null) {
  const file = getQuotaFilePath(quotaPath);
  const state = loadDailyQuota(file);
  if (kind === "message") {
    if (state.messages_sent >= state.daily_limit_messages) {
      throw new ZulvakoError(
        ErrorCode.RATE_LIMITED,
        `[LINKEDIN_GUARD] Límite diario de mensajes alcanzado (${state.messages_sent}/${state.daily_limit_messages}). Espera a mañana para proteger tu cuenta.`
      );
    }
    state.messages_sent += 1;
  } else if (kind === "connection") {
    if (state.connections_sent >= state.daily_limit_connections) {
      throw new ZulvakoError(
        ErrorCode.RATE_LIMITED,
        `[LINKEDIN_GUARD] Límite diario de invitaciones alcanzado (${state.connections_sent}/${state.daily_limit_connections}). Espera a mañana para proteger tu cuenta.`
      );
    }
    state.connections_sent += 1;
  }
  state.recent_actions = [
    { kind, target: targetUrl, timestamp: new Date().toISOString() },
    ...(Array.isArray(state.recent_actions) ? state.recent_actions : []).slice(0, 29),
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2), "utf8");
  return state;
}

export function assertQuotaAvailable(kind, quotaPath = null) {
  const state = loadDailyQuota(quotaPath);
  if (kind === "message" && state.messages_sent >= state.daily_limit_messages) {
    throw new ZulvakoError(
      ErrorCode.RATE_LIMITED,
      `[LINKEDIN_GUARD] Límite diario de mensajes alcanzado (${state.messages_sent}/${state.daily_limit_messages}).`
    );
  }
  if (kind === "connection" && state.connections_sent >= state.daily_limit_connections) {
    throw new ZulvakoError(
      ErrorCode.RATE_LIMITED,
      `[LINKEDIN_GUARD] Límite diario de invitaciones alcanzado (${state.connections_sent}/${state.daily_limit_connections}).`
    );
  }
  return state;
}

export function validateLinkedInUrl(rawUrl, allowedPrefixes = ["https://www.linkedin.com/"]) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `URL de LinkedIn inválida: '${rawUrl}'.`);
  }
  if (parsed.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(parsed.hostname)) {
    throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, `[LINKEDIN_GUARD] Solo se permiten URLs HTTPS de linkedin.com.`);
  }
  const normalized = parsed.toString();
  if (allowedPrefixes.length > 0 && !allowedPrefixes.some((p) => normalized.startsWith(p))) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `La URL no coincide con el tipo de ruta esperada en LinkedIn.`);
  }
  return normalized;
}

async function ensureAuthenticatedLinkedIn(port) {
  const tabs = await listCdpTabs(port);
  if (tabs.length === 0) {
    throw new ZulvakoError(
      ErrorCode.NOT_FOUND,
      `No hay navegador Orbit activo en 127.0.0.1:${port}. Ejecuta LinkedIn.open_session primero e inicia sesión manualmente.`
    );
  }
  const probe = await cdpCall(port, "Runtime.evaluate", {
    expression: `(() => {
      const href = location.href || '';
      const hasLoginForm = Boolean(document.querySelector('input[name="session_key"], input#username, form[action*="login"]'));
      const isAuthWall = /\\/login|\\/checkpoint|\\/authwall|\\/uas\\/login/i.test(href) || hasLoginForm;
      const isFeedOrApp = Boolean(document.querySelector('header.global-nav, #global-nav, .scaffold-layout'));
      return { href, isAuthWall, isFeedOrApp, title: document.title || '' };
    })()`,
    returnByValue: true,
  });
  const info = probe.result?.value || {};
  if (info.isAuthWall) {
    throw new ZulvakoError(
      ErrorCode.PERMISSION_DENIED,
      "Tu sesión de LinkedIn no está iniciada o requiere verificación/CAPTCHA en el navegador Orbit. Inicia sesión manualmente en la ventana de Chrome y vuelve a intentar."
    );
  }
  return info;
}

async function navigateAndWait(port, url, waitMs = 2800) {
  await cdpCall(port, "Page.navigate", { url });
  await sleep(waitMs);
  await ensureAuthenticatedLinkedIn(port);
  await cdpCall(port, "Runtime.evaluate", {
    expression: `window.scrollBy({ top: 550, behavior: 'smooth' });`,
  });
  await sleep(900);
}

export function createLinkedInDomain() {
  const dom = new DomainDefinition(
    "LinkedIn",
    "Prospección, búsqueda de empleos/reclutadores, lectura de perfiles/posts y mensajería en LinkedIn usando tu sesión en OrbitProfile con Human Gate y límite diario."
  );

  dom.register({
    name: "session_status",
    description: "Verifica si OrbitProfile está activo, si tu cuenta de LinkedIn tiene sesión iniciada y muestra la cuota diaria disponible.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ port: z.number().int().min(1024).max(65535).default(9222) }).strict(),
    handler: async (args) => {
      const tabs = await listCdpTabs(args.port);
      const quota = loadDailyQuota();
      if (tabs.length === 0) {
        return {
          orbit_running: false,
          logged_in: false,
          linkedin_tab_open: false,
          quota,
          next_step: "Ejecuta LinkedIn.open_session para abrir Chrome aislado e iniciar sesión manualmente en LinkedIn.",
        };
      }
      const linkedInTab = tabs.find((t) => /linkedin\.com/i.test(t.url || ""));
      let loggedIn = false;
      let currentUrl = tabs[0]?.url || "";
      if (linkedInTab) {
        try {
          const info = await ensureAuthenticatedLinkedIn(args.port);
          loggedIn = Boolean(info.isFeedOrApp) && !info.isAuthWall;
          currentUrl = info.href || currentUrl;
        } catch {
          loggedIn = false;
        }
      }
      return {
        orbit_running: true,
        linkedin_tab_open: Boolean(linkedInTab),
        logged_in: loggedIn,
        current_url: currentUrl,
        quota,
      };
    },
  });

  dom.register({
    name: "open_session",
    description: "Abre el navegador aislado OrbitProfile en LinkedIn para que inicies sesión manualmente de forma segura (sin guardar contraseñas).",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const tabs = await listCdpTabs(args.port);
      if (tabs.length > 0) {
        await cdpCall(args.port, "Page.navigate", { url: "https://www.linkedin.com/feed/" });
        return { launched: false, already_running: true, port: args.port, url: "https://www.linkedin.com/feed/" };
      }
      const chrome = findChrome();
      if (!chrome) throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró Google Chrome ni Microsoft Edge.");
      const profDir = isolatedProfileDir();
      const child = spawn(
        chrome,
        [
          `--remote-debugging-port=${args.port}`,
          "--remote-debugging-address=127.0.0.1",
          `--user-data-dir=${profDir}`,
          "--no-first-run",
          "--no-default-browser-check",
          "https://www.linkedin.com/feed/",
        ],
        { detached: true, stdio: "ignore" }
      );
      child.on("error", () => {});
      child.unref();
      return {
        launched: true,
        pid: child.pid,
        port: args.port,
        isolated_profile: profDir,
        instructions: "Si LinkedIn te pide iniciar sesión, hazlo manualmente en la ventana que se abrió. Tu sesión quedará guardada en OrbitProfile.",
      };
    },
  });

  dom.register({
    name: "quota_status",
    description: "Consulta el consumo diario de mensajes e invitaciones enviadas para evitar restricciones de LinkedIn.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => loadDailyQuota(),
  });

  dom.register({
    name: "search_people",
    description: "Busca personas (prospectos, dueños de negocio, reclutadores) en LinkedIn y extrae resultados estructurados.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      keywords: z.string().min(1).max(200),
      page: z.number().int().min(1).max(20).default(1),
      limit: z.number().int().min(1).max(25).default(10),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const url = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(args.keywords)}&page=${args.page}`;
      await navigateAndWait(args.port, url);
      const expr = `(() => {
        const cards = Array.from(document.querySelectorAll('.reusable-search__result-container, [data-view-name="search-entity-result-universal-template"]'));
        return cards.slice(0, ${args.limit}).map((el) => {
          const link = el.querySelector('a[href*="/in/"]');
          const nameEl = el.querySelector('span[aria-hidden="true"], .entity-result__title-text a span');
          const headlineEl = el.querySelector('.entity-result__primary-subtitle, .t-14.t-black.t-normal');
          const locEl = el.querySelector('.entity-result__secondary-subtitle, .t-14.t-normal:not(.t-black)');
          const summaryEl = el.querySelector('.entity-result__summary');
          return {
            name: (nameEl?.innerText || link?.innerText || '').trim().split('\\n')[0],
            headline: (headlineEl?.innerText || '').trim(),
            location: (locEl?.innerText || '').trim(),
            summary: (summaryEl?.innerText || '').trim(),
            profile_url: link ? link.href.split('?')[0] : '',
          };
        }).filter((x) => x.name || x.profile_url);
      })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      const results = redactData(res.result?.value || []);
      return { query: args.keywords, page: args.page, count: results.length, results };
    },
  });

  dom.register({
    name: "search_posts",
    description: "Busca publicaciones recientes en LinkedIn (estilo Kairon) para encontrar personas pidiendo ayuda, contratando o hablando de un tema.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      keywords: z.string().min(1).max(200),
      date_posted: z.enum(["past-24h", "past-week", "past-month"]).optional(),
      sort_by: z.enum(["date_posted", "relevance"]).default("date_posted"),
      limit: z.number().int().min(1).max(20).default(10),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const params = new URLSearchParams({
        keywords: args.keywords,
        sortBy: args.sort_by === "date_posted" ? '"date_posted"' : '"relevance"',
      });
      if (args.date_posted && DATE_POSTED_FILTERS[args.date_posted]) {
        params.set("datePosted", `"${DATE_POSTED_FILTERS[args.date_posted]}"`);
      }
      const url = `https://www.linkedin.com/search/results/content/?${params.toString()}`;
      await navigateAndWait(args.port, url, 3200);
      const expr = `(() => {
        const posts = Array.from(document.querySelectorAll('.feed-shared-update-v2, [data-urn*="urn:li:activity"]'));
        return posts.slice(0, ${args.limit}).map((el) => {
          const authorLink = el.querySelector('a[href*="/in/"], a[href*="/company/"]');
          const authorName = el.querySelector('.update-components-actor__title span[aria-hidden="true"], .update-components-actor__name');
          const authorHeadline = el.querySelector('.update-components-actor__description');
          const timeEl = el.querySelector('.update-components-actor__sub-description');
          const textEl = el.querySelector('.update-components-text, .feed-shared-text');
          const urn = el.getAttribute('data-urn') || '';
          return {
            author_name: (authorName?.innerText || '').trim().split('\\n')[0],
            author_headline: (authorHeadline?.innerText || '').trim(),
            author_url: authorLink ? authorLink.href.split('?')[0] : '',
            posted_ago: (timeEl?.innerText || '').trim().split('\\n')[0],
            post_text: (textEl?.innerText || '').trim().slice(0, 1200),
            post_url: urn ? 'https://www.linkedin.com/feed/update/' + urn + '/' : '',
          };
        }).filter((p) => p.post_text || p.author_name);
      })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      const posts = redactData(res.result?.value || []);
      return { query: args.keywords, sort_by: args.sort_by, count: posts.length, posts };
    },
  });

  dom.register({
    name: "search_jobs",
    description: "Busca vacantes/empleos en LinkedIn con filtros de ubicación, modalidad remota, fecha y nivel de experiencia.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      keywords: z.string().min(1).max(200),
      location: z.string().max(120).optional(),
      remote: z.boolean().default(false),
      date_posted: z.enum(["past-24h", "past-week", "past-month"]).optional(),
      experience_level: z.enum(["internship", "entry", "associate", "mid_senior", "director", "executive"]).optional(),
      limit: z.number().int().min(1).max(25).default(10),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const params = new URLSearchParams({ keywords: args.keywords });
      if (args.location) params.set("location", args.location);
      if (args.remote) params.set("f_WT", "2");
      if (args.date_posted && DATE_POSTED_FILTERS[args.date_posted]) {
        params.set("f_TPR", DATE_POSTED_FILTERS[args.date_posted]);
      }
      if (args.experience_level && EXPERIENCE_LEVEL_FILTERS[args.experience_level]) {
        params.set("f_E", EXPERIENCE_LEVEL_FILTERS[args.experience_level]);
      }
      const url = `https://www.linkedin.com/jobs/search/?${params.toString()}`;
      await navigateAndWait(args.port, url, 3200);
      const expr = `(() => {
        const cards = Array.from(document.querySelectorAll('.jobs-search-results__list-item, .job-card-container, [data-job-id]'));
        return cards.slice(0, ${args.limit}).map((el) => {
          const link = el.querySelector('a.job-card-list__title--link, a[href*="/jobs/view/"]');
          const company = el.querySelector('.job-card-container__primary-description, .artdeco-entity-lockup__subtitle');
          const loc = el.querySelector('.job-card-container__metadata-wrapper li, .artdeco-entity-lockup__caption');
          return {
            title: (link?.innerText || '').trim().split('\\n')[0],
            company: (company?.innerText || '').trim(),
            location: (loc?.innerText || '').trim(),
            job_url: link ? link.href.split('?')[0] : '',
          };
        }).filter((j) => j.title || j.job_url);
      })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      const jobs = redactData(res.result?.value || []);
      return { query: args.keywords, location: args.location || null, remote: args.remote, count: jobs.length, jobs };
    },
  });

  dom.register({
    name: "read_profile",
    description: "Lee un perfil completo de LinkedIn (/in/...) incluyendo titular, acerca de, experiencia y actividad reciente.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      profile_url: z.string().min(1),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const safeUrl = validateLinkedInUrl(args.profile_url, ["https://www.linkedin.com/in/"]);
      await navigateAndWait(args.port, safeUrl, 3000);
      const expr = `(() => {
        const name = document.querySelector('h1')?.innerText?.trim() || '';
        const headline = document.querySelector('.text-body-medium.break-words')?.innerText?.trim() || '';
        const location = document.querySelector('.text-body-small.inline.t-black--light.break-words')?.innerText?.trim() || '';
        const aboutSec = document.querySelector('#about')?.closest('section');
        const about = aboutSec ? aboutSec.innerText.replace(/^Acerca de\\s*/i, '').replace(/^About\\s*/i, '').trim().slice(0, 1500) : '';
        const expSec = document.querySelector('#experience')?.closest('section');
        const experience = expSec
          ? Array.from(expSec.querySelectorAll('li.artdeco-list__item')).slice(0, 6).map((li) => li.innerText.trim().slice(0, 400))
          : [];
        return { name, headline, location, about, experience, profile_url: location.href };
      })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      return redactData({ ...(res.result?.value || {}), profile_url: safeUrl });
    },
  });

  dom.register({
    name: "draft_message",
    description: "Abre la ventana de mensaje en un perfil de LinkedIn y escribe un borrador sin enviarlo para que lo revises.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      profile_url: z.string().min(1),
      message: z.string().min(1).max(2000),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const safeUrl = validateLinkedInUrl(args.profile_url, ["https://www.linkedin.com/in/"]);
      await navigateAndWait(args.port, safeUrl, 2800);
      const openExpr = `(() => {
        const btn = Array.from(document.querySelectorAll('button, a')).find((b) => /mensaje|message/i.test(b.innerText || b.getAttribute('aria-label') || ''));
        if (!btn) return { opened: false };
        btn.click();
        return { opened: true };
      })()`;
      const openRes = await cdpCall(args.port, "Runtime.evaluate", { expression: openExpr, returnByValue: true });
      if (!openRes.result?.value?.opened) {
        throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró el botón de Mensaje en este perfil (puede requerir conexión previa).");
      }
      await sleep(1200);
      const typeExpr = `(() => {
        const box = document.querySelector('.msg-form__contenteditable[contenteditable="true"], [role="textbox"]');
        if (!box) return { typed: false };
        box.focus();
        document.execCommand('insertText', false, ${JSON.stringify(args.message)});
        return { typed: true, length: ${args.message.length} };
      })()`;
      const typeRes = await cdpCall(args.port, "Runtime.evaluate", { expression: typeExpr, returnByValue: true });
      if (!typeRes.result?.value?.typed) {
        throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró la caja de texto del mensaje en LinkedIn.");
      }
      return { drafted: true, sent: false, profile_url: safeUrl, length: args.message.length };
    },
  });

  dom.register({
    name: "send_message",
    description: "Envía un mensaje directo en LinkedIn desde tu cuenta. Protegido por Zulvako Human Gate y límite diario estricto (máx. 15/día).",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({
      profile_url: z.string().min(1),
      message: z.string().min(1).max(2000),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const safeUrl = validateLinkedInUrl(args.profile_url, ["https://www.linkedin.com/in/"]);
      assertQuotaAvailable("message");
      await navigateAndWait(args.port, safeUrl, 2800);
      const openExpr = `(() => {
        const btn = Array.from(document.querySelectorAll('button, a')).find((b) => /mensaje|message/i.test(b.innerText || b.getAttribute('aria-label') || ''));
        if (!btn) return { opened: false };
        btn.click();
        return { opened: true };
      })()`;
      const openRes = await cdpCall(args.port, "Runtime.evaluate", { expression: openExpr, returnByValue: true });
      if (!openRes.result?.value?.opened) {
        throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró el botón de Mensaje en este perfil.");
      }
      await sleep(1200);
      const sendExpr = `(() => {
        const box = document.querySelector('.msg-form__contenteditable[contenteditable="true"], [role="textbox"]');
        if (!box) return { ok: false, reason: 'no_box' };
        box.focus();
        document.execCommand('insertText', false, ${JSON.stringify(args.message)});
        const sendBtn = document.querySelector('.msg-form__send-button, button[type="submit"]');
        if (!sendBtn || sendBtn.disabled) return { ok: false, reason: 'no_send_btn' };
        sendBtn.click();
        return { ok: true };
      })()`;
      const sendRes = await cdpCall(args.port, "Runtime.evaluate", { expression: sendExpr, returnByValue: true });
      if (!sendRes.result?.value?.ok) {
        throw new ZulvakoError(ErrorCode.EXECUTION_ERROR, `No se pudo enviar el mensaje (${sendRes.result?.value?.reason || "error"}).`);
      }
      const quota = recordDailyAction("message", safeUrl);
      return { sent: true, profile_url: safeUrl, quota };
    },
  });

  dom.register({
    name: "send_connection",
    description: "Envía una invitación de conexión en LinkedIn con nota opcional (<=300 chars). Protegido por Zulvako Human Gate y límite diario (máx. 15/día).",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({
      profile_url: z.string().min(1),
      note: z.string().max(300).optional(),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const safeUrl = validateLinkedInUrl(args.profile_url, ["https://www.linkedin.com/in/"]);
      assertQuotaAvailable("connection");
      await navigateAndWait(args.port, safeUrl, 2800);
      const clickConnectExpr = `(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) => /^conectar$|^connect$/i.test((b.innerText || '').trim()));
        if (!btn) return { clicked: false };
        btn.click();
        return { clicked: true };
      })()`;
      const clickRes = await cdpCall(args.port, "Runtime.evaluate", { expression: clickConnectExpr, returnByValue: true });
      if (!clickRes.result?.value?.clicked) {
        throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró el botón Conectar visible en este perfil (puede estar bajo 'Más').");
      }
      await sleep(1100);
      if (args.note) {
        const addNoteExpr = `(() => {
          const addBtn = Array.from(document.querySelectorAll('button')).find((b) => /añadir una nota|add a note/i.test(b.innerText || ''));
          if (addBtn) addBtn.click();
          return Boolean(addBtn);
        })()`;
        await cdpCall(args.port, "Runtime.evaluate", { expression: addNoteExpr, returnByValue: true });
        await sleep(600);
        const typeNoteExpr = `(() => {
          const ta = document.querySelector('textarea#custom-message, textarea[name="message"]');
          if (!ta) return false;
          ta.focus();
          ta.value = ${JSON.stringify(args.note)};
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`;
        await cdpCall(args.port, "Runtime.evaluate", { expression: typeNoteExpr, returnByValue: true });
        await sleep(500);
      }
      const sendInviteExpr = `(() => {
        const sendBtn = Array.from(document.querySelectorAll('button')).find((b) => /enviar|send/i.test((b.innerText || '').trim()) && !b.disabled);
        if (!sendBtn) return false;
        sendBtn.click();
        return true;
      })()`;
      const sentRes = await cdpCall(args.port, "Runtime.evaluate", { expression: sendInviteExpr, returnByValue: true });
      if (!sentRes.result?.value) {
        throw new ZulvakoError(ErrorCode.EXECUTION_ERROR, "No se pudo confirmar el envío de la invitación de conexión.");
      }
      const quota = recordDailyAction("connection", safeUrl);
      return { sent: true, profile_url: safeUrl, with_note: Boolean(args.note), quota };
    },
  });

  return dom;
}
