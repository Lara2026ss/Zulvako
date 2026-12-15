---
name: academic-office-mastery
description: "Protocolo maestro oficial para investigación académica de alto rigor, estructuración conceptual y maquetación de documentos con calificación 10/10 en Microsoft Word, Excel, PowerPoint y PDF usando Zalvryx Host V2.3.0. Enseña a los agentes a no transcribir instrucciones de tareas, investigar con rigor popperiano y filosofía crítica, aplicar configuración milimétrica (márgenes en cm, columnas asimétricas, saltos unificados, tablas con anchos cm y fusión de celdas, WordArt sobrio, notas al pie, encabezados diferenciados), parcheo en streaming LIVE mediante AST en memoria (<0.35ms), previsualización Win32 HWND silenciosa y blindaje total contra mojibake y paletas de payaso."
risk: safe
source: zalvryx-host-core
version: "2.3.0"
date_added: "2026-11-10"
---

# Academic Office Mastery — Protocolo Oficial de Ingeniería Documental e Investigación 10/10

Este skill es la **directiva maestra e innegociable** para que cualquier agente inteligente investigue, sintetice, estructure, maquete y entregue documentos académicos, técnicos y ejecutivos con calificación perfecta (**10/10**) utilizando el ecosistema nativo **Zalvryx Host V2.3.0 (Dominio Documents — 144 Operaciones)**.

---

## 🏛️ Filosofía de Investigación y Estatuto Epistemológico

Todo documento generado por un agente debe regirse por el **racionalismo crítico de Karl Popper** y el rigor epistemológico innegociable:

1. **Prohibición Absoluta de Copiar/Transcribir Instrucciones de Prácticas:**
   - Queda estrictamente prohibido que el agente pegue o regurgite en el cuerpo del trabajo el texto del enunciado, la rúbrica del docente, las instrucciones de Classroom o listas de requisitos escolares.
   - El agente debe **deconstruir el objetivo pedagógico**: si el profesor solicita *"Investigar Ciberespacio, Ciudadanía digital, Ciberseguridad e IA ética"*, el documento debe contener **investigación enciclopédica profunda, tesis sustentada y evidencia fáctica**, NUNCA frases como *"A continuación se presentan los requisitos pedidos por el profesor"*.

2. **Doble Modalidad de Tareas:**
   - **Modalidad A (Prácticas Técnicas de Procesador de Textos):** El docente evalúa el dominio de funciones avanzadas de Microsoft Word (Portada Integral, Tabla de Contenidos automática, Drop Caps con tipografías y medidas específicas, columnas asimétricas `left`, marcas de agua atenuadas, estilos de imagen con bordes difuminados y pies de página seccionales). Se debe aplicar el 100% de los requisitos estéticos con precisión milimétrica usando los metadatos reales del alumno y grupo (`Lara Lozano Mauricio Leonardo`, grupo `2IV08`).
   - **Modalidad B (Investigación Académica y Ensayos Libres):** El docente evalúa profundidad conceptual y rigor analítico. Se exige investigación de 1,800 a 2,400 palabras (para 6 páginas), estructuración con normas APA 7ma edición, tablas comparativas de datos reales, citas con notas al pie (`insert_footnote`) y cero texto de relleno.

3. **Cero Alucinaciones y Cero Auto-Engaño:**
   - Prohibido asumir que un documento está concluido sin verificar físicamente su existencia, tamaño en bytes, integridad tipográfica y ausencia de corchetes vacíos (`[DOCUMENT TITLE]`).

---

## 🚫 Errores Críticos Prohibidos (Cero Tolerancia)

| Vicio o Error Crítico | Causa Raíz | Solución Obligatoria con Zalvryx Host V2.3.0 |
| :--- | :--- | :--- |
| **Priorizar PDF y evadir Word nativo.** | Pereza del agente o uso de librerías planas secundarias. | Mandatorio: Crear y estructurar el `.docx` nativo con `Documents.create`, `page_setup` y COM antes de exportar cualquier PDF. |
| **Pegar enunciados o rúbricas del profesor.** | Incapacidad de abstracción sintética. | Deconstruir los temas pedagógicos y redactar prosa académica original con vocabulario formal de nivel superior. |
| **Corchetes sin reemplazar (`[DOCUMENT TITLE]`).** | Plantillas predeterminadas de Word no limpiadas. | El `STYLE_UNRESOLVED_PLACEHOLDER` de Zalvryx bloquea el guardado si existen corchetes. Reemplazar todos los campos con metadatos reales. |
| **Corrupción de caracteres UTF-8 (mojibake).** | Decodificación inconsistente (`CapÃ­tulo`, `kilÃ³metros`). | El motor de Zalvryx ejecuta `sanitizeDocumentText` reparando secuencias multibyte corruptas antes de escribir al documento. |
| **Estilos caóticos / Paleta de payaso (Anti-Clown).** | Uso de colores discordantes (rojo chillón + verde brillante + rosa). | Se exige paleta monocromática o de acento sobrio (Azul Académico `#1E3A8A`, Pizarra `#334155`, Guinda IPN `#6B1D2F`). |
| **Páginas vacías o desbalanceadas.** | Falta de presupuesto de contenido (500 palabras en 6 páginas). | Presupuesto estricto: 350-500 palabras por página de desarrollo. |

