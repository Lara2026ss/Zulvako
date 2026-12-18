/**
 * PSeInt AST Flowchart Parser.
 */
export function parsePseintFlowchartTree(sourceText) {
  const rawLines = sourceText
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, "").trim())
    .filter((l) => l.length > 0)
    .map((l) => l.replace(/;$/, "").trim());

  let idx = 0;
  function parseBlock(stopWords) {
    const nodes = [];
    while (idx < rawLines.length) {
      const line = rawLines[idx];
      const upper = line.toUpperCase();
      if (stopWords.some((sw) => upper === sw || upper.startsWith(sw + " ") || upper.startsWith(sw + ":"))) {
        break;
      }
      idx++;
      if (/^(ALGORITMO|PROCESO)\b/i.test(line)) {
        nodes.push({ type: "start", text: line.replace(/^(Algoritmo|Proceso)\s+/i, "") });
      } else if (/^(FINALGORITMO|FINPROCESO)\b/i.test(line)) {
        nodes.push({ type: "end", text: line });
      } else if (/^ESCRIBIR\b/i.test(line)) {
        nodes.push({ type: "output", text: line.replace(/^Escribir\s+/i, "") });
      } else if (/^LEER\b/i.test(line)) {
        nodes.push({ type: "input", text: line.replace(/^Leer\s+/i, "") });
      } else if (/^SI\b/i.test(line)) {
        const cond = line.replace(/^Si\s+/i, "").replace(/\s+Entonces$/i, "").trim();
        const thenBranch = parseBlock(["SINO", "FINSI"]);
        let elseBranch = [];
        if (idx < rawLines.length && /^SINO\b/i.test(rawLines[idx])) {
          idx++;
          elseBranch = parseBlock(["FINSI"]);
        }
        if (idx < rawLines.length && /^FINSI\b/i.test(rawLines[idx])) idx++;
        nodes.push({ type: "if", text: cond, thenBranch, elseBranch });
      } else if (/^SEGUN\b/i.test(line)) {
        const expr = line.replace(/^Segun\s+/i, "").replace(/\s+Hacer$/i, "").trim();
        const cases = [];
        while (idx < rawLines.length && !/^FINSEGUN\b/i.test(rawLines[idx])) {
          const cLine = rawLines[idx];
          const m = cLine.match(/^([^:]+):\s*(.*)$/);
          if (m) {
            idx++;
            const label = m[1].trim();
            const inlineStmt = m[2].trim();
            const body = [];
            if (inlineStmt) {
              if (/^ESCRIBIR\b/i.test(inlineStmt)) body.push({ type: "output", text: inlineStmt.replace(/^Escribir\s+/i, "") });
              else if (/^LEER\b/i.test(inlineStmt)) body.push({ type: "input", text: inlineStmt.replace(/^Leer\s+/i, "") });
              else body.push({ type: "process", text: inlineStmt });
            }
            const sub = parseBlock(["DE OTRO MODO", "FINSEGUN"]);
            cases.push({ label, body: body.concat(sub) });
          } else {
            idx++;
          }
        }
        if (idx < rawLines.length && /^FINSEGUN\b/i.test(rawLines[idx])) idx++;
        nodes.push({ type: "switch", text: expr, cases });
      } else if (/^(MIENTRAS|PARA)\b/i.test(line)) {
        const cond = line.replace(/\s+Hacer$/i, "").trim();
        const body = parseBlock(["FINMIENTRAS", "FINPARA"]);
        if (idx < rawLines.length && /^(FINMIENTRAS|FINPARA)\b/i.test(rawLines[idx])) idx++;
        nodes.push({ type: "loop", text: cond, body });
      } else if (/^REPETIR\b/i.test(line)) {
        const body = parseBlock(["HASTA QUE", "HASTA"]);
        let cond = "Hasta";
        if (idx < rawLines.length && /^HASTA\b/i.test(rawLines[idx])) {
          cond = rawLines[idx];
          idx++;
        }
        nodes.push({ type: "loop", text: cond, body });
      } else {
        nodes.push({ type: "process", text: line });
      }
    }
    return nodes;
  }

  return parseBlock([]);
}
