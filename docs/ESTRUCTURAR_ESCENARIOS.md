# ESTRUCTURAR: escenarios y caminos hacia el SVG certificado

Guía de uso de la fase 4 desde el punto de vista de quien la opera: desde qué situación se parte, qué acciones ofrece la interfaz, qué resultados pueden salir y qué hacer con cada uno hasta llegar a un SVG certificado. El funcionamiento interno (regiones, contratos, ensamblado, verificación) está en [ESTRUCTURAR.md](ESTRUCTURAR.md).

Actualizado el 10 de diciembre de 2026.

## Qué es y qué produce

ESTRUCTURAR convierte el dibujo de PRODUCIR en un SVG semántico: un grupo `<g>` por cada elemento del árbol de COMPONER, con su `data-concept`, y dentro del archivo el NLU, la composición, los vínculos entre elementos y grupos, la procedencia y los metadatos de accesibilidad. Es opcional y la inicia la persona.

El modelo de visión solo decide a qué elemento pertenece cada región o trazo; la geometría se calcula en el navegador y nunca la escribe el modelo. Por eso el resultado conserva el dibujo.

Hay tres resultados posibles:

| Resultado | Qué significa | Dónde se ve |
|---|---|---|
| **Certificado** | Cumple `pictos-svg-schema` y coincide con el NLU y la composición actuales de la fila. Es la revisión aceptada. | Mosaico "estructurado" |
| **Borrador** | Se pudo dibujar, pero algo no cumple: una forma sin grupo, un elemento sin dibujo, un concepto faltante, entradas inválidas. Es editable y descargable, y no reemplaza la revisión certificada anterior. | Mosaico ámbar "borrador" con su lista de pendientes |
| **Error** | No hubo resultado dibujable (falla del proveedor, entradas que cambiaron durante el proceso, respuesta inválida). | Aviso rojo bajo las acciones; si se alcanzó a trazar, el trazado se conserva |

Solo el esquema certifica. Nada se certifica por haberse producido, y la certificación manual no relaja el esquema: consiste en que la persona decide cómo resolver cada pendiente.

## Diagrama de escenarios

```mermaid
flowchart TD
    subgraph START["Punto de partida (después de PRODUCIR)"]
        S1["Solo bitmap<br><i>modelos raster: GPT Image, Nano Banana</i>"]
        S2["Bitmap + trazado<br><i>tras Solo trazar o una estructuración previa</i>"]
        S3["SVG nativo sin bitmap<br><i>Recraft vector, Quiver Arrow 2</i>"]
    end

    PRE{"¿Hay árbol de COMPONER<br>con elementos válidos?"}
    FIXIN["Corregir en COMPRENDER o COMPONER<br><i>NLU o composición inválidos</i>"]

    S1 & S2 & S3 --> PRE
    PRE -->|No| FIXIN
    FIXIN --> PRE

    PRE -->|"Sí, solo bitmap"| A1["<b>Estructurar</b><br>desde el bitmap"]
    PRE -->|"Sí, solo bitmap"| A2["<b>Solo trazar</b><br>trazado sin semántica"]
    PRE -->|"Sí, con trazado"| A3["<b>Estructurar trazado</b>"]
    PRE -->|"Sí, con trazado y bitmap"| A4["<b>Estructurar desde el bitmap</b><br>reemplaza el trazado"]

    A2 --> S2

    A1 & A4 --> DET["Detección de entidades<br><i>si falla, sigue sin ella</i>"]
    DET --> RUN["Regiones + una petición al modelo"]
    A3 --> RUN2["Paths numerados + una petición al modelo"]

    RUN & RUN2 --> REC{"¿Modo de registro<br>activo en la librería?"}
    REC -->|Sí| REV["Panel de revisión<br>la persona confirma o corrige<br>la asignación propuesta"]
    REC -->|No| ASM["Ensamblado local<br>+ verificación de fidelidad"]
    REV --> ASM

    ASM --> OUT{"¿Cumple el esquema?"}
    OUT -->|Sí| CERT(["<b>Certificado</b>"])
    OUT -->|No, pero dibujable| DRAFT["<b>Borrador</b><br>con lista de pendientes"]
    RUN & RUN2 -.->|"falla"| ERR["<b>Error</b><br>el trazado se conserva si existe"]

    ERR -->|"Reintentar"| PRE

    subgraph DRAFTOPS["Resolver el borrador"]
        direction TB
        D1["Elegir conceptos faltantes<br><i>composiciones antiguas</i>"]
        D2["Declarar implícita una acción<br>sin dibujo propio"]
        D3["Quitar de la composición<br>un elemento no dibujado"]
        D4["Asignar las formas sueltas<br>a un elemento"]
        D5["Editar borrador<br><i>mover formas entre grupos</i>"]
    end

    DRAFT --> DRAFTOPS
    DRAFTOPS --> CHK{"¿Quedan pendientes?"}
    CHK -->|Sí| DRAFT
    CHK -->|"No: Certificar"| CERT
    D5 -->|"Guardar sin pendientes:<br>se certifica solo"| CERT
    DRAFT -->|"Reintentar"| PRE
    DRAFT -->|"Descartar"| PRE
    DRAFT -->|"Pendiente de entradas"| FIXIN

    CERT --> EDIT["Editar en el editor SVG<br><i>guardián semántico</i>"]
    EDIT -->|"Guardar válido:<br>nueva revisión manual_edit"| CERT
    EDIT -->|"Guardar inválido"| DRAFT
    CERT -->|"Re-estructurar<br><i>confirma si hay edición manual</i>"| PRE
    CERT -.->|"Se edita COMPRENDER o COMPONER"| OUTD["Desactualizado<br>respecto de la fila"]
    OUTD --> PRE

    style START fill:#f8fafc,stroke:#94a3b8
    style DRAFTOPS fill:#fffbeb,stroke:#f59e0b
    style CERT fill:#f0fdf4,stroke:#22c55e
    style DRAFT fill:#fffbeb,stroke:#f59e0b
    style ERR fill:#fef2f2,stroke:#ef4444
    style FIXIN fill:#f0f9ff,stroke:#38bdf8
```

