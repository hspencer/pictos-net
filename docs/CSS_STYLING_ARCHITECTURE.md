# CSS Styling Architecture — SVG Editor

Documento técnico que describe el modelo de dos niveles para la gestión de estilos en el Editor SVG.

Última actualización: 2026-12-10

## Regla central

**Cero atributos de presentación inline.** Ningún elemento SVG puede llevar `fill`, `stroke`, `stroke-width`, `opacity` ni `style` como atributos del elemento. Todo estilo vive en el bloque `<style>` del propio SVG.

## Framework atómico

Desde el 10 de diciembre de 2026 todas las librerías usan un mismo framework de clases atómicas, al estilo de Tailwind (`services/svgFramework.ts`). Cada clase fija una sola dimensión:

| Dimensión | Clases |
|---|---|
| Relleno | `fill-{color}`, `fill-{color}-dark`, `fill-none` |
| Color del trazo | `stroke-{color}`, `stroke-{color}-dark`, `stroke-none` |
| Grosor | `stroke-1`, `stroke-2`, `stroke-3`, `stroke-5` (pt) |
| Estilo de línea | `stroke-solid`, `stroke-dashed`, `stroke-dotted` |
| Grosor fijo | `stroke-fixed` (`vector-effect: non-scaling-stroke`: el trazo no escala con el dibujo) |
| Brillo | `glow-sky`, `glow-amber`, `glow-red`, `glow-green` |
| Opacidad | `opacity-75`, `opacity-50`, `opacity-35`, `opacity-25` |
| Sombra | `shadow` |
| Animación | `anim-*`, con los gestos direccionales en ocho direcciones (`anim-gesture-r`, `-l`, `-u`, `-d`, `-ur`, `-ul`, `-dr`, `-dl`: avanzan y se desvanecen) |

La paleta (`PALETTE`) es compartida por relleno y trazo; cada color tiene su tono oscuro (`red` y `red-dark`). Elegir una clase reemplaza la anterior de su dimensión (`applyClass`); `stroke-none` quita todo el trazo.

El SVG certificado embebe solo las reglas de las clases que usa, y es la fuente de verdad: la fila lo muestra tal cual, sin reemplazar su `<style>`. Las librerías ya no tienen paleta propia (`svgStyleDefs`, `svgKeyframes` y `svgStyles` se eliminan al cargar una configuración) ni editor de estilos.

Las clases compuestas del modelo anterior (`.k`, `.main`, `.red`, `.dashed`…) tienen una equivalencia exacta en clases atómicas (`LEGACY_CLASSES`): `.k` es `fill-black stroke-white stroke-3 stroke-fixed`. Un SVG con clases viejas se traduce al abrirlo en el editor (`translateLegacyClasses` en `loadSVG`) y queda en el framework nuevo al guardar.

### Selector de estilo

"Aplicar clase" abre el selector (`components/SVGEditor/StylePickerModal.tsx`):

- Arriba, la frase del estilo del elemento: relleno, trazo (color, grosor, estilo, fijo), efectos y animación. Cada parte lleva a su pestaña.
- Pestañas Relleno, Trazo, Efectos y Animación. Trazo tiene tres horizontes (Grosor, Estilo, Color), cada uno con "Sin trazo"; Grosor tiene la casilla de grosor fijo.
- Con varios elementos seleccionados, la elección se aplica a todos en un solo paso de deshacer (`applyFrameworkClass`).

## Los dos niveles

El bloque `<style>` tiene dos secciones ordenadas:

```xml
<style>
  /* Nivel 1 — Reglas de librería (generadas automáticamente) */
  svg .fill-black { fill: #1a1a1a; }
  svg .fill-red   { fill: #ef4444; }

  /* --- local overrides --- */

  /* Nivel 2 — Overrides locales por elemento (editados por el usuario) */
  #el-abc123.fill-red { fill: #FF6600; }
</style>
```

### Nivel 1: Reglas de librería

- Selector de clase pura: `.nombre-clase { ... }`
- Generadas por `applyUsedStylesToSvg()` en `stores/svgEditorStore.ts`
- Solo incluyen las clases realmente usadas en el documento (garbage collection automático)
- No se editan directamente; se gestionan a través de la acción `citeClass` / `unciteClass`

### Nivel 2: Overrides locales

- Selector compuesto: `#element-id.nombre-clase { ... }`
- Especificidad `(1,1,0)` — siempre supera al nivel 1 `(0,1,0)` sin necesidad de `!important`
- Escritos por `setOverrideRule()` en `utils/styleUtils.ts`
- Leídos y parseados por `parseOverrideRules()` en `utils/styleUtils.ts`
- El id puede llevar acentos (`#mamá-1.main`): los ids de las formas derivan de los nombres de las entidades

