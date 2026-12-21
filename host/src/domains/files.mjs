/** Domain 1: Files — Atomic UTF-8 I/O, microsecond backups, fast regex search, SHA-256 metadata, copy/move, and anti-Zip-Slip archives. */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import AdmZip from "adm-zip";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { validateSafePath, validateZipNoSlip } from "../security/index.mjs";

function makeBackupSync(targetPath) {
  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) return null;
  const bdir = path.join(path.dirname(targetPath), ".zulvako_backups");
  fs.mkdirSync(bdir, { recursive: true });
  const now = new Date();
  const stamp = `${now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${String(process.hrtime.bigint() % 1_000_000n).padStart(6, "0")}Z`;
  const bak = path.join(bdir, `${path.basename(targetPath)}.${stamp}.bak`);
  fs.copyFileSync(targetPath, bak);
  return bak;
}

function atomicWriteUtf8(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = path.join(path.dirname(targetPath), `.${path.basename(targetPath)}.${process.hrtime.bigint()}.tmp`);
  fs.writeFileSync(tmp, Buffer.from(content, "utf8"));
  fs.renameSync(tmp, targetPath);
}

function stripBom(str) {
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

function computeFileSha256(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function simpleUnifiedDiff(textA, textB, nameA, nameB) {
  const a = textA.split(/\r?\n/);
  const b = textB.split(/\r?\n/);
  if (textA === textB) return "";
  const lines = [`--- ${nameA}`, `+++ ${nameB}`];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (a[i] !== b[i]) {
      if (a[i] !== undefined) lines.push(`- L${i + 1}: ${a[i]}`);
      if (b[i] !== undefined) lines.push(`+ L${i + 1}: ${b[i]}`);
    }
  }
  return lines.join("\n");
}

export function createFilesDomain() {
  const dom = new DomainDefinition(
    "Files",
    "Gestión de archivos: lectura, escritura atómica UTF-8, parches con respaldo/rollback, búsqueda regex, hashes SHA-256, copia/movimiento y ZIP anti-Zip-Slip."
  );

  dom.register({
    name: "read_text",
    description: "Lee texto UTF-8 de forma segura con límite de caracteres.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      path: z.string().min(1),
      max_chars: z.number().int().min(100).max(2_000_000).default(200_000),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const text = stripBom(await fsp.readFile(p, "utf8"));
      const truncated = text.length > args.max_chars;
      return {
        path: p,
        size_bytes: (await fsp.stat(p)).size,
        truncated,
        content: truncated ? text.slice(0, args.max_chars) : text,
      };
    },
  });

  dom.register({
    name: "read_tail",
    description: "Lee las últimas N líneas de un archivo de texto.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      path: z.string().min(1),
      lines: z.number().int().min(1).max(5000).default(80),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const all = stripBom(await fsp.readFile(p, "utf8")).split(/\r?\n/);
      const tail = all.slice(-args.lines);
      return { path: p, total_lines: all.length, returned_lines: tail.length, content: tail.join("\n") };
    },
  });

  dom.register({
    name: "write_text",
    description: "Escribe un archivo de forma atómica en UTF-8 sin BOM con respaldo opcional.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      content: z.string(),
      create_backup: z.boolean().default(true),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path);
      const bak = args.create_backup ? makeBackupSync(p) : null;
      atomicWriteUtf8(p, args.content);
      return { path: p, bytes_written: fs.statSync(p).size, backup_path: bak };
    },
  });

  dom.register({
    name: "append_text",
    description: "Agrega contenido UTF-8 al final de un archivo.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      content: z.string(),
      create_backup: z.boolean().default(true),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path);
      const existing = fs.existsSync(p) ? stripBom(fs.readFileSync(p, "utf8")) : "";
      const bak = args.create_backup ? makeBackupSync(p) : null;
      atomicWriteUtf8(p, existing + args.content);
      return { path: p, bytes_total: fs.statSync(p).size, backup_path: bak };
    },
  });

  dom.register({
    name: "patch_atomic",
    description: "Reemplaza un bloque exacto de texto de forma atómica creando respaldo previo.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      target: z.string().min(1),
      replacement: z.string(),
      expected_occurrences: z.number().int().min(1).optional(),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const original = stripBom(fs.readFileSync(p, "utf8"));
      const count = original.split(args.target).length - 1;
      if (count === 0) {
        throw new ZulvakoError(ErrorCode.NOT_FOUND, "El bloque 'target' no se encontró en el archivo.");
      }
      if (args.expected_occurrences !== undefined && count !== args.expected_occurrences) {
        throw new ZulvakoError(
          ErrorCode.INVALID_ARGUMENT,
          `Se esperaban ${args.expected_occurrences} coincidencias pero se encontraron ${count}.`
        );
      }
      const bak = makeBackupSync(p);
      atomicWriteUtf8(p, original.split(args.target).join(args.replacement));
      return { path: p, replacements: count, backup_path: bak };
    },
  });

  dom.register({
    name: "list_backups",
    description: "Lista los respaldos automáticos (.bak) disponibles para un archivo.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ path: z.string().min(1) }).strict(),
    handler: async (args) => {
      const target = validateSafePath(args.path);
      const bdir = path.join(path.dirname(target), ".zulvako_backups");
      if (!fs.existsSync(bdir)) return { path: target, count: 0, backups: [] };
      const prefix = `${path.basename(target)}.`;
      const items = fs
        .readdirSync(bdir)
        .filter((f) => f.startsWith(prefix) && f.endsWith(".bak"))
        .sort()
        .reverse()
        .slice(0, 50)
        .map((f) => {
          const full = path.join(bdir, f);
          return { backup_path: full, size_bytes: fs.statSync(full).size };
        });
      return { path: target, count: items.length, backups: items };
    },
  });

  dom.register({
    name: "rollback_backup",
    description: "Restaura un archivo desde su respaldo .bak más reciente o indicado.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      backup_path: z.string().optional(),
    }).strict(),
    handler: async (args) => {
      const target = validateSafePath(args.path);
      let bak;
      if (args.backup_path) {
        bak = validateSafePath(args.backup_path, { mustExist: true });
      } else {
        const bdir = path.join(path.dirname(target), ".zulvako_backups");
        const prefix = `${path.basename(target)}.`;
        const candidates = fs.existsSync(bdir)
          ? fs.readdirSync(bdir).filter((f) => f.startsWith(prefix) && f.endsWith(".bak")).sort().reverse()
          : [];
        if (candidates.length === 0) {
          throw new ZulvakoError(ErrorCode.NOT_FOUND, `No existen respaldos para '${path.basename(target)}'.`);
        }
        bak = path.join(bdir, candidates[0]);
      }
      fs.copyFileSync(bak, target);
      return { restored: true, path: target, from_backup: bak };
    },
  });

  dom.register({
    name: "diff_files",
    description: "Compara dos archivos de texto y devuelve sus diferencias línea a línea.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      path_a: z.string().min(1),
      path_b: z.string().min(1),
    }).strict(),
    handler: async (args) => {
      const pa = validateSafePath(args.path_a, { mustExist: true });
      const pb = validateSafePath(args.path_b, { mustExist: true });
      const diff = simpleUnifiedDiff(fs.readFileSync(pa, "utf8"), fs.readFileSync(pb, "utf8"), pa, pb);
      return { identical: diff === "", diff };
    },
  });

  dom.register({
    name: "search_fast",
    description: "Búsqueda rápida regex en un árbol de directorios ignorando .git/node_modules/dist.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      directory: z.string().min(1),
      pattern: z.string().min(1),
      case_sensitive: z.boolean().default(false),
      max_matches: z.number().int().min(1).max(1000).default(100),
    }).strict(),
    handler: async (args) => {
      const root = validateSafePath(args.directory, { mustExist: true });
      const rx = new RegExp(args.pattern, args.case_sensitive ? "" : "i");
      const skip = new Set([".git", "node_modules", ".venv", "__pycache__", "dist", "build"]);
      const matches = [];

      function walk(dir) {
        if (matches.length >= args.max_matches) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (matches.length >= args.max_matches) return;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (!skip.has(entry.name)) walk(full);
          } else if (entry.isFile()) {
            try {
              const st = fs.statSync(full);
              if (st.size > 2 * 1024 * 1024) continue;
              const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
              for (let i = 0; i < lines.length; i++) {
                if (rx.test(lines[i])) {
                  matches.push({ file: full, line: i + 1, text: lines[i].slice(0, 300) });
                  if (matches.length >= args.max_matches) return;
                }
              }
            } catch {
              // skip binary/locked files
            }
          }
        }
      }
      walk(root);
      return { directory: root, matches_count: matches.length, truncated: matches.length >= args.max_matches, matches };
    },
  });

  dom.register({
    name: "directory_tree",
    description: "Lista la estructura de un directorio con profundidad máxima acotada.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      directory: z.string().min(1),
      max_depth: z.number().int().min(1).max(8).default(3),
      max_entries: z.number().int().min(10).max(2000).default(300),
    }).strict(),
    handler: async (args) => {
      const root = validateSafePath(args.directory, { mustExist: true });
      const skip = new Set([".git", "node_modules", ".venv", "__pycache__"]);
      const entries = [];
      function walk(dir, depth) {
        if (depth > args.max_depth || entries.length >= args.max_entries) return;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entries.length >= args.max_entries) return;
          if (skip.has(ent.name)) continue;
          const full = path.join(dir, ent.name);
          entries.push({ path: path.relative(root, full), type: ent.isDirectory() ? "dir" : "file" });
          if (ent.isDirectory()) walk(full, depth + 1);
        }
      }
      walk(root, 1);
      return { root, count: entries.length, entries };
    },
  });

  dom.register({
    name: "get_metadata",
    description: "Inspecciona metadatos, tamaño y hash SHA-256 de un archivo o carpeta.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ path: z.string().min(1) }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const st = fs.statSync(p);
      const sha256 = st.isFile() && st.size <= 100 * 1024 * 1024 ? computeFileSha256(p) : null;
      return {
        path: p,
        is_dir: st.isDirectory(),
        is_file: st.isFile(),
        size_bytes: st.size,
        sha256,
        modified_iso: st.mtime.toISOString(),
      };
    },
  });

  dom.register({
    name: "copy_path",
    description: "Copia un archivo o directorio dentro de rutas permitidas.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      source: z.string().min(1),
      destination: z.string().min(1),
      overwrite: z.boolean().default(false),
    }).strict(),
    handler: async (args) => {
      const src = validateSafePath(args.source, { mustExist: true });
      const dst = validateSafePath(args.destination);
      if (fs.existsSync(dst) && !args.overwrite) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `El destino ya existe (usa overwrite=true): '${dst}'.`);
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.cpSync(src, dst, { recursive: true, force: args.overwrite });
      return { copied: true, source: src, destination: dst };
    },
  });

  dom.register({
    name: "move_or_rename",
    description: "Mueve o renombra un archivo o directorio dentro de rutas permitidas.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      source: z.string().min(1),
      destination: z.string().min(1),
      overwrite: z.boolean().default(false),
    }).strict(),
    handler: async (args) => {
      const src = validateSafePath(args.source, { mustExist: true });
      const dst = validateSafePath(args.destination);
      if (fs.existsSync(dst) && !args.overwrite) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `El destino ya existe (usa overwrite=true): '${dst}'.`);
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(src, dst);
      return { moved: true, source: src, destination: dst };
    },
  });

  dom.register({
    name: "archive_create",
    description: "Comprime un archivo o carpeta en formato ZIP estándar.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      source: z.string().min(1),
      destination: z.string().min(1),
    }).strict(),
    handler: async (args) => {
      const src = validateSafePath(args.source, { mustExist: true });
      const dst = validateSafePath(args.destination);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const zip = new AdmZip();
      if (fs.statSync(src).isDirectory()) {
        zip.addLocalFolder(src);
      } else {
        zip.addLocalFile(src);
      }
      zip.writeZip(dst);
      return { archive: dst, files_packed: zip.getEntries().length, size_bytes: fs.statSync(dst).size };
    },
  });

  dom.register({
    name: "archive_extract",
    description: "Extrae un archivo ZIP tras validación estricta anti-Zip-Slip.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      source: z.string().min(1),
      destination: z.string().min(1),
    }).strict(),
    handler: async (args) => {
      const src = validateSafePath(args.source, { mustExist: true });
      const dst = validateSafePath(args.destination);
      const members = validateZipNoSlip(src, dst);
      fs.mkdirSync(dst, { recursive: true });
      const zip = new AdmZip(src);
      zip.extractAllTo(dst, true);
      return { destination: dst, extracted_files: members.length };
    },
  });

  dom.register({
    name: "delete_path",
    description: "Elimina permanentemente un archivo o directorio (requiere verificación humana según política).",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({
      path: z.string().min(1),
      recursive: z.boolean().default(false),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const parts = p.split(path.sep).filter(Boolean);
      if (parts.length <= 2) {
        throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "Prohibido eliminar directorios raíz o de primer nivel.");
      }
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        if (!args.recursive) {
          throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Usa recursive=true para eliminar un directorio.");
        }
        fs.rmSync(p, { recursive: true, force: true });
      } else {
        fs.unlinkSync(p);
      }
      return { deleted: true, path: p };
    },
  });

  return dom;
}
