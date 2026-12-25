import { RiskLevel, createErrorEnvelope } from "../../../host/src/contracts.mjs";
import { redactData } from "../../../host/src/security/index.mjs";
import { SIMPLE_ACTIONS } from "../simple-actions.mjs";
import { runCodeMode, runBatchMode, runCodeSearch, runCodeDescribe, runCodeSnippet } from "../code-mode.mjs";
import { PULSE_X_ACTIONS, PULSE_X_LEGACY_ALIASES } from "../pulse-x-domain.mjs";
import { buildStructuredError, recordFlightEntry } from "../diagnostics.mjs";

export async function executeKernelTool(kernel, toolName, rawArgs = {}, ctx = {}) {
    // Top-level compact & cloudflare shortcuts: `Search`/`search`, `execute`, and `Plus`
    if (toolName === "search" || toolName === "Search" || toolName === "execute") {
      const { mergedParams, hostMeta } = kernel._extractActionAndParams(rawArgs);
      if (toolName === "search" || toolName === "Search") {
        return kernel._runWithSecurity("Code", "search", RiskLevel.READ, mergedParams, hostMeta, () => runCodeSearch(kernel, mergedParams), ctx);
      }
      return kernel._runWithSecurity("Code", "execute", RiskLevel.WRITE, mergedParams, hostMeta, () => runCodeMode(kernel, mergedParams, ctx), ctx);
    }

    if (toolName === "Plus") {
      const domain = String(rawArgs?.domain || "").trim();
      const action = String(rawArgs?.action || rawArgs?.operation || "").trim();
      if (!domain || !kernel.domains.has(domain)) {
        return buildStructuredError({
          domain: "Plus",
          action: domain || action || "unknown",
          error_code: "NOT_FOUND",
          message: domain
            ? `Dominio desconocido '${domain}' en Plus. Usa: ${[...kernel.domains.keys()].join(", ")}`
            : `Falta 'domain' en Plus. Usa: ${[...kernel.domains.keys()].join(", ")}`,
          candidateActions: [...kernel.domains.keys()],
        });
      }
      if (!action) {
        return buildStructuredError({
          domain,
          action: "missing_action",
          error_code: "INVALID_ARGUMENT",
          message: `Falta 'action' para el dominio '${domain}' en Plus.`,
          candidateActions: kernel._collectActionsForSpec(kernel.domains.get(domain)).slice(0, 20),
        });
      }
      const { domain: _d, action: _a, operation: _o, args: nestedArgs, dry_run, ...rest } = rawArgs || {};
      const forwarded = {
        action,
        ...(rest || {}),
        ...(nestedArgs && typeof nestedArgs === "object" ? nestedArgs : {}),
        ...(dry_run !== undefined ? { dry_run } : {}),
      };
      return kernel.execute(domain, forwarded, ctx);
    }

    if (toolName === "Terminal" && rawArgs && typeof rawArgs === "object") {
      const normalized = { ...rawArgs };
      if (normalized.cmd !== undefined && normalized.command === undefined) {
        normalized.command = normalized.cmd;
        delete normalized.cmd;
      }
      if (!normalized.action && !normalized.operation && (normalized.command || normalized.file)) {
        normalized.action = "run";
      }
      const tAct = String(normalized.action || normalized.operation || "").trim().toLowerCase();
      if (tAct === "session") normalized.action = "run_session";
      if (tAct === "bg") {
        const { mergedParams, hostMeta } = kernel._extractActionAndParams(normalized);
        return kernel._runWithSecurity("Terminal", "bg", RiskLevel.WRITE, mergedParams, hostMeta, async () => {
          const cmd = String(mergedParams.command || mergedParams.cmd || "").trim();
          if (!cmd) {
            return buildStructuredError({ domain: "Terminal", action: "bg", error_code: "INVALID_ARGUMENT", message: "Falta 'cmd' o 'command' para Terminal(action='bg')." });
          }
          const job = kernel.jobManager.start(
            async (jobCtx) => {
              const r = await kernel.execute("Terminal", { action: "run", command: cmd, cwd: mergedParams.cwd, shell: mergedParams.shell, timeout_ms: mergedParams.timeout_ms }, { ...ctx, signal: jobCtx?.signal });
              if (r?.data?.stdout) jobCtx?.log?.(String(r.data.stdout));
              if (r?.data?.stderr) jobCtx?.log?.(String(r.data.stderr));
              return r;
            },
            {
              label: `Terminal.bg: ${cmd.slice(0, 60)}`,
              domain: "Terminal",
              action: "bg",
            }
          );
          return { ok: true, success: true, domain: "Terminal", action: "bg", data: job, error: null };
        }, ctx);
      }
      if (tAct === "job_status" || tAct === "job_logs" || tAct === "job_kill") {
        const { mergedParams, hostMeta } = kernel._extractActionAndParams(normalized);
        const jRisk = tAct === "job_kill" ? RiskLevel.WRITE : RiskLevel.READ;
        return kernel._runWithSecurity("Terminal", tAct, jRisk, mergedParams, hostMeta, async () => {
          const id = String(mergedParams.job_id || mergedParams.id || "").trim();
          const res = tAct === "job_status"
            ? (id ? kernel.jobManager.status(id) : { ok: true, jobs: kernel.jobManager.list() })
            : tAct === "job_logs"
            ? kernel.jobManager.logs(id)
            : kernel.jobManager.cancel(id);
          return { ok: res?.ok !== false, success: res?.ok !== false, domain: "Terminal", action: tAct, data: res, error: res?.ok === false ? { code: "NOT_FOUND", message: res.error || "Job no encontrado" } : null };
        }, ctx);
      }
      rawArgs = normalized;
    }

    const spec = kernel.domains.get(toolName);
    if (!spec) {
      return buildStructuredError({
        domain: toolName,
        action: String(rawArgs?.action || rawArgs?.operation || "unknown"),
        error_code: "NOT_FOUND",
        message: `Dominio desconocido '${toolName}'. Usa: ${[...kernel.domains.keys()].join(", ")}`,
        candidateActions: [...kernel.domains.keys()],
      });
    }

    const { resolvedAction, subtool, mergedParams, hostMeta, studioMeta } = kernel._extractActionAndParams(rawArgs);

    if (toolName === "Guide") {
      const act = resolvedAction || "overview";
      return kernel._runWithSecurity("Guide", act, RiskLevel.READ, mergedParams, hostMeta, () => kernel._executeGuide(resolvedAction, mergedParams), ctx);
    }

    // User-loaded ESM plugin domain (always gated by _runWithSecurity + redactData)
    if (spec.isPlugin && kernel.plugins.has(toolName)) {
      const plugin = kernel.plugins.get(toolName);
      if (!resolvedAction) {
        return {
          ok: false,
          success: false,
          domain: toolName,
          error: {
            code: "INVALID_ARGUMENT",
            message: `Falta 'action' en el plugin '${toolName}'. Acciones: ${plugin.actionNames.join(", ")}`,
          },
        };
      }
      const actDef = plugin.actions[resolvedAction];
      if (!actDef) {
        return {
          ok: false,
          success: false,
          domain: toolName,
          action: resolvedAction,
          error: {
            code: "NOT_FOUND",
            message: `Acción '${resolvedAction}' no encontrada en plugin '${toolName}'. Acciones: ${plugin.actionNames.join(", ")}`,
          },
        };
      }
      return kernel._runWithSecurity(toolName, resolvedAction, actDef.risk, mergedParams, hostMeta, async () => {
        const rawResult = await actDef.handler(mergedParams, {
          ...ctx,
          plugin: { name: plugin.name, version: plugin.version },
          hostMeta,
        });
        if (rawResult && typeof rawResult === "object" && typeof rawResult.ok === "boolean" && "data" in rawResult) {
          return {
            ...rawResult,
            domain: toolName,
            action: resolvedAction,
            data: redactData(rawResult.data),
          };
        }
        return {
          ok: true,
          success: true,
          domain: toolName,
          action: resolvedAction,
          data: redactData(rawResult),
          error: null,
        };
      }, ctx);
    }

    if (toolName === "Code") {
      const act = resolvedAction || "execute";
      if (act === "search") return kernel._runWithSecurity("Code", act, RiskLevel.READ, mergedParams, hostMeta, () => runCodeSearch(kernel, mergedParams), ctx);
      if (act === "describe") return kernel._runWithSecurity("Code", act, RiskLevel.READ, mergedParams, hostMeta, () => runCodeDescribe(kernel, mergedParams), ctx);
      if (act === "snippet") {
        const snOp = String(mergedParams.op || "list").toLowerCase();
        const snRisk = snOp === "list" || snOp === "get" ? RiskLevel.READ : RiskLevel.WRITE;
        return kernel._runWithSecurity("Code", `snippet.${snOp}`, snRisk, mergedParams, hostMeta, () => runCodeSnippet(kernel, mergedParams, ctx), ctx);
      }
      if (act === "execute" || act === "run_code") return kernel._runWithSecurity("Code", "execute", RiskLevel.WRITE, mergedParams, hostMeta, () => runCodeMode(kernel, mergedParams, ctx), ctx);
      if (act === "batch") return kernel._runWithSecurity("Code", "batch", RiskLevel.WRITE, mergedParams, hostMeta, () => runBatchMode(kernel, mergedParams, ctx), ctx);
      return {
        ok: false,
        success: false,
        domain: "Code",
        action: act,
        error: { code: "NOT_FOUND", message: `Acción desconocida '${act}' en Code. Usa: execute, batch, search, describe, snippet.` },
      };
    }

    if (toolName === "Workspace") {
      const pulseAct = PULSE_X_LEGACY_ALIASES[resolvedAction] || resolvedAction;
      if (PULSE_X_ACTIONS[pulseAct]) {
        const svcMode = String(mergedParams.mode || "status").toLowerCase();
        const actDo = String(mergedParams.do || mergedParams.act || "click").toLowerCase();
        const isSensitive = (pulseAct === "pulse_service" && (svcMode === "stop" || svcMode === "launch_vdd")) || (pulseAct === "pulse_act" && actDo === "close" && mergedParams.force === true);
        const risk = pulseAct === "pulse_see" || (pulseAct === "pulse_service" && !isSensitive) ? RiskLevel.READ : isSensitive ? RiskLevel.SENSITIVE : RiskLevel.WRITE;
        return kernel._runWithSecurity("Workspace", pulseAct, risk, mergedParams, hostMeta, () => PULSE_X_ACTIONS[pulseAct].handler(mergedParams, ctx), ctx);
      }
    }

    if (!resolvedAction) {
      return {
        ok: false,
        success: false,
        domain: toolName,
        error: {
          code: "INVALID_ARGUMENT",
          message: `Falta 'action' (o 'operation') en ${toolName}. Usa Guide(action='list_actions', domain='${toolName}') para ver acciones disponibles.`,
        },
      };
    }

    // 1. Check Simple Actions first (audited via _runWithSecurity for Video/Blender/Web)
    const simpleMap = SIMPLE_ACTIONS[toolName];
    if (simpleMap && simpleMap[resolvedAction]) {
      const simpleRisk =
        resolvedAction === "quick_inspect" ||
        resolvedAction === "quick_read" ||
        resolvedAction === "list_dir" ||
        resolvedAction === "git_inspect" ||
        resolvedAction === "project_check" ||
        resolvedAction === "job_status" ||
        resolvedAction === "test_connection" ||
        resolvedAction === "render_vector" ||
        resolvedAction === "cdp_status" ||
        resolvedAction === "cdp_targets" ||
        resolvedAction === "cdp_dom" ||
        resolvedAction === "cdp_screenshot" ||
        resolvedAction === "cache_stats"
          ? RiskLevel.READ
          : RiskLevel.WRITE;
      const runSimple = () =>
        simpleMap[resolvedAction].handler(
          { hostEngine: kernel.hostEngine, studioKernel: kernel.studioKernel, plusKernel: kernel },
          mergedParams,
          { ...ctx, hostMeta, studioMeta }
        );
      if (toolName === "Video" || toolName === "Blender" || toolName === "Web" || ctx?.isRemote) {
        return kernel._runWithSecurity(toolName, resolvedAction, simpleRisk, mergedParams, hostMeta, runSimple, ctx);
      }
      return runSimple();
    }

    // 2. Parse Subdomain.op if dotted
    let targetSub = subtool || null;
    let targetOp = resolvedAction;
    if (resolvedAction.includes(".")) {
      const [prefix, ...rest] = resolvedAction.split(".");
      targetSub = prefix;
      targetOp = rest.join(".");
    } else if (spec.prefixMap) {
      for (const [pfx, mappedSub] of Object.entries(spec.prefixMap)) {
        if (resolvedAction.startsWith(pfx)) {
          targetSub = mappedSub;
          targetOp = resolvedAction.slice(pfx.length);
          break;
        }
      }
    }

    // 3. Route to Host Engine if targetSub is a Host domain or targetOp matches one of spec.hostDomains
    if (targetSub && spec.hostDomains.includes(targetSub)) {
      const hd = kernel.hostEngine.domains.get(targetSub);
      const opRisk = hd?.operations.get(targetOp)?.risk || RiskLevel.WRITE;
      if (ctx?.isRemote) {
        return kernel._runWithSecurity(targetSub, targetOp, opRisk, mergedParams, hostMeta, () =>
          kernel.hostEngine.execute(targetSub, { operation: targetOp, args: mergedParams, ...hostMeta }), ctx);
      }
      return kernel.hostEngine.execute(targetSub, { operation: targetOp, args: mergedParams, ...hostMeta });
    }
    if (!targetSub) {
      for (const hName of spec.hostDomains) {
        const hd = kernel.hostEngine.domains.get(hName);
        if (hd && hd.operations.has(targetOp)) {
          const opRisk = hd.operations.get(targetOp)?.risk || RiskLevel.WRITE;
          if (ctx?.isRemote) {
            return kernel._runWithSecurity(hName, targetOp, opRisk, mergedParams, hostMeta, () =>
              kernel.hostEngine.execute(hName, { operation: targetOp, args: mergedParams, ...hostMeta }), ctx);
          }
          return kernel.hostEngine.execute(hName, { operation: targetOp, args: mergedParams, ...hostMeta });
        }
      }
    }

    // 4. Route to Studio Kernel (audited & gated via _runWithSecurity)
    if (spec.studioSubdomains.length > 0) {
      const opString = targetSub ? `${targetSub}.${targetOp}` : targetOp;
      const isReadOnlyStudio = /(?:^|\.)(?:get_|list_|inspect_|read_|status|overview|search|describe_op|doctor|qa_video|check_)/i.test(opString);
      const studioRisk = isReadOnlyStudio ? RiskLevel.READ : RiskLevel.WRITE;
      return kernel._runWithSecurity(toolName, opString, studioRisk, mergedParams, hostMeta, async () => {
        if (toolName === "RobloxStudio" && !kernel._studioInited) {
          await kernel.ensureStudioInit();
        }
        const targetMega =
          spec.studioMega ||
          (targetSub === "MusicStudio"
            ? "VideoEditor"
            : targetSub === "TikTokPipeline" || targetSub === "ScreenSim" || targetSub === "MotionWeb"
            ? "StudioPipeline"
            : "VideoEditor");
        return kernel.studioKernel.execute(
          targetMega,
          { operation: opString, subtool: targetSub || undefined, args: mergedParams, ...studioMeta },
          ctx
        );
      }, ctx);
    }

    return buildStructuredError({
      domain: toolName,
      action: resolvedAction,
      error_code: "NOT_FOUND",
      message: `Acción '${resolvedAction}' no encontrada en ${toolName}. Usa Guide(action='list_actions', domain='${toolName}') para ver opciones.`,
      candidateActions: kernel._collectActionsForSpec(spec),
    });
  }
