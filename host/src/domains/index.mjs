/** Canonical 15 Local Domains Registry for Zalvryx Host v4.0.0 (Node.js Native Engine). */

import { createCreativeDomain } from "./creative.mjs";
import { createDevDomain } from "./dev.mjs";
import { createDocumentsDomain } from "./documents.mjs";
import { createFilesDomain } from "./files.mjs";
import { createGuideDomain } from "./guide.mjs";
import { createHostsDomain } from "./hosts.mjs";
import { createLinkedInDomain } from "./linkedin.mjs";
import { createNetworkDomain } from "./network.mjs";
import { createOrbitDomain } from "./orbit.mjs";
import { createSecurityDomain } from "./security.mjs";
import { createServicesDomain } from "./services.mjs";
import { createShellDomain } from "./shell.mjs";
import { createShortcutsDomain } from "./shortcuts.mjs";
import { createSystemDomain } from "./system.mjs";
import { createWindowControlDomain } from "./window-control.mjs";
import { createWorkflowsDomain } from "./workflows.mjs";

export const CANONICAL_DOMAINS = [
  "Files",
  "Documents",
  "Shell",
  "System",
  "Network",
  "Hosts",
  "Dev",
  "Shortcuts",
  "Orbit",
  "Guide",
  "Security",
  "WindowControl",
  "Workflows",
  "Services",
  "Creative",
  "LinkedIn",
];

export function registerAllDomains(engine) {
  const factories = [
    createFilesDomain,
    createDocumentsDomain,
    createShellDomain,
    createSystemDomain,
    createNetworkDomain,
    createHostsDomain,
    createDevDomain,
    createShortcutsDomain,
    createOrbitDomain,
    createGuideDomain,
    createSecurityDomain,
    createWindowControlDomain,
    createWorkflowsDomain,
    createServicesDomain,
    createCreativeDomain,
    createLinkedInDomain,
  ];
  for (const factory of factories) {
    engine.registerDomain(factory());
  }
}
