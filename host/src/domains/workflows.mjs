/** Domain 13: Workflows — Reproducible multi-step pipelines & isolated Zulvako_* Windows Scheduled Tasks. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { buildSandboxedEnv, validateSafePath } from "../security/index.mjs";

const execFileAsync = promisify(execFile);

function workflowsStorePath() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const p = path.join(localApp, "ZulvakoHost", "workflows", "definitions.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

export function createWorkflowsDomain() {
  const dom = new DomainDefinition(
    "Workflows",
    "Pipelines multi-paso reproducibles y gestión de tareas programadas locales con prefijo aislado 'Zulvako_'."
  );

  dom.register({
    name: "define_workflow",
    description: "Guarda una secuencia reproducible de pasos seguros (solo operaciones READ/WRITE).",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      workflow_id: z.string().regex(/^[a-zA-Z0-9_-]{2,48}$/),
      description: z.string().max(300).default(""),
      steps: z.array(
        z.object({
          domain: z.string().min(1),
          operation: z.string().min(1),
          args: z.record(z.any()).default({}),
        }).strict()
      ).min(1).max(20),
    }).strict(),
    handler: async (args, { engine }) => {
      for (let i = 0; i < args.steps.length; i++) {
        const st = args.steps[i];
        const dDef = engine.domains.get(st.domain);
        const sp = dDef?.operations.get(st.operation);
        if (!sp) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `Paso #${i + 1} referencia '${st.domain}.${st.operation}' inexistente.`);
        if (sp.risk === RiskLevel.SENSITIVE || sp.risk === RiskLevel.DESTRUCTIVE) {
          throw new ZulvakoError(
            ErrorCode.SECURITY_VIOLATION,
            `Paso #${i + 1} ('${st.domain}.${st.operation}') es ${sp.risk} y no puede guardarse en un workflow desatendido.`
          );
        }
        if (st.domain.toLowerCase() === "workflows" && st.operation === "execute_workflow") {
          throw new ZulvakoError(
            ErrorCode.SECURITY_VIOLATION,
            `Paso #${i + 1}: recursión de workflows ('Workflows.execute_workflow') bloqueada.`
          );
        }
      }
      const spPath = workflowsStorePath();
      const store = fs.existsSync(spPath) ? JSON.parse(fs.readFileSync(spPath, "utf8")) : {};
      store[args.workflow_id] = {
        workflow_id: args.workflow_id,
        description: args.description,
        steps: args.steps,
      };
      fs.writeFileSync(spPath, JSON.stringify(store, null, 2), "utf8");
      return { saved: true, workflow_id: args.workflow_id, steps_count: args.steps.length };
    },
  });

  dom.register({
    name: "list_workflows",
    description: "Lista los workflows locales definidos.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const spPath = workflowsStorePath();
      const store = fs.existsSync(spPath) ? JSON.parse(fs.readFileSync(spPath, "utf8")) : {};
      return { count: Object.keys(store).length, workflows: Object.values(store) };
    },
  });

  dom.register({
    name: "execute_workflow",
    description: "Ejecuta secuencialmente un workflow guardado reportando el resultado de cada paso.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      workflow_id: z.string().min(1),
      stop_on_error: z.boolean().default(true),
    }).strict(),
    handler: async (args, { engine }) => {
      const spPath = workflowsStorePath();
      const store = fs.existsSync(spPath) ? JSON.parse(fs.readFileSync(spPath, "utf8")) : {};
      const wf = store[args.workflow_id];
      if (!wf) throw new ZulvakoError(ErrorCode.NOT_FOUND, `Workflow '${args.workflow_id}' no existe.`);

      const results = [];
      for (let i = 0; i < wf.steps.length; i++) {
        const st = wf.steps[i];
        const env = await engine.execute(st.domain, { operation: st.operation, args: st.args });
        results.push({ step: i + 1, target: `${st.domain}.${st.operation}`, ok: env.ok, data: env.data, error: env.error });
        if (!env.ok && args.stop_on_error) {
          return { workflow_id: args.workflow_id, completed: false, failed_at_step: i + 1, steps: results };
        }
      }
      return { workflow_id: args.workflow_id, completed: true, steps: results };
    },
  });

  dom.register({
    name: "list_scheduled_tasks",
    description: "Consulta tareas programadas locales de Windows filtradas por prefijo.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ prefix_filter: z.string().default("Zulvako_") }).strict(),
    handler: async (args) => {
      const { stdout } = await execFileAsync("schtasks.exe", ["/Query", "/FO", "CSV", "/NH"], {
        env: buildSandboxedEnv(),
        timeout: 15_000,
        windowsHide: true,
      });
      const filt = args.prefix_filter.toLowerCase();
      const tasks = [];
      for (const ln of stdout.split(/\r?\n/)) {
        const parts = ln.split('","').map((p) => p.replace(/^"|"$/g, ""));
        if (parts.length >= 3 && (!filt || parts[0].toLowerCase().includes(filt))) {
          tasks.push({ task_name: parts[0], next_run: parts[1], status: parts[2] });
        }
      }
      return { count: tasks.length, tasks: tasks.slice(0, 100) };
    },
  });

  dom.register({
    name: "create_scheduled_task",
    description: "Crea una tarea programada de usuario con prefijo 'Zulvako_'.",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({
      task_name: z.string().regex(/^Zulvako_[a-zA-Z0-9_-]{2,40}$/),
      executable_path: z.string().min(1),
      arguments: z.string().default(""),
      schedule: z.enum(["ONCE", "HOURLY", "DAILY", "WEEKLY"]).default("DAILY"),
      start_time: z.string().regex(/^\d{2}:\d{2}$/).default("09:00"),
    }).strict(),
    handler: async (args) => {
      const exe = validateSafePath(args.executable_path, { mustExist: true });
      const tr = args.arguments ? `"${exe}" ${args.arguments}` : `"${exe}"`;
      await execFileAsync(
        "schtasks.exe",
        ["/Create", "/F", "/TN", args.task_name, "/SC", args.schedule, "/ST", args.start_time, "/TR", tr],
        { env: buildSandboxedEnv(), timeout: 15_000, windowsHide: true }
      );
      return { created: true, task_name: args.task_name, schedule: args.schedule };
    },
  });

  dom.register({
    name: "delete_scheduled_task",
    description: "Elimina una tarea programada con prefijo 'Zulvako_'.",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({ task_name: z.string().regex(/^Zulvako_[a-zA-Z0-9_-]{2,40}$/) }).strict(),
    handler: async (args) => {
      await execFileAsync("schtasks.exe", ["/Delete", "/F", "/TN", args.task_name], {
        env: buildSandboxedEnv(),
        timeout: 15_000,
        windowsHide: true,
      });
      return { deleted: true, task_name: args.task_name };
    },
  });

  return dom;
}
