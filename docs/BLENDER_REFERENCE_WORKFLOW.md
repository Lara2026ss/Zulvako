# Blender HD y referencias

Para edición incremental y comparación visual con agentes Gemini, consulta [Blender para agentes Gemini](GEMINI_BLENDER_ITERATION.md). Este documento describe también el flujo basado en especificaciones de piezas.


## Flujo recomendado

1. Usa `blender.referencePlan` con `reference_path` y `brief`. Revisa la miniatura, la silueta y la paleta. Las medidas de imagen son normalizadas y dependen de la separación del fondo.
2. Describe explícitamente pose, escala, cámara, materiales y detalles de cada pieza. Crea un objeto `spec` con `parts` para la operación `BlenderHD.hd_build`.
3. Revisa la vista previa 2x2 y compara las proporciones con la referencia. Ajusta las piezas en la especificación y vuelve a construir en una ruta nueva.
4. Usa `BlenderHD.measure_assembly` para revisar contactos declarados con `attach_to`. Sin relaciones declaradas no se comprueban contactos.
5. Usa `blender.renderFinal` con Cycles para el render final. El puntaje geométrico no mide por sí solo el parecido visual.

## Ejemplo de especificación

```json
{
  "name": "Forma orgánica",
  "brief": "Cuerpo azul con cresta curva",
  "reference_path": "C:/modelos/referencia.png",
  "lighting": "studio",
  "parts": [
    {
      "id": "body",
      "kind": "superellipsoid",
      "size": [0.4, 0.3, 0.4],
      "location": [0, 0, 0.2],
      "material": "matte_ceramic"
    },
    {
      "id": "crest",
      "kind": "organic_sweep",
      "points": [[0, 0, 0.34], [0, 0.04, 0.46], [0, 0.12, 0.52]],
      "radii": [[0.07, 0.06], [0.05, 0.04], [0.002, 0.002]],
      "material": "matte_ceramic",
      "attach_to": "body"
    }
  ]
}
```

Pasa la especificación en `spec`, una ruta nueva en `output_path` y opcionalmente `export_format` con `glb`, `fbx` u `obj`. Las coordenadas y tamaños se expresan en metros. `attach_to` declara un contacto para medirlo, pero no mueve ni emparenta automáticamente la pieza. Los puntos de un barrido son coordenadas locales si también se indica `location`.

Para una referencia sin piezas, `hd_build` devuelve `REFERENCE_REQUIRES_SPEC` con el análisis. Si se desea deliberadamente un relieve 2.5D, usa `reference_mode: "relief"`. El relieve conserva la imagen como textura y tiene una parte posterior plana. Una sola imagen no determina la profundidad ni las superficies ocultas.

## Control de calidad

- `superellipsoid` admite `size`, `exponent`, `taper`, `skew`, `segments`, `rings` y `subsurf_levels`.
- `organic_sweep` admite `points`, `radii`, `steps`, `sides` y `subsurf_levels`. Debe haber un par de radios positivos por punto.
- `target_dimensions_cm` en la especificación o en las opciones activa la comprobación global explícita con tolerancia de 2 cm por eje. Las dimensiones nominales de presets son orientativas.
- `max_gap_mm` controla la tolerancia de contacto. La medición usa superficies evaluadas y una aproximación por muestreo cuando no hay intersección.
- Conserva los modificadores y UV al refinar. Revisa el archivo de respaldo si se sobrescribe una salida existente.
- `visual_review_required` indica que la vista previa aún requiere inspección visual. Si falla la vista previa o la exportación, el resultado informa el error y conserva la ruta del .blend.

## Pruebas

Desde la raíz del repositorio ejecuta `node --test tests/blender-reference-quality.test.mjs`. Las pruebas de integración necesitan Blender instalado. Si no se detecta, configura `BLENDER_PATH`.

Para poses suspendidas, pasa `expected_min_z` en metros a `auditQuality`, `measureAssembly` o `hdBuild`. La auditoría compara la altura mínima con ese valor y conserva el criterio de suelo por defecto si se omite.
