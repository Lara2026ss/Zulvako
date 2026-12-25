# Blender para agentes Gemini

## Ciclo de trabajo

1. Busca `blender modelEdit modelInfo` con `include_dts: true`. Consulta `blender.modelOps()` para ver las operaciones.
2. Define escala, orientación, silueta, piezas principales y materiales a partir del encargo. Para una ciudad, construye un edificio modular y usa duplicados enlazados para repetirlo.
3. Crea la versión inicial con `blender.modelEdit`. Omite `model_path` para comenzar una escena. Usa una ruta nueva en `output_path`.
4. Examina la hoja de cuatro vistas devuelta en `_mcp_images`. Revisa silueta, proporciones, uniones, materiales e iluminación. Para una escena grande usa `preview_object_names` para enfocar una parte.
5. Consulta `blender.modelInfo` sobre la versión guardada. Su opción `geometry` devuelve índices y coordenadas locales de vértices, aristas o caras.
6. Crea otra versión indicando el archivo anterior en `model_path` y una ruta nueva en `output_path`. Corrige los defectos visibles mediante selección, extrusión, subdivisión, suavizado, deformación, modificadores y materiales.
7. Repite la revisión. Mantén versiones que funcionen. Una operación fallida impide guardar esa nueva versión y conserva el archivo de origen.
8. Para animar, añade `keyframe` y `timeline`. Define cámara y luces con `create` y `active_camera`. Cuando la escena esté lista, usa `blender.renderFinal` o `blender.export`.

## Ejemplo de casa modular

En `execute`, las llamadas pueden agruparse. Inspecciona la imagen de cada versión antes de decidir la siguiente.

```js
const base = await blender.modelEdit({
  output_path: "C:/modelos/casa_v01.blend",
  operations: [
    {op:"create",kind:"box",name:"Casa",size:[8,6,3],location:[0,0,1.5]},
    {op:"add_modifier",object:"Casa",type:"BEVEL",settings:{width:.08,segments:3}},
    {op:"material",name:"Yeso",color:[.72,.63,.48],roughness:.82,grain:true,grain_distance:.002},
    {op:"assign_material",object:"Casa",material:"Yeso"},
    {op:"create",kind:"box",name:"Marco",size:[1.5,.16,1.4],location:[-2,-3,1.7]},
    {op:"add_modifier",object:"Marco",type:"BEVEL",settings:{width:.04,segments:3}},
    {op:"duplicate",object:"Marco",name:"Marco2",linked:true,location:[2,-3,1.7]},
    {op:"collection",name:"Casa exterior",objects:["Casa","Marco","Marco2"]}
  ]
});
return base;
```

El volumen de la casa es una base. En versiones siguientes, crea el techo con una malla de vértices y caras, añade aberturas mediante `BOOLEAN`, cristales, marcos, alféizares, puertas, juntas y detalles a escala. Para repetir edificios, usa `duplicate` con `linked:true`, cambia posiciones y organiza por colecciones.

```js
const info = await blender.modelInfo({
  model_path:"C:/modelos/casa_v01.blend",
  geometry:{object:"Casa",domain:"FACE",start:0,limit:50}
});
return info;
```

## Selección y edición

Las selecciones usan coordenadas locales de la malla. Se pueden combinar `indices`, `bounds`, `normal` y `min_dot`. Los índices pueden cambiar después de una operación topológica. Inspecciona de nuevo cuando necesites índices exactos.

```js
return await blender.modelEdit({
  model_path:"C:/modelos/casa_v01.blend",
  output_path:"C:/modelos/casa_v02.blend",
  operations:[
    {op:"duplicate",object:"Marco",name:"MarcoDetalle",location:[0,-3,1.7]},
    {op:"add_modifier",object:"MarcoDetalle",type:"SUBSURF",settings:{levels:1}}
  ]
});
```

`set_vertices` modifica coordenadas locales exactas. `subdivide` añade geometría a la selección. `extrude`, `inset`, `bevel`, `smooth`, `taper` y `proportional` permiten cambiar la forma. Prefiere modificadores no destructivos para ajustes que deban seguir editables. Una malla con shape keys rechaza cambios topológicos.

## Referencias

`blender.referencePlan` describe la imagen. `blender.referenceSculpt` con `mode:"rounded_volume"` crea una forma redondeada a partir del contorno, con textura frontal y reverso estimado. Con `mode:"visual_hull"`, proporciona `views:{front:...,right:...}` y dimensiones `width_m,depth_m,height_m`. Las vistas deben ser ortográficas, centradas, con el mismo encuadre vertical y escala. Se admiten `back` y `left`. Para capturas con interfaz, recorta mediante `crop:[izquierda,arriba,derecha,abajo]` en píxeles. Cada vista puede ser `{path,crop}`.

`blender.referenceCompare` renderiza una vista ortográfica elegida con `view` y devuelve un panel, IoU de silueta y error de aspecto. Alinea los límites de ambas siluetas antes de comparar. La métrica no verifica identidad, textura, profundidad ni superficies ocultas. Revisa el panel y otras vistas. `hdBuild` con referencia de imagen ejecuta esta comprobación por defecto y detiene la exportación si no pasa. Usa `reference_view`, `reference_crop`, `reference_min_iou` y `max_aspect_error` cuando corresponda. `reference_check:false` desactiva la comprobación explícitamente.

## Animación y acabado

```js
return await blender.modelEdit({
  model_path:"C:/modelos/casa_v02.blend",
  output_path:"C:/modelos/casa_v03.blend",
  operations:[
    {op:"create",kind:"camera",name:"Camara",location:[12,-16,10],look_at:[0,0,1.5],lens_mm:45},
    {op:"active_camera",object:"Camara"},
    {op:"create",kind:"area_light",name:"Luz",location:[2,-5,8],look_at:[0,0,1],energy:1500,size:5},
    {op:"keyframe",object:"Camara",frame:1,location:[12,-16,10],look_at:[0,0,1.5]},
    {op:"keyframe",object:"Camara",frame:60,location:[-10,-14,8],look_at:[0,0,1.5],interpolation:"BEZIER"},
    {op:"timeline",start:1,end:60,frame:1}
  ]
});
```

La hoja de vistas usa iluminación propia para inspeccionar la geometría. Revisa también el render con las luces y cámara de la escena. El modelo se conserva en el archivo .blend con sus modificadores, materiales y acciones.
