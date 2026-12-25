#!/usr/bin/env node
/**
 * SAKIRO v2.0.0 - SKILL CATALOG VALIDATOR (ratchet-style)
 * Validates repository skills (skills/<name>/SKILL.md) and optionally checks global Antigravity skills read-only.
 * Rules for repo skills:
 * - Valid YAML frontmatter with `name` (^[a-z0-9][a-z0-9-]*$, <= 64 chars, matches folder name)
 * - `description` present and <= 900 chars
 * - Body <= 300 lines, non-empty, no duplicate names
 * - No em/en dashes (U+2014 / U+2013)
 * - No local user paths (C:\Users\... / C:/Users/...)
 * - No UTF-8 mojibake sequences
 * - No legacy `Zalvryx` brand string
 * - No duplicate legacy `host/skills/` directory
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_SKILLS_DIR = path.join(ROOT, "skills");
const GLOBAL_SKILLS_DIR = path.join(os.homedir(), ".gemini", "config", "skills");

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const USER_PATH_RE = /C:[\\/]+Users[\\/]+/i;
const LONG_DASH_RE = /[\u2014\u2013]/;
const MOJIBAKE_RE = /\ufffd|Ã¡|Ã©|Ã­|Ã³|Ãº|Ã±|â€”|â€“|ï¿½/;
const LEGACY_BRAND_RE = /\bzalvryx\b/i;

function parseFrontmatter(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  const rawYaml = m[1];
  const body = m[2];
  const data = {};
  const lines = rawYaml.split(/\r?\n/);
  let currentKey = null;
  for (const line of lines) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv && !line.startsWith("  ")) {
      currentKey = kv[1];
      let val = kv[2].trim();
      if (val === ">-" || val === ">" || val === "|-" || val === "|") {
        data[currentKey] = "";
      } else {
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        data[currentKey] = val;
      }
    } else if (currentKey && (line.startsWith("  ") || line.startsWith("\t"))) {
      data[currentKey] = (data[currentKey] ? `${data[currentKey]} ` : "") + line.trim();
    }
  }
  return { data, body };
}

function scanSkillsDir(baseDir, scope) {
  const results = [];
  if (!fs.existsSync(baseDir)) return results;
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillPath = path.join(baseDir, entry.name, "SKILL.md");
    if (!fs.existsSync(skillPath)) continue;
    const content = fs.readFileSync(skillPath, "utf8");
    const lines = content.split(/\r?\n/).length;
    const fm = parseFrontmatter(content);
    const metaChars = fm ? (String(fm.data.name || "").length + String(fm.data.description || "").length) : 0;
    results.push({
      scope,
      dir: entry.name,
      path: path.relative(ROOT, skillPath),
      lines,
      chars: content.length,
      metaChars,
      frontmatter: fm,
      content,
    });
  }
  return results;
}

function validateRepoSkills(skills) {
  const issues = [];
  const names = new Set();
  for (const sk of skills) {
    if (!sk.content.trim()) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "empty_skill" });
      continue;
    }
    if (!sk.frontmatter) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "missing_frontmatter" });
      continue;
    }
    const name = String(sk.frontmatter.data.name || "").trim();
    const desc = String(sk.frontmatter.data.description || "").trim();
    if (!name || name.length > 64 || !NAME_RE.test(name)) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "invalid_name", value: name });
    }
    if (name && name !== sk.dir) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "name_dir_mismatch", name, dir_name: sk.dir });
    }
    if (names.has(name)) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "duplicate_name", value: name });
    }
    names.add(name);
    if (!desc || desc.length > 900) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "invalid_description_length", length: desc.length });
    }
    if (sk.lines > 300) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "exceeds_max_lines", lines: sk.lines });
    }
    if (LONG_DASH_RE.test(sk.content)) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "contains_long_dash" });
    }
    if (USER_PATH_RE.test(sk.content)) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "contains_local_user_path" });
    }
    const mojibakeMatch = sk.content.match(MOJIBAKE_RE);
    if (mojibakeMatch) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "contains_mojibake", sample: mojibakeMatch[0] });
    }
    if (LEGACY_BRAND_RE.test(sk.content)) {
      issues.push({ scope: sk.scope, dir: sk.dir, code: "contains_legacy_zalvryx" });
    }
  }
  return issues;
}

function validateGlobalReadOnly(globalDir) {
  const globalSkills = scanSkillsDir(globalDir, "global");
  const globalIssues = [];
  const seen = new Set();
  for (const sk of globalSkills) {
    const nm = String(sk.frontmatter?.data?.name || "").trim();
    if (!sk.frontmatter || !nm) {
      globalIssues.push({ dir: sk.dir, code: "missing_frontmatter_or_name" });
    } else {
      if (nm !== sk.dir) {
        globalIssues.push({ dir: sk.dir, code: "name_dir_mismatch", name: nm, dir_name: sk.dir });
      }
      if (seen.has(nm)) {
        globalIssues.push({ dir: sk.dir, code: "duplicate_global_name", value: nm });
      }
      seen.add(nm);
    }
    const mojibakeMatch = sk.content.match(MOJIBAKE_RE);
    if (mojibakeMatch) {
      globalIssues.push({ dir: sk.dir, code: "contains_mojibake", sample: mojibakeMatch[0] });
    }
  }
  return {
    count: globalSkills.length,
    total_chars: globalSkills.reduce((a, s) => a + s.chars, 0),
    meta_chars: globalSkills.reduce((a, s) => a + s.metaChars, 0),
    issues: globalIssues,
  };
}

function main() {
  const jsonMode = process.argv.includes("--json");
  const checkGlobal = process.argv.includes("--include-global");

  const repoSkills = scanSkillsDir(REPO_SKILLS_DIR, "repo");
  const issues = validateRepoSkills(repoSkills);

  // Check for legacy duplicate host/skills directory
  const hostSkillsDir = path.join(ROOT, "host", "skills");
  if (fs.existsSync(hostSkillsDir)) {
    const legacy = scanSkillsDir(hostSkillsDir, "host_legacy");
    if (legacy.length > 0) {
      issues.push({ scope: "repo", dir: "host/skills", code: "legacy_duplicate_skills_present", count: legacy.length });
    }
  }

  let globalSummary = null;
  if (checkGlobal && fs.existsSync(GLOBAL_SKILLS_DIR)) {
    globalSummary = validateGlobalReadOnly(GLOBAL_SKILLS_DIR);
  }

  const report = {
    ok: issues.length === 0,
    repo: {
      count: repoSkills.length,
      total_lines: repoSkills.reduce((a, s) => a + s.lines, 0),
      total_chars: repoSkills.reduce((a, s) => a + s.chars, 0),
      meta_chars: repoSkills.reduce((a, s) => a + s.metaChars, 0),
      skills: repoSkills.map((s) => ({
        name: s.frontmatter?.data?.name || s.dir,
        lines: s.lines,
        chars: s.chars,
        meta_chars: s.metaChars,
      })),
    },
    ...(globalSummary ? { global: globalSummary } : {}),
    issues_count: issues.length,
    issues,
  };

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[validate-skills] repo=${report.repo.count} skills (${report.repo.total_lines} lines, ${report.repo.meta_chars} meta chars), issues=${report.issues_count}`);
    if (globalSummary) {
      console.log(`[validate-skills] global=${globalSummary.count} skills (${globalSummary.meta_chars} meta chars), issues=${globalSummary.issues.length}`);
      for (const gi of globalSummary.issues) {
        console.log(`  [global] ${JSON.stringify(gi)}`);
      }
    }
    for (const iss of issues) {
      console.error(`  - ${JSON.stringify(iss)}`);
    }
  }
  if (issues.length > 0) process.exit(1);
}

main();