## Puntos de partida

| Situación | Acción principal | Acción secundaria | Ruta interna |
|---|---|---|---|
| **Solo bitmap** (modelos raster) | **Estructurar**: bitmap → regiones → asignación → SVG semántico, en una operación | **Solo trazar**: abre el trazador (VTracer) y produce un SVG sin semántica | `vectorizeAndStructure` / modal TRAZAR |
| **Bitmap y trazado** | **Estructurar trazado**: asigna los paths del trazado existente | **Estructurar desde el bitmap**: vuelve a cortar el bitmap en regiones y reemplaza el trazado | `structureSVG` / `vectorizeAndStructure` |
| **SVG nativo** (Recraft vector, Quiver) | **Estructurar trazado** sobre el SVG del modelo (círculos, rectángulos y polígonos se convierten antes a paths) | — | `structureSVG` |

Condiciones previas, con el aviso que muestra la interfaz si faltan:

- **Elementos de COMPONER**: sin árbol no hay a qué asignar (`elementsRequired`). Un árbol con ids vacíos, repetidos o con espacios tampoco sirve (`invalidElementTree`).
- **Trazado**, para "Estructurar trazado" (`traceRequired`). Con bitmap, la interfaz ya ofrece Estructurar o Solo trazar y no muestra este aviso.
- **NLU y composición válidos** según sus esquemas (`nluNeedsReview`, `compositionNeedsReview`, `semanticInputsMismatch`). La interfaz lo avisa bajo las acciones. Estructurar en ese estado termina en borrador o en error según el defecto; en ambos casos no se certifica hasta corregir las entradas en COMPRENDER o COMPONER.

Desde el bitmap es la ruta recomendada: el bitmap muestra la intención limpia del dibujo y la detección de entidades (Gemini) ubica cada elemento antes de asignar regiones. Si la detección falla, la estructuración continúa sin ella.

## Durante el proceso

- La fila muestra el progreso con tiempo transcurrido y el paso en curso.
- Si la librería tiene activo el **modo de registro** (investigación), la asignación propuesta por el modelo se detiene en un panel de revisión: la persona confirma o corrige qué región va a qué elemento antes del ensamblado. Lo revisado pasa por el mismo ensamblado y la misma verificación que el resultado inmediato.
- Si el enunciado, el NLU, los elementos, el prompt o el dibujo cambian mientras se estructura, el resultado se descarta con un error: nunca se guarda un SVG que describe entradas que ya no son las de la fila.

## Resolver un borrador