### Reglas preservadas

Hay reglas que no son de librería ni overrides y que la reconstrucción del `<style>` conserva tal cual (`extractPreservedRules()` en `utils/styleUtils.ts`):

- **Colores por forma** que escribe ESTRUCTURAR, `#mamá-1 { fill: #505052; }`: el color exacto de cada región o path original. Siguen al elemento si se renombra.
- **Estilo de foco de accesibilidad**, `g[role="group"]:focus { … }`.

Hasta el 30 de octubre de 2026 el editor las descartaba al cargar un SVG estructurado, así que guardar una edición recoloreaba el pictograma con los colores genéricos de la paleta.

## Origen del `<style>` en ESTRUCTURAR

El SVG estructurado nace con este modelo ya aplicado (`services/svgStructureService.ts`):

1. El modelo de visión razona con roles de color nombrados como las clases viejas (`generateStylesheet` devuelve `legacyPaletteCss()`: `k`, `f`, `accent`…), y el ensamblaje los acota al color medido de cada forma.
2. `withFrameworkCss()` traduce esas clases a atómicas y `buildFilteredCSS()` conserva solo las reglas del framework que el documento usa, los keyframes que esas reglas animan y, siempre, la regla `g[role="group"]:focus`.
3. Se agregan los colores por forma, `#id { fill: … }` bajo el comentario `/* Original path fills */`, para cada path cuyo color no venga ya de una clase, y las reglas propias del SVG de entrada bajo `/* User-defined styles */`.

El modelo de visión solo asigna clases de la paleta por grupo; el prompt le prohíbe colores inline. La geometría y los colores exactos los pone el ensamblaje local.

## Ciclo de vida completo

```mermaid
stateDiagram-v2
    [*] --> Libre: elemento sin clase
    Libre --> Citado: citeClass()
    Citado --> Modificado: setLocalOverride()
    Modificado --> Citado: restoreClassToLibrary()
    Citado --> Libre: unciteClass()
    Modificado --> Libre: unciteClass()
```

### CITAR (`citeClass`)

1. Agrega `className` al atributo `class` del elemento
2. Llama a `applyUsedStylesToSvg()` — la clase aparece en el bloque `<style>` nivel 1
3. Elimina cualquier atributo inline residual del elemento
4. Sincroniza `overrideMap` en el store

### INSTANCIAR

Ocurre automáticamente dentro de `applyUsedStylesToSvg()`. Si la clase ya existe en la librería (`styleDefinitions`), su regla CSS se copia al `<style>` del SVG. Si la clase no está en la librería, no se instancia (el selector queda vacío o ausente).

### MODIFICAR (`setLocalOverride`)

1. Llama a `setOverrideRule(svgDocument, elementId, className, declarations)` en `styleUtils.ts`
2. Parsea el `<style>` actual con `parseOverrideRules()`
3. Fusiona las declaraciones en el mapa de overrides
4. Reconstruye el `<style>` con `rebuildStyleBlock()`: nivel 1 intacto + nivel 2 actualizado
5. Sincroniza `overrideMap` en el store

### DESCITAR (`unciteClass`)

1. Elimina `className` del atributo `class` del elemento
2. Llama a `removeOverrideRule()` — borra el override `#id.class` si existe
3. Llama a `applyUsedStylesToSvg()` — si ningún elemento usa ya la clase, su regla de nivel 1 desaparece (garbage collection)
4. Sincroniza `overrideMap` en el store

### RECOLECTAR (Garbage Collection)

Se ejecuta automáticamente en cada llamada a `applyUsedStylesToSvg()`:

1. `citedClassNames()` (`utils/styleUtils.ts`) — escanea todos los atributos `class` del documento
2. `styleIsCited()` — filtra `styleDefinitions` a solo las clases en uso
3. Solo las clases en uso se regeneran en el bloque `<style>` nivel 1

## Reglas del SVG al abrirlo

Al abrir un SVG estructurado, las reglas de clase que trae su `<style>` mandan para sus clases (`mergeStyles` en `stores/svgEditorStore.ts`): el pictograma se ve en el editor igual que en la fila. Una clase propia que no es del framework se conserva y aparece en la frase del estilo, donde se puede quitar.

`parseCssToStyleDefinitions()` lee los selectores en la forma `svg .clase` que escribe `generateCssString()`.

### Colores propios de cada forma

