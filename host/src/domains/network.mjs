/** Domain 5: Network — Adapters, TCP port checks, DNS resolution & anti-SSRF HTTP diagnostics. */

import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { redactData, redactString, validateOutboundUrl } from "../security/index.mjs";

const HOST_REGEX =
  /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

function validateHost(host) {
  const h = String(host || "").trim();
  if (!h || /[;|&`$<>()\r\n ]/.test(h)) {
    throw new ZalvryxError(ErrorCode.SECURITY_VIOLATION, `Host rechazado por caracteres no permitidos: '${h}'.`);
  }
  if (net.isIP(h.replace(/^\[|\]$/g, "")) !== 0) return h.replace(/^\[|\]$/g, "");
  if (!HOST_REGEX.test(h)) {
    throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, `Hostname inválido: '${h}'.`);
  }
  return h;
}

function checkTcp(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (open, reason = null) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(reason ? { open, reason } : { open });
    };
    sock.setTimeout(timeoutMs);
    sock.on("connect", () => finish(true));
    sock.on("timeout", () => finish(false, "Timeout"));
    sock.on("error", (err) => finish(false, err.code || err.message));
  });
}

export function createNetworkDomain() {
  const dom = new DomainDefinition(
    "Network",
    "Diagnóstico de red local: interfaces IP, puertos TCP, resolución DNS y sonda HTTP con protección estricta anti-SSRF."
  );

  dom.register({
    name: "list_adapters",
    description: "Lista interfaces de red activas y sus direcciones IPv4/IPv6.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const ifaces = os.networkInterfaces();
      const adapters = Object.entries(ifaces).map(([name, list]) => ({
        name,
        addresses: (list || []).map((a) => ({ family: a.family, address: a.address, internal: a.internal })),
      }));
      return { count: adapters.length, adapters };
    },
  });

  dom.register({
    name: "check_port",
    description: "Comprueba conectividad TCP hacia un host y puerto.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      host: z.string().default("127.0.0.1"),
      port: z.number().int().min(1).max(65535),
      timeout_sec: z.number().min(0.2).max(10).default(2),
    }).strict(),
    handler: async (args) => {
      const host = validateHost(args.host);
      const res = await checkTcp(host, args.port, Math.round(args.timeout_sec * 1000));
      return { host, port: args.port, ...res };
    },
  });

  dom.register({
    name: "inspect_local_ports",
    description: "Sondea puertos locales en 127.0.0.1.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      ports: z.array(z.number().int().min(1).max(65535)).default([3000, 5173, 8000, 8080, 9222]),
    }).strict(),
    handler: async (args) => {
      const results = await Promise.all(
        args.ports.slice(0, 30).map(async (p) => {
          const r = await checkTcp("127.0.0.1", p, 350);
          return { port: p, open: r.open };
        })
      );
      return { host: "127.0.0.1", ports: results };
    },
  });

  dom.register({
    name: "dns_resolve",
    description: "Resuelve registros A/AAAA de un dominio.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ domain: z.string().min(1) }).strict(),
    handler: async (args) => {
      const domain = validateHost(args.domain);
      try {
        const recs = await dns.lookup(domain, { all: true });
        return { domain, resolved: true, addresses: [...new Set(recs.map((r) => r.address))].sort() };
      } catch (err) {
        return { domain, resolved: false, error: redactString(err.message) };
      }
    },
  });

  dom.register({
    name: "http_diagnose",
    description: "Diagnóstico HTTP/HTTPS GET/HEAD con validación anti-SSRF y sin redirecciones automáticas.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      url: z.string().min(1),
      method: z.enum(["GET", "HEAD"]).default("GET"),
      allow_loopback: z.boolean().default(false),
      timeout_sec: z.number().min(1).max(20).default(8),
    }).strict(),
    handler: async (args) => {
      const safeUrl = await validateOutboundUrl(args.url, { allowLoopback: args.allow_loopback });
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), args.timeout_sec * 1000);
      try {
        const resp = await fetch(safeUrl, {
          method: args.method,
          redirect: "manual",
          signal: ctrl.signal,
          headers: { "User-Agent": "ZalvryxHost-Diag/4.0" },
        });
        const hdrs = {};
        for (const [k, v] of resp.headers.entries()) {
          hdrs[k] = k.toLowerCase() === "set-cookie" || k.toLowerCase() === "authorization" ? "[REDACTED]" : redactString(v);
        }
        const body = args.method === "HEAD" ? "" : (await resp.text()).slice(0, 4000);
        return redactData({ status: resp.status, headers: hdrs, body_preview: redactString(body) });
      } finally {
        clearTimeout(t);
      }
    },
  });

  return dom;
}