El panel del borrador lista todos los motivos a la vez, nombrados por elemento, y ofrece las reparaciones que la persona puede decidir ahí mismo:

| Pendiente | Qué significa | Cómo se resuelve en el panel |
|---|---|---|
| **Conceptos faltantes** | La composición es anterior a `concept` | Elegir el concepto de cada elemento (se sugiere el que muestra el borrador) y aplicar |
| **Elemento sin dibujo** (Acción) | Una acción no tiene formas propias, p. ej. "ubicación" en "¿Dónde está mamá?" | Declararla implícita, realizada por un elemento dibujado |
| **Elemento sin dibujo** (otro concepto) | El modelo de imagen no lo dibujó | Quitarlo de la composición (sus hijos suben un nivel y el prompt sigue legible) |
| **Formas sueltas** | Geometría fuera de todo grupo de elemento | Asignarlas todas a un elemento, o en el editor moverlas una a una al grupo que corresponde, o borrarlas si son restos |
| **Grupo desconocido** | Un grupo de un elemento que ya no está en la composición | Asignar su contenido a un elemento (igual que las formas sueltas), o hacerlo en el editor |
| **Entradas inválidas** | El NLU o la composición no cumplen su esquema | Corregir en COMPRENDER o COMPONER; el panel nombra los campos |

Un borrador termina de una de tres maneras:

1. **Certificar**: se habilita cuando no queda ningún pendiente. Crea una revisión `manual_edit` con referencia canónica, sin volver a llamar al modelo y sin tocar la geometría.
2. **Reintentar**: vuelve a estructurar desde la misma entrada (el bitmap si existe, si no el trazado). El resultado nuevo reemplaza al borrador; si el borrador tenía ediciones manuales, se pide confirmación.
3. **Descartar**: elimina el borrador, con confirmación. El bitmap, el trazado y la revisión certificada anterior, si existía, se conservan.

**Editar borrador** abre el editor SVG sobre el borrador, con un grupo vacío ya creado para cada elemento que no tenía uno, de modo que las formas puedan moverse ahí. Al guardar, si ya no quedan pendientes, el borrador se certifica solo; si quedan, se guarda como borrador editado y la lista se actualiza.

## Después de certificar

- **Editar en el editor SVG**: el guardián semántico rechaza en el momento cualquier cambio que rompa un vínculo (borrar o renombrar un grupo enlazado, dejarlo sin geometría, sacar formas de todo grupo). Mover formas entre grupos está permitido. Al guardar se valida contra el esquema y se crea una revisión `manual_edit` con el hash de la anterior. Si la validación falla, lo editado queda como borrador y la revisión certificada no se toca.
- **Re-estructurar**: vuelve a correr ESTRUCTURAR sobre el trazado. Si la revisión actual tiene ediciones manuales, se pide confirmación porque se reemplazan.
- **Cambios aguas arriba**: editar el NLU, los elementos o el prompt deja el SVG certificado desactualizado respecto de la fila; hay que volver a estructurar para que vuelva a coincidir.

## Caminos más cortos al certificado

| Partiendo de | Camino habitual |
|---|---|
| Bitmap recién producido | Estructurar → certificado. Si sale borrador: asignar formas sueltas o declarar la acción implícita → Certificar |
| Borrador con un elemento que el modelo de imagen no dibujó | Quitar el elemento de la composición → Certificar; o volver a PRODUCIR si ese elemento es esencial |
| Borrador con muchas formas mal asignadas | Reintentar; si persiste, Editar borrador y mover las formas a su grupo → Guardar |
| Borrador por NLU o composición inválidos | Corregir en COMPRENDER o COMPONER → Reintentar |
| SVG nativo de Recraft o Quiver | Estructurar trazado → igual que arriba |

## Referencias en el código

| Pieza | Archivo |
|---|---|
| Acciones, panel del borrador, reintentar y descartar | `components/SVGGenerator.tsx` (`DraftChecklist`) |
| Pendientes, certificación, asignación de formas sueltas | `services/svgDraftCertification.ts` |
| Condiciones de entrada y de certificación | `services/svgCanonical.ts` (`canStructureSVG`, `canCertifySVG`) |
| Guardado desde el editor | `App.tsx` (guardado del editor SVG), `components/SVGEditor/editor/semanticGuard.ts` |
| Ensamblado y verificación | `services/svgStructureService.ts` (`assembleAndVerify`) |