Las reglas `#id { fill: … }` que escribe ESTRUCTURAR pesan más que cualquier clase. El panel las muestra como "Color propio de la forma" con un botón para quitarlas; citar una clase en esa forma también las quita, porque de lo contrario la clase no se vería. "Limpiar estilos inline" quita del elemento y de todo lo que contiene los atributos de presentación, las reglas `from-inline` y estos colores. Una forma sin clase dentro de un grupo con clase muestra en el panel que hereda la clase del grupo y permite seleccionarlo.

## Pipeline Cleanup (on load)

Los SVG que no pasaron por ESTRUCTURAR (trazados de VTracer, SVG nativos de PRODUCIR, archivos externos) pueden traer atributos inline. Al abrir el editor, `SVGEditorModal` los limpia antes de cargarlos:

```mermaid
flowchart LR
    A[SVG con fill= stroke=] --> B[convertInlineAttrsToCssRules]
    B --> C[SVG limpio con class=from-inline en style]
    C --> D[loadSVG / applyUsedStylesToSvg]
    D --> E[SVG listo para edición]
```

`convertInlineAttrsToCssRules()` en `utils/styleUtils.ts`:
1. Detecta elementos con `fill`, `stroke`, `stroke-width`, `opacity` o `style`
2. Convierte sus valores a reglas `#id.from-inline { ... }` en el `<style>`
3. Elimina los atributos inline del elemento
4. Es idempotente — seguro llamarlo sobre SVGs ya limpios

Los overrides `from-inline` aparecen en el panel derecho como una sección especial en amber, distinguible de las clases de librería.

## Estructura de datos

### `OverrideMap`

```typescript
// utils/styleUtils.ts
type OverrideMap = Map<
  string,                          // elementId
  Map<
    string,                        // className (o 'from-inline')
    Record<string, string>         // property → value
  >
>;
```

### `libraryValues`

```typescript
// stores/svgEditorStore.ts
// className → { property: value }
Map<string, Record<string, string>>
```

Construido por `buildLibraryValuesMap(styleDefinitions)`. Usado por `StylePanel` para detectar drift entre el valor de librería y el override local.

### Detectar drift

```typescript
const isOverridden = (elementId, className, property) =>
  overrideMap.get(elementId)?.get(className)?.[property] !== undefined;
```

Si el override existe, el valor ha sido modificado respecto a la librería. El panel derecho muestra un asterisco `*` junto a la propiedad y activa el botón "Restaurar".

## Archivos relevantes

| Archivo | Responsabilidad |
|---------|----------------|
| `utils/styleUtils.ts` | `parseOverrideRules`, `serializeOverrideRules`, `setOverrideRule`, `removeOverrideRule`, `extractLibraryRules`, `rebuildStyleBlock`, `convertInlineAttrsToCssRules` |
| `stores/svgEditorStore.ts` | `applyFrameworkClass`, `citeClass`, `unciteClass`, `setLocalOverride`, `restoreClassToLibrary`, `getResolvedClassValues`, `cleanupInlineAttrs`; fix en `applyUsedStylesToSvg` para preservar overrides |
| `components/SVGEditor/StylePanel.tsx` | Panel derecho: sección A (citar/descitar), sección B (overrides locales con drift detection) |
| `components/SVGEditor/SVGEditorModal.tsx` | Llama a `convertInlineAttrsToCssRules` antes de `loadSVG` |
| `services/svgFramework.ts` | Framework atómico: paleta, clases por dimensión, `applyClass`, equivalencias de clases viejas, `translateLegacyClasses` |
| `components/SVGEditor/StylePickerModal.tsx` | Selector de estilo: frase del estilo, pestañas por dimensión, varios elementos a la vez |
| `services/svgStructureService.ts` | `generateStylesheet` (roles del modelo), `withFrameworkCss`, `buildFilteredCSS` y reglas `#id { fill }` del SVG estructurado |

## SVG resultante esperado

```xml
<svg viewBox="0 0 500 500">
  <style>
    svg .fill-black { fill: #1a1a1a; }
    svg .stroke-white { stroke: #ffffff; }
    svg .stroke-3 { stroke-width: 3pt; }
    svg .stroke-fixed { vector-effect: non-scaling-stroke; }
    svg .fill-red { fill: #ef4444; }

    /* --- local overrides --- */

    #el-abc123.fill-red { fill: #FF6600; }
  </style>
  <g id="el-root" class="fill-black stroke-white stroke-3 stroke-fixed">
    <path id="el-abc123" class="fill-red" d="M..." />
  </g>
</svg>
```

Ningún elemento tiene atributos `fill`, `stroke`, `stroke-width`, `opacity` ni `style`.
El SVG exportado es autocontenido: sus estilos viajan dentro del propio archivo.
