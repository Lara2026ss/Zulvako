/**
 * GUIDE DOMAIN v2.1 — Zalvryx-style self-documentation, atomic plugin & MCP client installation, and doctor diagnostics.
 * @internal Fallback for PlusKernel._executeGuide (do not duplicate top-level counts).
 */
import {
  getRobloxPluginsDir,
  installStudioPlugin,
  installMcpClient,
  inspectInstallationDoctor,
} from "../installer/client-installer.mjs";

export { getRobloxPluginsDir, installStudioPlugin };

export function registerGuideDomain(kernel) {
  const explainHandler = async ({ kernel: k, args }) => {
    const catalog = k.getCatalog();
    const target = String(args.domain || args.name || "").toLowerCase();
    const found =
      catalog.domains.find((d) => d.name.toLowerCase() === target) ||
      (catalog.subdomains || []).find((d) => d.name.toLowerCase() === target);
    if (!found) {
      return {
        ok: false,
        error: `Dominio '${args.domain || args.name || ""}' no encontrado.`,
        availableDomains: catalog.domains.map((d) => d.name),
        availableSubdomains: (catalog.subdomains || []).map((d) => d.name),
      };
    }
    return { ok: true, domain: found };
  };

  const searchHandler = async ({ kernel: k, args }) => {
    const q = String(args.query || "").toLowerCase();
    const matches = [];
    const list = k.getCatalog().subdomains || k.getCatalog().domains;
    for (const d of list) {
      for (const op of d.operations) {
        if (
          op.name.toLowerCase().includes(q) ||
          op.description.toLowerCase().includes(q) ||
          d.name.toLowerCase().includes(q) ||
          Object.keys(op.params || {}).some((pk) => pk.toLowerCase().includes(q))
        ) {
          matches.push({ domain: d.name, operation: op.name, description: op.description, params: op.params });
        }
      }
    }
    return { ok: true, query: args.query, count: matches.length, matches };
  };

  kernel.registerDomain({
    name: "Guide",
    description:
      "Auto-documentación estilo Zalvryx, búsqueda de subherramientas, instalación atómica del plugin en Roblox Studio y clientes MCP (Antigravity/Claude/Cursor/Codex), y doctor completo.",
    operations: {
      overview: {
        description: "Resumen general del MCP, cantidad de dominios, subherramientas y estado del puente.",
        local: async ({ kernel: k, bridge }) => {
          const catalog = k.getCatalog();
          const status = await bridge.getStatus();
          return {
            ok: true,
            name: catalog.name,
            version: catalog.version,
            domainsCount: catalog.domainsCount,
            totalOperations: catalog.totalOperations,
            domains: catalog.domains.map((d) => ({
              name: d.name,
              count: d.count,
              description: d.description,
            })),
            bridge: status,
          };
        },
      },
      list_domains: {
        description: "Lista todos los dominios disponibles y sus operaciones.",
        local: async ({ kernel: k }) => ({ ok: true, ...k.getCatalog() }),
      },
      list_operations: {
        description: "Lista en detalle todas las subherramientas y parámetros de un dominio específico.",
        params: { domain: "string" },
        local: explainHandler,
      },
      explain: {
        description: "Alias estilo Zalvryx de list_operations: explica un dominio y sus parámetros.",
        params: { domain: "string" },
        local: explainHandler,
      },
      search_operations: {
        description: "Busca subherramientas por palabra clave en todos los dominios.",
        params: { query: "string" },
        local: searchHandler,
      },
      search: {
        description: "Alias estilo Zalvryx de search_operations.",
        params: { query: "string" },
        local: searchHandler,
      },
      describe_op: {
        description: "Devuelve descripción exacta, parámetros y ejemplo de llamada para cualquier subherramienta (ej. 'Facial.viseme_lipsync' o 'punch_zoom').",
        params: { operation: "string (Subdomain.op o op)" },
        local: async ({ kernel: k, args }) => {
          const raw = String(args.operation || args.name || "").trim();
          if (!raw) return { ok: false, error: "Se requiere 'operation'." };
          const catalog = k.getCatalog();
          const [subQ, opQ] = raw.includes(".") ? raw.split(".", 2) : [null, raw];
          const found = [];
          for (const d of catalog.domains) {
            for (const op of d.operations) {
              const opName = op.operation || op.name;
              const subName = op.subtool || d.name;
              if (opName.toLowerCase() === opQ.toLowerCase() && (!subQ || subName.toLowerCase() === subQ.toLowerCase())) {
                found.push({
                  megaTool: d.name,
                  subtool: subName,
                  operation: opName,
                  qualifiedName: `${subName}.${opName}`,
                  description: op.description,
                  params: op.params,
                  exampleCall: { tool: d.name, arguments: { operation: d.subdomains?.length > 1 ? `${subName}.${opName}` : opName, ...(Object.keys(op.params || {}).length ? { "...": "ver params" } : {}) } },
                });
              }
            }
          }
          if (!found.length) return { ok: false, error: `Operación '${raw}' no encontrada. Usa Guide.search(query='...')` };
          return { ok: true, count: found.length, results: found };
        },
      },
      plugin_install_info: {
        description: "Verifica si el plugin ZalvryxRobloxBridge.lua está instalado y actualizado en la carpeta de Plugins de Roblox Studio.",
        local: async ({ kernel: k }) => {
          const report = inspectInstallationDoctor(k.rootDir);
          return {
            ok: true,
            installed: report.plugin.installed,
            upToDate: report.plugin.upToDate,
            sourcePath: report.plugin.sourcePath,
            installedPath: report.plugin.installedPath,
          };
        },
      },
      install_plugin_to_roblox: {
        description: "Copia/actualiza atómicamente ZalvryxRobloxBridge.lua en la carpeta de Plugins locales de Roblox Studio.",
        local: async ({ kernel: k, bridge }) => installStudioPlugin(k.rootDir, bridge.port),
      },
      install_mcp_client: {
        description: "Registra o actualiza este servidor MCP en Antigravity, Claude Desktop, Cursor o Codex (con backup automático).",
        params: { client: "antigravity | claude | cursor | codex (default antigravity)", serverName: "string" },
        local: async ({ kernel: k, bridge, args }) =>
          installMcpClient(k.rootDir, args.client || "antigravity", {
            serverName: args.serverName,
            port: bridge.port,
          }),
      },
      doctor: {
        description: "Diagnóstico estilo Zalvryx: Node, dependencias, Blender, plugin en Roblox Studio (hash), configuración de clientes MCP, puente HTTP y sesiones.",
        local: async ({ kernel: k, bridge, blender }) => {
          const [status, sessions, blenderStatus] = await Promise.all([
            bridge.getStatus(),
            bridge.listSessions(),
            blender.getStatus(),
          ]);
          const install = inspectInstallationDoctor(k.rootDir);
          return {
            ok: install.healthy,
            version: k.version,
            install,
            blender: blenderStatus,
            bridge: status,
            sessions,
            catalogSummary: {
              domains: k.domains.size,
              totalOperations: k.getCatalog().totalOperations,
            },
          };
        },
      },
      list_official_roblox_mapping: {
        description: "Muestra el mapa de equivalencias entre las herramientas del MCP oficial de Roblox Studio y los dominios unificados de Zalvryx + Blender.",
        local: async () => ({
          ok: true,
          mapping: {
            execute_luau: "Luau.execute",
            search_game_tree: "Instances.get_tree / Instances.search",
            inspect_instance: "Instances.inspect",
            script_read: "Scripts.read / Scripts.read_lines",
            script_grep: "Scripts.grep / Scripts.find_references",
            script_search: "Scripts.list / Scripts.analyze_dependencies",
            multi_edit: "Scripts.multi_patch / Scripts.patch_lines",
            get_console_output: "Studio.get_console_output",
            get_studio_state: "Studio.get_studio_info / Studio.get_workspace_overview",
            list_roblox_studios: "Studio.list_sessions",
            insert_asset: "Assets.insert_asset / Assets.insert_model",
            search_asset: "Assets.search_toolbox_web",
            save_place: "Studio.save_place_prompt",
            http_get: "Studio.http_get",
            open_cloud_invoke: "Studio.open_cloud_invoke",
            character_navigation: "Playtest.character_navigation_path",
            screen_capture_viewport: "Studio.capture_viewport_info (y BlenderStudio.render_image para renders 3D)",
            generate_3d_models_and_animations: "Blender.* + BlenderStudio.* + Pipeline.export_blender_to_roblox_workflow",
          },
        }),
      },
      diagnostics: {
        description: "Diagnóstico completo del servidor MCP, puente HTTP, sesiones de Studio e instalación del plugin.",
        local: async ({ kernel: k, bridge }) => {
          const [status, sessions] = await Promise.all([bridge.getStatus(), bridge.listSessions()]);
          const install = inspectInstallationDoctor(k.rootDir);
          return {
            ok: true,
            version: k.version,
            nodeVersion: process.version,
            platform: process.platform,
            rootDir: k.rootDir,
            pluginInstalled: install.plugin.installed,
            pluginUpToDate: install.plugin.upToDate,
            pluginPath: install.plugin.installedPath,
            clients: install.clients,
            issues: install.issues,
            bridge: status,
            sessions,
            catalogSummary: {
              domains: k.domains.size,
              totalOperations: k.getCatalog().totalOperations,
            },
          };
        },
      },
    },
  });
}
