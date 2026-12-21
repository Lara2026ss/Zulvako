/** Domain 2: Documents — Native Node.js Word (.docx), Excel (.xlsx), PDF (pdf-lib) & CSV engine. */

import fs from "node:fs";
import path from "node:path";
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { z } from "zod";
import { RiskLevel } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { validateSafePath } from "../security/index.mjs";

export function createDocumentsDomain() {
  const dom = new DomainDefinition(
    "Documents",
    "Motor documental nativo en Node.js: Word (.docx), Excel (.xlsx), PDF (pdf-lib) y CSV sin dependencias de Office COM."
  );

  dom.register({
    name: "word_create",
    description: "Crea un documento Word (.docx) limpio con título, párrafos y tabla opcional.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      title: z.string().default(""),
      paragraphs: z.array(z.string()).default([]),
      table_headers: z.array(z.string()).optional(),
      table_rows: z.array(z.array(z.string())).optional(),
    }).strict(),
    handler: async (args) => {
      const target = validateSafePath(args.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const children = [];
      if (args.title) {
        children.push(new Paragraph({ text: args.title, heading: HeadingLevel.TITLE }));
      }
      for (const p of args.paragraphs) {
        children.push(new Paragraph({ children: [new TextRun(p)] }));
      }
      if (args.table_headers && args.table_headers.length > 0) {
        const rows = [
          new TableRow({
            children: args.table_headers.map((h) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: String(h), bold: true })] })] })),
          }),
          ...(args.table_rows || []).map(
            (r) =>
              new TableRow({
                children: args.table_headers.map((_, i) => new TableCell({ children: [new Paragraph(String(r[i] ?? ""))] })),
              })
          ),
        ];
        children.push(new Table({ rows }));
      }
      const doc = new Document({ sections: [{ children }] });
      const buf = await Packer.toBuffer(doc);
      fs.writeFileSync(target, buf);
      return { path: target, paragraphs: args.paragraphs.length, size_bytes: buf.length };
    },
  });

  dom.register({
    name: "word_read",
    description: "Extrae texto limpio de un archivo Word (.docx) mediante mammoth.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ path: z.string().min(1) }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const res = await mammoth.extractRawText({ path: p });
      const paragraphs = res.value.split(/\r?\n/).filter((l) => l.trim());
      return { path: p, paragraphs_count: paragraphs.length, text: res.value, paragraphs };
    },
  });

  dom.register({
    name: "excel_write",
    description: "Crea o actualiza un libro Excel (.xlsx) con filas matriciales y fórmulas.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      sheet_name: z.string().default("Datos"),
      rows: z.array(z.array(z.any())).default([]),
      formulas: z.record(z.string()).default({}),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const wb = new ExcelJS.Workbook();
      if (fs.existsSync(p)) {
        await wb.xlsx.readFile(p);
      }
      let ws = wb.getWorksheet(args.sheet_name);
      if (!ws) ws = wb.addWorksheet(args.sheet_name);
      for (const r of args.rows) {
        ws.addRow(r);
      }
      for (const [cellRef, formula] of Object.entries(args.formulas)) {
        ws.getCell(cellRef).value = { formula: formula.replace(/^=/, "") };
      }
      await wb.xlsx.writeFile(p);
      return { path: p, sheet: ws.name, rows_written: args.rows.length, formulas_set: Object.keys(args.formulas).length };
    },
  });

  dom.register({
    name: "excel_read",
    description: "Lee hojas y filas de un libro Excel (.xlsx).",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      path: z.string().min(1),
      sheet_name: z.string().optional(),
      max_rows: z.number().int().min(1).max(10000).default(500),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(p);
      const ws = args.sheet_name ? wb.getWorksheet(args.sheet_name) : wb.worksheets[0];
      const rows = [];
      if (ws) {
        ws.eachRow((row, rowNumber) => {
          if (rowNumber <= args.max_rows) {
            rows.push(row.values.slice(1));
          }
        });
      }
      return { path: p, sheets: wb.worksheets.map((s) => s.name), active_sheet: ws?.name || null, rows };
    },
  });

  dom.register({
    name: "pdf_create",
    description: "Crea un documento PDF vectorial multipágina nativo con pdf-lib.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      title: z.string().default(""),
      pages: z.array(z.string()).optional(),
      text: z.string().optional(),
      content: z.string().optional(),
      body: z.string().optional(),
      lines: z.array(z.string()).optional(),
      font_size: z.number().min(7).max(36).default(11),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const pdf = await PDFDocument.create();
      if (args.title) pdf.setTitle(args.title);
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

      const resolvedPages = Array.isArray(args.pages) && args.pages.length > 0
        ? args.pages
        : Array.isArray(args.lines) && args.lines.length > 0
          ? [args.lines.join("\n")]
          : [String(args.text ?? args.content ?? args.body ?? "")];

      for (let i = 0; i < resolvedPages.length; i++) {
        const page = pdf.addPage([595.28, 841.89]);
        let y = 790;
        if (i === 0 && args.title) {
          page.drawText(args.title, { x: 50, y, size: args.font_size + 5, font: bold, color: rgb(0.05, 0.1, 0.2) });
          y -= (args.font_size + 5) * 2;
        }
        const lines = String(resolvedPages[i] || "").split(/\r?\n/);
        for (const ln of lines) {
          if (y < 50) break;
          page.drawText(ln.slice(0, 110), { x: 50, y, size: args.font_size, font, color: rgb(0.1, 0.1, 0.1) });
          y -= args.font_size * 1.45;
        }
      }
      const bytes = await pdf.save();
      fs.writeFileSync(p, bytes);
      return { path: p, pages: pdf.getPageCount(), size_bytes: bytes.length };
    },
  });

  dom.register({
    name: "pdf_read",
    description: "Inspecciona número de páginas y metadatos de un archivo PDF.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ path: z.string().min(1) }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: true });
      const pdf = await PDFDocument.load(fs.readFileSync(p), { ignoreEncryption: true });
      return {
        path: p,
        page_count: pdf.getPageCount(),
        metadata: {
          title: pdf.getTitle() || "",
          author: pdf.getAuthor() || "",
          subject: pdf.getSubject() || "",
          creator: pdf.getCreator() || "",
        },
      };
    },
  });

  dom.register({
    name: "pdf_merge",
    description: "Combina múltiples archivos PDF en uno solo.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      sources: z.array(z.string().min(1)).min(2),
      destination: z.string().min(1),
    }).strict(),
    handler: async (args) => {
      const dst = validateSafePath(args.destination);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const merged = await PDFDocument.create();
      for (const s of args.sources) {
        const sp = validateSafePath(s, { mustExist: true });
        const srcDoc = await PDFDocument.load(fs.readFileSync(sp));
        const copied = await merged.copyPages(srcDoc, srcDoc.getPageIndices());
        for (const pg of copied) merged.addPage(pg);
      }
      const out = await merged.save();
      fs.writeFileSync(dst, out);
      return { destination: dst, total_pages: merged.getPageCount(), size_bytes: out.length };
    },
  });

  dom.register({
    name: "csv_read_write",
    description: "Lee o escribe archivos CSV en UTF-8.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      path: z.string().min(1),
      rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).optional(),
      mode: z.enum(["read", "write"]).optional(),
    }).strict(),
    handler: async (args) => {
      const p = validateSafePath(args.path, { mustExist: args.rows === undefined });
      if (args.rows !== undefined) {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const csvText = args.rows
          .map((r) =>
            r
              .map((cell) => {
                let s = String(cell ?? "");
                if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
                return `"${s.replace(/"/g, '""')}"`;
              })
              .join(",")
          )
          .join("\n") + "\n";
        fs.writeFileSync(p, csvText, "utf8");
        return { path: p, written_rows: args.rows.length };
      }
      const raw = fs.readFileSync(p, "utf8").split(/\r?\n/).filter((l) => l.trim());
      const rows = raw.slice(0, 500).map((ln) => ln.split(",").map((c) => c.replace(/^"|"$/g, "").replace(/""/g, '"')));
      return { path: p, rows_count: raw.length, rows };
    },
  });

  return dom;
}
