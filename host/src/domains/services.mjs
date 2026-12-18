/**
 * Domain 14: Services — Direct integration with local desktop/academic services (PSeInt) (BARREL).
 * Preserves createServicesDomain() export while delegating implementation to ./services/*.
 */
import { DomainDefinition } from "../engine.mjs";
import { registerPseintBasicOps } from "./services/pseint-ops-basic.mjs";
import { registerPseintExecOps } from "./services/pseint-ops-exec.mjs";

export function createServicesDomain() {
  const dom = new DomainDefinition(
    "Services",
    "Conexión directa con servicios y aplicaciones locales (PSeInt: detección, plantillas, edición, validación real, ejecución CLI, exportación y capturas visuales)."
  );

  registerPseintBasicOps(dom);
  registerPseintExecOps(dom);

  return dom;
}