---

## 🛠️ Catálogo Quirúrgico de Herramientas Zalvryx Documents (V2.3.0)

El dominio `Documents` expone 144 operaciones. Para documentos académicos de excelencia, el agente **DEBE** emplear las siguientes herramientas canónicas:

### 1. Configuración Milimétrica de Página (`page_setup`)
Configura márgenes exactos en centímetros, orientación y diferenciación de cabeceras/pies para la primera página y páginas pares/impares:
```json
{
  "operation": "page_setup",
  "path": "C:\\Ruta\\Documento.docx",
  "top_cm": 2.5,
  "bottom_cm": 2.5,
  "left_cm": 3.0,
  "right_cm": 3.0,
  "gutter_cm": 0.0,
  "orientation": "portrait",
  "differentFirstPage": true,
  "oddAndEvenPages": false
}
```

### 2. Saltos Unificados y Secciones (`insert_break`)
Permite insertar saltos de página, saltos de columna o saltos de sección (continua o página siguiente) de forma robusta e inequívoca:
* `breakType`: `"page"`, `"column"`, `"line"`, `"section_next_page"`, `"section_continuous"`, `"section_even_page"`, `"section_odd_page"`.
```json
{
  "operation": "insert_break",
  "path": "C:\\Ruta\\Documento.docx",
  "breakType": "section_continuous"
}
```

### 3. Columnas Asimétricas Preestablecidas (`set_columns`)
Aplica esquemas de columnas en la sección actual (`one`, `two`, `three`, `left`, `right`) con espaciado controlado en centímetros:
```json
{
  "operation": "set_columns",
  "path": "C:\\Ruta\\Documento.docx",
  "preset": "left",
  "spacing_cm": 1.25,
  "save": true
}
```

### 4. Tablas Milimétricas Estructuradas y Fusión (`insert_table` & `merge_table_cells`)
Crea tablas con anchos explícitos por columna en centímetros, encabezado sombreado y alineación vertical:
```json
{
  "operation": "insert_table",
  "path": "C:\\Ruta\\Documento.docx",
  "rows": 4,
  "cols": 3,
  "headers": ["Dimensión", "Métricas", "Marco Regulatorio"],
  "colWidthsCm": [4.0, 6.0, 5.0],
  "cellShading": "#F1F5F9",
  "verticalAlignment": "center",
  "save": true
}
```
*Para fusionar celdas (`merge_table_cells`):*
```json
{
  "operation": "merge_table_cells",
  "path": "C:\\Ruta\\Documento.docx",
  "tableIndex": 1,
  "merges": [
    { "startRow": 1, "startCol": 1, "endRow": 1, "endCol": 3 }
  ],
  "save": true
}
```

### 5. WordArt Académico Sobrio (`insert_wordart`)
Inserta títulos decorativos sobrios sin saturación visual infantil:
```json
{
  "operation": "insert_wordart",
  "path": "C:\\Ruta\\Documento.docx",
  "text": "EVALUACIÓN DE CIBERSEGURIDAD 2026",
  "fillColor": "#1E3A8A",
  "lineColor": "#0F172A",
  "shadowColor": "#94A3B8",
  "glowRadius": 3.0,
  "requiredByAssignment": true,
  "save": true
}
```

### 6. Notas al Pie y al Final del Documento (`insert_footnote` & `insert_endnote`)
Inserta referencias académicas normalizadas con numeración automática:
```json
{
  "operation": "insert_footnote",
  "path": "C:\\Ruta\\Documento.docx",
  "searchText": "inteligencia artificial generativa",
  "text": "Comisión Europea. Ley de Inteligencia Artificial (AI Act), Reglamento (UE) 2024/1689.",
  "save": true
}
```

