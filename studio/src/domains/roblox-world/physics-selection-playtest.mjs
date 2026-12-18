/**
 * PHYSICS (10 ops), SELECTION (16 ops) & PLAYTEST (23 ops) DOMAINS.
 */
import { withNativeStudio } from "../roblox-core/core-helpers.mjs";

export function registerPhysicsSelectionPlaytestDomains(kernel) {
  kernel.registerDomain({
    name: "Physics",
    description: "Constraints, welds, CollisionGroups, PhysicalProperties y SpawnLocations.",
    operations: {
      create_constraint: {
        description: "Crea cualquier Constraint/Joint (WeldConstraint, Motor6D, HingeConstraint, RopeConstraint, LinearVelocity, etc.).",
        params: { className: "string", part0: "string", part1: "string (opcional en 1-attachment)", name: "string", properties: "object" },
      },
      weld_parts: { description: "Crea un WeldConstraint directo entre part0 y part1.", params: { part0: "string", part1: "string", name: "string" } },
      create_attachment: { description: "Crea un Attachment en una BasePart.", params: { parent: "string", name: "string", position: "[x,y,z]", orientation: "[rx,ry,rz]" } },
      list_collision_groups: { description: "Lista todos los CollisionGroups registrados en PhysicsService." },
      register_collision_group: { description: "Registra un nuevo CollisionGroup en PhysicsService.", params: { name: "string" } },
      set_collision_group: { description: "Asigna un CollisionGroup a una BasePart o Model.", params: { path: "string", groupName: "string" } },
      set_groups_collidable: { description: "Define si dos CollisionGroups colisionan entre sí.", params: { groupA: "string", groupB: "string", collidable: "boolean" } },
      set_physical_properties: {
        description: "Configura CustomPhysicalProperties.",
        params: { path: "string", density: "number", friction: "number", elasticity: "number", frictionWeight: "number", elasticityWeight: "number" },
      },
      create_spawn_location: {
        description: "Crea una SpawnLocation configurada.",
        params: { parent: "string", name: "string", position: "[x,y,z]", size: "[x,y,z]", neutral: "boolean", teamColor: "string", duration: "number" },
      },
      set_network_owner_script: {
        description: "Genera un Script en una BasePart o Model para fijar NetworkOwnership en todas sus partes.",
        params: { path: "string", owner: "server | auto" },
      },
    },
  });

  kernel.registerDomain({
    name: "Selection",
    description: "Selección del editor, cámara del viewport, marcadores de cámara y control de Undo/Redo (ChangeHistoryService).",
    operations: {
      get: { description: "Obtiene las instancias actualmente seleccionadas en Studio." },
      set: { description: "Establece la selección actual de Studio a una lista de rutas.", params: { paths: "string[]" } },
      add: { description: "Agrega instancias a la selección actual.", params: { paths: "string[]" } },
      clear: { description: "Limpia la selección actual." },
      select_by_class: { description: "Selecciona todas las instancias de una clase bajo un root.", params: { className: "string", root: "string" } },
      select_by_tag: { description: "Selecciona todas las instancias con un CollectionService tag.", params: { tag: "string" } },
      focus_camera: { description: "Enfoca la cámara del editor en una instancia o en la selección actual.", params: { path: "string", distance: "number" } },
      get_camera: { description: "Lee CFrame, posición, LookVector y FieldOfView de Workspace.CurrentCamera." },
      set_camera: { description: "Coloca Workspace.CurrentCamera en una posición mirando hacia lookAt.", params: { position: "[x,y,z]", lookAt: "[x,y,z]", fov: "number" } },
      bookmark_camera: { description: "Guarda la posición actual de la cámara con un nombre.", params: { name: "string" } },
      goto_camera_bookmark: { description: "Restaura la cámara a un marcador guardado.", params: { name: "string" } },
      undo: { description: "Ejecuta Undo en ChangeHistoryService." },
      redo: { description: "Ejecuta Redo en ChangeHistoryService." },
      set_waypoint: { description: "Crea un punto de restauración en ChangeHistoryService.", params: { name: "string" } },
      begin_recording: { description: "Inicia una grabación de ChangeHistoryService (TryBeginRecording).", params: { name: "string", displayName: "string" } },
      finish_recording: { description: "Finaliza la grabación actual de ChangeHistoryService (Commit o Cancel).", params: { commit: "boolean (default true)" } },
    },
  });

  kernel.registerDomain({
    name: "Playtest",
    description: "Sistemas de juego (Remotes, Teams, Leaderstats, DataStore, StarterPlayer), inspección runtime y auditorías.",
    operations: {
      list_remotes: { description: "Lista todos los RemoteEvent, RemoteFunction, BindableEvent, BindableFunction y UnreliableRemoteEvent." },
      create_remote: {
        description: "Crea un RemoteEvent/RemoteFunction/BindableEvent.",
        params: { name: "string", className: "RemoteEvent | RemoteFunction | BindableEvent | BindableFunction | UnreliableRemoteEvent", parent: "string", createFolder: "boolean" },
      },
      create_team: { description: "Crea un Team en game.Teams.", params: { name: "string", teamColor: "string", autoAssignable: "boolean" } },
      list_teams: { description: "Lista todos los Teams del juego." },
      get_players: { description: "Lista los jugadores actuales en game.Players." },
      create_leaderstats_template: {
        description: "Genera un Script completo de leaderstats en ServerScriptService.",
        params: { stats: "Array<{name, type?, default?}>", scriptName: "string" },
      },
      create_datastore_template: {
        description: "Genera un ModuleScript de DataStoreService robusto con reintentos pcall, caché y game:BindToClose.",
        params: { storeName: "string", moduleName: "string", parent: "string", defaultData: "object" },
      },
      inspect_starter_player: { description: "Inspecciona propiedades de StarterPlayer." },
      set_starter_player: { description: "Modifica propiedades de StarterPlayer.", params: { properties: "Record<string, any>" } },
      inspect_game_settings: { description: "Inspecciona Workspace.Gravity, FallenPartsDestroyHeight, StreamingEnabled y SignalBehavior." },
      audit_scripts_errors: { description: "Compila/verifica sintaxis de TODOS los scripts del Place y reporta errores exactos.", params: { root: "string" } },
      audit_performance: { description: "Audita rendimiento del Place: BaseParts, partes sin anclar, MeshParts, luces, scripts." },
      audit_hierarchy: { description: "Audita organización del proyecto: nombres duplicados, scripts en Workspace, modelos vacíos." },
      audit_security: { description: "Auditoría estática de seguridad en scripts.", params: { root: "string" } },
      audit_deprecated_apis: { description: "Escanea todos los scripts buscando APIs deprecadas de Roblox.", params: { root: "string" } },
      create_service_architecture: {
        description: "Crea la estructura estándar modular del juego en 1 solo Undo.",
        params: { includeExampleBootstrap: "boolean (default false)" },
      },
      create_remote_router: {
        description: "Genera un ModuleScript router anti-exploit para RemoteEvents.",
        params: { moduleName: "string (default RemoteRouter)", parent: "string (default game.ServerScriptService)", maxCallsPerSec: "number (default 15)" },
      },
      character_navigation_path: {
        description: "Calcula una ruta real con PathfindingService entre dos posiciones 3D en Workspace.",
        params: { start: "[x,y,z]", finish: "[x,y,z]", agentRadius: "number (default 2)", agentHeight: "number (default 5)", canJump: "boolean (default true)", visualize: "boolean (default false)" },
      },
      run_test_suite: {
        description: "Ejecuta una suite de pruebas Luau y reporta passed/failed + tiempos en ms.",
        params: { path: "string (ModuleScript opcional)", code: "string (Luau opcional)" },
      },
      start_stop_play: {
        description: "Inicia (isStart=true) o detiene (isStart=false) un Playtest real en vivo dentro de Roblox Studio.",
        params: { isStart: "boolean (true = Play, false = Stop)" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("start_stop_play", { studio_id: studioId, is_start: Boolean(args.isStart) }, 45_000)
          ),
      },
      keyboard_input: {
        description: "Simula entradas de teclado en el juego durante un Playtest.",
        params: { actions: "Array<object>", datamodelType: "Client | Server (default Client)" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("user_keyboard_input", {
              studio_id: studioId, datamodel_type: args.datamodelType || "Client", actions: args.actions || [],
            })
          ),
      },
      mouse_input: {
        description: "Simula acciones de mouse en el juego durante un Playtest.",
        params: { actions: "Array<object>", datamodelType: "Client | Server (default Client)" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("user_mouse_input", {
              studio_id: studioId, datamodel_type: args.datamodelType || "Client", actions: args.actions || [],
            })
          ),
      },
      character_navigation: {
        description: "Navega automáticamente el personaje del jugador durante un Playtest.",
        params: { x: "number", y: "number", z: "number", instancePath: "string", speedMultiplier: "number", datamodelType: "Client | Server" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool(
              "character_navigation",
              {
                studio_id: studioId, datamodel_type: args.datamodelType || "Client",
                x: args.x, y: args.y, z: args.z, instance_path: args.instancePath, speed_multiplier: args.speedMultiplier,
              },
              60_000
            )
          ),
      },
    },
  });
}
