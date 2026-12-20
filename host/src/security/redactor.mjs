/** Deterministic recursive secret redaction for inputs, outputs, errors, and audit logs. */

const SENSITIVE_KEY_EXACT = new Set([
  "auth", "authorization", "cookie", "cookies", "set-cookie",
  "password", "passwd", "passcode", "secret", "client_secret",
  "token", "access_token", "refresh_token", "id_token",
  "api_key", "apikey", "private_key", "privatekey",
  "credential", "credentials", "session_token", "session_secret",
  "otp", "totp", "mfa", "cvv", "cvc", "card_number", "cardnumber", "pin",
]);

const SAFE_METADATA_KEYS = new Set([
  "verification_code",
  "challenge_id",
  "tokens_count",
  "stored_secret_names",
]);

const SENSITIVE_KEY_SUBSTR =
  /(password|passwd|secret|token|cookie|credential|private_?key|api_?key|authorization|session_?(?:token|secret))/i;

const PATTERNS = [
  [/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer [REDACTED_AUTH_TOKEN]"],
  [/Basic\s+[A-Za-z0-9+/=]{8,}/gi, "Basic [REDACTED_CREDENTIALS]"],
  [/\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{12,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\brnd_[A-Za-z0-9]{12,}\b/g, "rnd_[REDACTED_RENDER_KEY]"],
  [/\bAIzaSy[A-Za-z0-9_\-]{20,}\b/g, "AIzaSy[REDACTED_GOOGLE_KEY]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "AKIA[REDACTED_AWS_KEY]"],
  [/\bsk-(?:proj-|ant-)?[A-Za-z0-9_\-]{16,}\b/g, "sk-[REDACTED_API_KEY]"],
  [/\b(?:xoxb|xoxp|xoxa|xoxr)-[A-Za-z0-9\-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{8,}\b/g, "[REDACTED_JWT]"],
  [/\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|mssql):\/\/[^/\s:@]+:[^@\s]+@[^\s'"]+/gi, "[REDACTED_DB_URI]"],
  [/(?:SID|SSID|HSID|session_id|PHPSESSID|connect\.sid|auth_token)=[A-Za-z0-9._\-]{6,}/gi, "cookie=[REDACTED_SESSION]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(password|passwd|token|secret|api_?key|authorization)\s*[:=]\s*(['"]?)[^\s,'";]{6,}\2/gi, "$1=[REDACTED]"],
];

export function redactString(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  let out = text;
  for (const [regex, replacement] of PATTERNS) {
    out = out.replace(regex, replacement);
  }
  return out;
}

export function redactData(value, maxDepth = 12, depth = 0) {
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number") {
    return value;
  }
  if (depth > maxDepth) return "[TRUNCATED_DEPTH]";
  if (typeof value === "string") return redactString(value);
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `<bytes len=${value.length}>`;
  if (Array.isArray(value)) {
    return value.map((item) => redactData(item, maxDepth, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const low = k.toLowerCase();
      if (SENSITIVE_KEY_EXACT.has(low) || (!SAFE_METADATA_KEYS.has(low) && SENSITIVE_KEY_SUBSTR.test(low))) {
        out[k] = "[REDACTED_BY_ZALVRYX_SECURITY]";
      } else {
        out[k] = redactData(v, maxDepth, depth + 1);
      }
    }
    return out;
  }
  return redactString(String(value));
}