### 7. Letras Capitales Tipográficas (`insert_drop_cap`)
Aplica letras capitales con selección de fuente (`Aparajita`, `Roboto Slab`, `Georgia`), líneas de caída y distancia en cm:
```json
{
  "operation": "insert_drop_cap",
  "path": "C:\\Ruta\\Documento.docx",
  "paragraphNumber": 5,
  "lines": 4,
  "position": "in_text",
  "fontName": "Aparajita",
  "distanceCm": 0.5,
  "save": true
}
```

### 8. Motor LIVE Buffer AST en Memoria (`live_apply_patch`)
Para ediciones en vivo o correcciones continuas sin abrir y cerrar destructivamente el archivo:
```json
{
  "operation": "live_apply_patch",
  "sessionId": "sesion_activa_word",
  "patch": {
    "type": "heading",
    "text": "3. Marco Regulatorio y Privacidad de Datos",
    "level": 1,
    "lineSpacing": 1.5,
    "color": "#1E293B"
  }
}
```

### 9. Captura Visual Silenciosa en Segundo Plano (`capture_window`)
Audita visualmente el resultado maquetado sin robar el foco de la pantalla del usuario:
```json
{
  "operation": "capture_window",
  "processName": "WINWORD",
  "outputPath": "C:\\Ruta\\inspeccion_pagina.png"
}
```

---

## 📐 Plantilla de Estructura: Investigación Académica Modelo (6 Páginas)

Cuando se solicite un trabajo de investigación (ej. *T2 Ciberespacio y Ciberseguridad*, CECyT 8 / IPN):

* **Página 1 (Portada Oficial):**
  - Encabezado institucional: INSTITUTO POLITÉCNICO NACIONAL / CECyT 8 "NARCISO BASSOLS".
  - Materia / Asignatura formal.
  - Título formal y subtítulo temático (sin corchetes).
  - Integrantes ordenados alfabéticamente por apellidos: `Lara Lozano Mauricio Leonardo`, etc.
  - Nombre del profesor, grupo (`2IV08`) y fecha de entrega formal.
  - Sin encabezados ni numeración visible en la portada (`differentFirstPage: true`).
* **Página 2 (Tabla de Contenido e Introducción):**
  - Tabla de Contenido generada automáticamente con vínculos a Título 1 y Título 2.
  - Justificación epistemológica e introducción general al tema de investigación.
* **Página 3 (Desarrollo Temático I: Servicios de Internet e Identidad Digital):**
  - Arquitectura de navegadores, motores de búsqueda, protocolos de correo y plataformas colaborativas.
  - Ciudadanía digital: soberanía de identidad, huella digital y derechos fundamentales en línea.
  - Letra capital elegante al inicio del capítulo y espaciado 1.5 líneas.
* **Página 4 (Desarrollo Temático II: Ciberseguridad y Protección de Datos):**
  - Criptografía moderna, modelos de amenazas (STRIDE), privacidad de la información y normativas (GDPR, Ley Federal de Protección de Datos Personales).
  - Tabla comparativa con anchos milimétricos (`insert_table`) resumiendo vectores de ataque y mecanismos de defensa.
* **Página 5 (Desarrollo Temático III: Inteligencia Artificial y Uso Ético):**
  - Modelos fundacionales, sesgos algorítmicos, transparencia, responsabilidad civil y gobernanza de la IA.
  - Citas con notas al pie académicas (`insert_footnote`).
* **Página 6 (Conclusiones Críticas y Referencias Bibliográficas):**
  - Síntesis analítica crítica (evaluación de perspectivas futuras y riesgos tecnológicos).
  - Referencias bibliográficas completas en formato APA 7ma edición con sangría francesa y orden alfabético.
  - Pie de página con numeración arábiga formal.

---

## 🎯 Protocolo de Verificación Final Antes de Entregar

- [ ] **Archivo Word Nativo Generado:** Existe el `.docx` oficial creado mediante el dominio Documents.
- [ ] **Cero Corchetes de Plantilla:** Se auditó el documento y no existe ningún corchete tipo `[DOCUMENT TITLE]` o `[Resumen]`.
- [ ] **Cero Transcripción de Instrucciones:** No se incluyeron textos de la rúbrica escolar en las secciones de investigación.
- [ ] **Márgenes y Tipografía Exactos:** Margen normal (2.5 cm vertical, 3.0 cm horizontal) o solicitado, Arial Nova 12 pt, interlineado 1.5.
- [ ] **Cero Mojibake:** Todos los caracteres acentuados y signos ortográficos están 100% limpios.
- [ ] **Paleta Visual Sobria:** Libre de estilos estridentes o multicolores no justificados.
- [ ] **Densidad de Contenido:** Presupuesto de 1,800 a 2,400 palabras respetado en su totalidad.
