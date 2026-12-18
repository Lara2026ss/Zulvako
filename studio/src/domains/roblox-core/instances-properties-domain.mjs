/**
 * INSTANCES (19 ops) & PROPERTIES (14 ops) DOMAINS.
 */
import { withNativeStudio } from "./core-helpers.mjs";

export function registerInstancesAndPropertiesDomains(kernel) {
  kernel.registerDomain({
    name: "Instances",
    description: "Manipulación completa del árbol de instancias (DataModel): explorar, buscar, crear, clonar, agrupar, mover y eliminar.",
    operations: {
      get_tree: {
        description: "Devuelve el árbol jerárquico desde un path (default: game) con profundidad, límite y filtro de clase.",
        params: { path: "string", maxDepth: "number (default 3)", maxChildren: "number (default 100)", classFilter: "string" },
      },
      search: {
        description: "Busca instancias por nombre (substring o patrón Lua con plain=false) y/o clase.",
        params: { query: "string", root: "string", className: "string", plain: "boolean (default true)", limit: "number", caseSensitive: "boolean" },
      },
      find_by_class: {
        description: "Encuentra todas las instancias que heredan de (IsA) o coinciden exactamente con una clase.",
        params: { className: "string", root: "string", exact: "boolean", limit: "number" },
      },
      find_by_property: {
        description: "Encuentra instancias donde una propiedad coincida con un valor dado.",
        params: { property: "string", value: "any", root: "string", className: "string", limit: "number" },
      },
      inspect: {
        description: "Inspecciona a fondo una instancia: clase, ruta, propiedades clave, atributos, tags, hijos y código si es Script.",
        params: { path: "string", includeChildren: "boolean", includeSource: "boolean" },
      },
      create: {
        description: "Crea una nueva instancia de cualquier clase con propiedades, atributos, tags e hijos opcionales.",
        params: { className: "string", parent: "string", name: "string", properties: "object", attributes: "object", tags: "string[]", children: "array" },
      },
      create_batch: {
        description: "Crea múltiples instancias (incluso jerarquías anidadas) en una sola grabación atómica.",
        params: { parent: "string (default workspace)", items: "Array<{className, parent?, name, properties?, attributes?, tags?, children?}>" },
      },
      clone: {
        description: "Clona una instancia a un nuevo padre con nuevo nombre opcional.",
        params: { path: "string", newParent: "string", newName: "string", count: "number" },
      },
      delete: {
        description: "Elimina (Destroy) una instancia por ruta.",
        params: { path: "string" },
      },
      delete_batch: {
        description: "Elimina múltiples instancias en lote en 1 solo Undo.",
        params: { paths: "string[]" },
      },
      reparent: {
        description: "Mueve una instancia a otro padre.",
        params: { path: "string", newParent: "string" },
      },
      rename: {
        description: "Renombra una instancia.",
        params: { path: "string", newName: "string" },
      },
      group_as_model: {
        description: "Agrupa una lista de rutas de instancias dentro de un nuevo Model o Folder.",
        params: { paths: "string[]", name: "string", containerClass: "Model | Folder", parent: "string", primaryPart: "string" },
      },
      ungroup_model: {
        description: "Saca todos los hijos de un Model/Folder a su padre y elimina el contenedor.",
        params: { path: "string" },
      },
      get_descendants_summary: {
        description: "Resumen estadístico de descendientes bajo una ruta.",
        params: { path: "string" },
      },
      count_by_class: {
        description: "Cuenta cuántas instancias hay de cada ClassName bajo una ruta.",
        params: { path: "string" },
      },
      compare_instances: {
        description: "Compara clase, hijos, atributos, tags y propiedades comunes entre dos instancias.",
        params: { pathA: "string", pathB: "string" },
      },
      native_search_tree: {
        description: "Explora el árbol del DataModel vía motor C++ nativo de StudioMCP (soporta Edit, Server y Client durante Playtest).",
        params: { path: "string", instanceType: "string", keywords: "string", maxDepth: "number", headLimit: "number", datamodelType: "Edit | Server | Client" },
        local: ({ nativeStudio, args, sessionId, datamodelType }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("search_game_tree", {
              studio_id: studioId,
              datamodel_type: datamodelType || args.datamodelType || "Edit",
              path: args.path,
              instance_type: args.instanceType,
              keywords: args.keywords,
              max_depth: args.maxDepth,
              head_limit: args.headLimit,
            })
          ),
      },
      native_inspect: {
        description: "Inspecciona todas las propiedades C++ expuestas de una instancia vía motor nativo StudioMCP.",
        params: { path: "string" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("inspect_instance", { studio_id: studioId, path: args.path })
          ),
      },
    },
  });

  kernel.registerDomain({
    name: "Properties",
    description: "Lectura/escritura universal de propiedades tipadas (Vector3, CFrame, Color3, UDim2, Enum, Font, ColorSequence, NumberSequence, PhysicalProperties), Attributes y Tags.",
    operations: {
      get: {
        description: "Lee una o varias propiedades de una instancia.",
        params: { path: "string", properties: "string[] | string" },
      },
      set: {
        description: "Establece una propiedad en una instancia con conversión automática de tipos Roblox.",
        params: { path: "string", property: "string", value: "any" },
      },
      set_batch: {
        description: "Establece múltiples propiedades en una instancia de golpe.",
        params: { path: "string", properties: "Record<string, any>" },
      },
      bulk_set_property: {
        description: "Aplica una propiedad a múltiples instancias por ruta o por filtro (root + className).",
        params: { paths: "string[]", root: "string", className: "string", property: "string", value: "any" },
      },
      get_attributes: {
        description: "Lee todos los Attributes de una instancia.",
        params: { path: "string" },
      },
      set_attribute: {
        description: "Establece un Attribute en una instancia.",
        params: { path: "string", name: "string", value: "any" },
      },
      set_attributes_batch: {
        description: "Establece múltiples Attributes en una instancia.",
        params: { path: "string", attributes: "Record<string, any>" },
      },
      delete_attribute: {
        description: "Elimina un Attribute (lo fija en nil).",
        params: { path: "string", name: "string" },
      },
      get_tags: {
        description: "Obtiene los CollectionService tags de una instancia.",
        params: { path: "string" },
      },
      add_tag: {
        description: "Agrega uno o varios CollectionService tags a una instancia.",
        params: { path: "string", tag: "string", tags: "string[]" },
      },
      remove_tag: {
        description: "Quita un CollectionService tag de una instancia.",
        params: { path: "string", tag: "string" },
      },
      find_by_tag: {
        description: "Encuentra todas las instancias con un CollectionService tag.",
        params: { tag: "string" },
      },
      list_all_tags: {
        description: "Lista todos los tags existentes en el Place y cuántas instancias tiene cada uno.",
      },
      copy_properties: {
        description: "Copia una lista de propiedades de una instancia origen a una o varias destino.",
        params: { sourcePath: "string", targetPaths: "string[]", properties: "string[]" },
      },
    },
  });
}
