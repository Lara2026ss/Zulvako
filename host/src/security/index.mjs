export { redactData, redactString } from "./redactor.mjs";
export {
  validateSafePath,
  validateZipNoSlip,
  validateShellCommand,
  assessCriticalShellCommand,
  validateOutboundUrl,
  isPrivateOrReservedIp,
  buildSandboxedEnv,
} from "./guards.mjs";
export { LocalDpapiVault, defaultVaultDir } from "./vault.mjs";
export { TamperEvidentAuditLog } from "./audit.mjs";
export {
  SecurityProfile,
  getSecurityProfile,
  ApprovalMode,
  ApprovalPolicyManager,
  MODE_METADATA,
  GOVERNANCE_LOCKED_OPERATIONS,
  classifyShellCommandSafety,
} from "./approval-policy.mjs";
export { HumanVerificationGate, FORBIDDEN_SPOOF_KEYS } from "./human-gate.mjs";
