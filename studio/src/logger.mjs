/**
 * Minimal stderr-only logger so STDOUT stays 100% clean for MCP JSON-RPC frames.
 * Safe against circular references and BigInt values.
 */
import util from "node:util";

const DEBUG = process.env.ROBLOX_MCP_DEBUG === "1";

function safeSerialize(meta) {
  try {
    return JSON.stringify(meta, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  } catch {
    return util.inspect(meta, { depth: 4, breakLength: Infinity });
  }
}

function writeLog(level, message, meta) {
  const ts = new Date().toISOString();
  const suffix = meta !== undefined ? ` ${safeSerialize(meta)}` : "";
  process.stderr.write(`[${ts}] [${level}] ${message}${suffix}\n`);
}

export const logger = {
  info(msg, meta) {
    writeLog("INFO", msg, meta);
  },
  warn(msg, meta) {
    writeLog("WARN", msg, meta);
  },
  error(msg, meta) {
    writeLog("ERROR", msg, meta);
  },
  debug(msg, meta) {
    if (DEBUG) writeLog("DEBUG", msg, meta);
  },
};
