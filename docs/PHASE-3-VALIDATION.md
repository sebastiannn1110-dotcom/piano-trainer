# Validación de Fase 3 — Pentagrama interactivo

## Estado

- **Fase 1 — PHYSICAL VALIDATION PASS.**
- **Fase 2 — PHYSICAL VALIDATION PASS.**
- **Fase 3 — validación física/visual inicial: FAILED por carga indefinida.**
- **Fase 3 — corrección y regresión automatizada: PASS.**
- **Fase 3 — revalidación física/visual con el NUX del usuario: PASS.**
- **Fase 4 core — PHYSICAL VALIDATION PASS.**
- **Fase 4 hotfix incorrecta — AUTOMATED PASS; PHYSICAL REVALIDATION PENDING.**
- **Fase 5 — AUTOMATED PASS; PHYSICAL VALIDATION PENDING.**

La aprobación física previa certifica `Digital Piano` / `DREAM S.A.S.`, apertura `connected / open`, listener, Note On/Off, velocity, acordes, sustain, teclado virtual y reconexión. Históricamente Fase 3 no evaluaba lo tocado; la aplicación actual ya incorpora Fase 4, manteniendo separados el MIDI físico, la expectativa y el feedback de evaluación.

## Regresión física crítica y causa raíz

Durante la primera validación física de Fase 3, el built-in `do-re-mi.musicxml` respondió HTTP 200 con 2191 bytes, `DOMParser` reconoció `score-partwise` y contó ocho elementos `note`, pero la interfaz quedó indefinidamente en «Preparando MusicXML y modelo musical…». El selector podía seguir mostrando «Elige una partitura».

La causa exacta estaba en el lifecycle React de `ScoreSession`, no en el XML ni en OSMD:

```text
next dev + StrictMode
  → effect setup: session.initialize() / started
  → rehearsal cleanup: session.dispose() irreversible
  → segundo setup: initialize() retorna por disposed
  → usuario selecciona Do Re Mi
  → loadBuiltIn publica loading
  → fetch y parser terminan
  → commitXml descarta el resultado porque disposed=true
  → no existe transición posterior a ready ni error
```

El mensaje observado pertenecía a `ScorePracticeWorkspace`; `OsmdScoreView` todavía no se había montado. Por eso la etapa bloqueada era el commit del dominio en `ScoreSession`, antes de `import("opensheetmusicdisplay")`, `osmd.load()` y `osmd.render()`.

Los 7/7 Playwright anteriores no lo detectaron porque `playwright.config.ts` ejecutaba `next start`, mientras el replay adicional de efectos ocurre en `next dev`. Los tests del workspace tampoco lo envolvían en `<StrictMode>`; el test StrictMode existente cubría sólo `OsmdScoreView` con un renderer alternativo.

La corrección conserva Strict Mode y hace reiniciable la sesión:

```text
React setup  → session.start()
React cleanup → session.stop()
React setup  → session.start()
```

`stop()` invalida generaciones, aborta la operación pendiente, detiene el recorrido y normaliza cualquier etapa transitoria, pero no destruye permanentemente la sesión. `dispose()` queda reservado para destrucción final explícita. La selección solicitada se guarda separada de la partitura confirmada, de modo que el selector refleja A/B durante la carga y una respuesta tardía nunca gana a la selección más nueva.

El estado observable quedó dividido sin acoplar dominio y renderer:

```text
dominio:  idle → fetching → validating → parsing → preparing → ready | error
renderer: renderer-loading → rendering → ready | error
```

Cada etapa emite trazas sólo en desarrollo con generación, score, longitud, tiempos y resultado; nunca registra el XML. En `next dev` hay además un bloque discreto «Diagnóstico de partitura» con estado de sesión, parser, eventos y renderer.

Aunque OSMD no originó este incidente, se cerraron sus rutas de carga infinita: restauración de preferencias, fetch, import dinámico y `renderer.load()` tienen watchdog o fallback terminal; cada generación usa `AbortController`; una fábrica que resuelve tarde se dispone; el swap sólo ocurre después de aplicar expected y comprobar un SVG real; el score/SVG anterior permanece ante fallo; tanto la sesión como el renderer ofrecen **Reintentar**. Si falla un reemplazo visual, la superficie anterior puede seguir visible, pero navegación y expected quedan suspendidos hasta reintentar para no mezclar el dominio nuevo con la notación anterior. `osmd.render()` es síncrono y JavaScript no puede interrumpirlo mientras bloquea el hilo; el límite de 5 MiB, la medición posterior y la comprobación de SVG son las defensas honestas para esa etapa.

Estado posterior a la corrección: **Fixed · Automated regression PASS · Physical/visual validation PASS**. El 24 de agosto de 2026 el usuario confirmó manualmente en Chrome con su NUX real que MusicXML carga, OSMD muestra el pentagrama, el cursor y `ExpectedEvent` avanzan por Do/Re/Mi/Fa/Sol, y MIDI físico continúa independiente de la expectativa visual.

## Alcance implementado

```text
MusicXML .musicxml/.xml
  → parser y validación propios
  → Score / Part / Staff / Measure / ScoreNote | ScoreRest
  → ExpectedEvent[] + CurrentScorePosition
  → ScoreSession (navegación y preferencias)
  → puerto ScoreRenderer
  → adaptador OpenSheetMusicDisplay 2.1.2
  → SVG, cursor y resaltado esperado

ExpectedEvent.midiNumbers
  → VirtualKeyboardStore.setExpectedNotes()
  → capa expected por tecla

Web MIDI real
  → MidiController / performance state existente
  → capas pressed / sustained por tecla
```

No se implementaron evaluación MIDI, avance por acierto, correcta/incorrecta, puntuación, biblioteca, canciones externas, OMR, PDF/fotos ni profesor IA.

## Renderer elegido

Se fijó exactamente `opensheetmusicdisplay@2.1.2` con backend SVG porque importa MusicXML, representa notación real y permite mover cursor/cambiar color de notas sin construir un motor de grabado propio. OSMD se carga mediante `import()` dentro de un efecto de un Client Component; no se instancia durante SSR ni forma parte del chunk inicial.

OSMD está detrás de `ScoreRenderer`. Ningún tipo OSMD, objeto VexFlow, selector SVG ni convención interna de pitch entra al dominio o a `ScoreSession`.

## Modelo musical interno

El dominio vive en `src/features/score/domain` y usa tiempo racional exacto en unidades de negra:

- negra `1/1`;
- corchea `1/2`;
- blanca `2/1`;
- redonda `4/1`.

`Score` conserva título, compositor, tempo/mapa de tempo, armadura, compás, partes, pentagramas, compases, advertencias y referencia de fuente. `ScoreMeasureEvent` es una unión discriminada `ScoreNote | ScoreRest`; no se fabrican notas con una bandera de silencio.

Cada `ScoreNote` conserva MIDI, grafía escrita (`C#4` y `Db4` no se confunden), octava, alteración, compás, beat, onset/duración exactos, parte, staff, voz, acorde, ties y `MusicXmlSourceRef`.

La mano inferida se guarda junto a su origen (`musicxml-name`, `inferred-order` o `unknown`). La asociación staff superior/derecha e inferior/izquierda no es irreversible y puede corregirse en una fase posterior.

## IDs estables

- El score usa un hash FNV-1a de 64 bits del XML normalizado.
- Parte, staff y compás derivan de ese ID y de su identidad estructural MusicXML.
- Una nota usa el `id` MusicXML cuando es único.
- El fallback combina parte, compás y ordinal de nota de la fuente.
- Un acorde comparte un `chordId` derivado de su nota anchor.
- Un `ExpectedEvent` deriva del score, compás y onset racional.

Los IDs son deterministas al volver a parsear el mismo contenido y no dependen de zoom, tema, resize, OSMD ni IDs como `auto1003`. No se promete conservar identidad entre dos revisiones distintas del archivo.

## Timeline y navegación

`buildExpectedTimeline(score)` produce ataques normalizados ordenados por onset absoluto:

- un acorde C4–E4–G4 es un solo evento con tres `noteIds` y `[60, 64, 67]`;
- voces/staves simultáneos se agrupan en la misma posición;
- silencios desplazan el onset pero no crean expectativas;
- una continuación `tie.stop` no exige un ataque nuevo;
- los unísonos conservan todos los IDs lógicos y deduplican el MIDI visual;
- los filtros right/left/both derivan una vista sin cambiar el ID del evento original.

`CurrentScorePosition` contiene ID/índice de evento, compás, beat y onset. `ScoreSession` ofrece anterior/siguiente, recorrido automático según tempo, compás anterior/siguiente y selector de compás, sin importar ni observar `MidiController`.

## Mapping dominio → OSMD

Tras cada render, el adaptador enlaza una `ScoreNote.id` con la nota fuente OSMD usando una clave semántica:

```text
partSourceId + measureIndex + onset racional + MIDI + duración
  + staff + voice
```

La convención interna OSMD observada para C4 es `halfTone=48`; sólo el adaptador aplica `+12 → MIDI 60`. No usa `Pitch.Octave`, `ToStringShort()` ni IDs SVG.

Zoom, tema, resize o visibilidad de mano invalidan objetos gráficos y reconstruyen el mapping. Mover expected usa referencias directas y cursor; no llama `render()` ni vuelve a parsear MusicXML.

## Resaltado esperado y teclado

La nota/acorde esperado usa el acento morado, cursor y un marcador romboidal/borde; no usa verde ni rojo y no depende sólo del color. El contenedor de partitura publica una descripción accesible con título, compás, pulso y nombres esperados.

`VirtualKeyboardStore` mantiene tres capas separadas:

```text
physical: pressed | sustained | idle
score:    expected true | false
future:   feedback none | correct | incorrect
```

`setExpectedNotes()` deduplica A0–C8, calcula la diferencia simétrica y marca dirty sólo las teclas que entran o salen. Comparte el batching por `requestAnimationFrame`; desconexión, reconexión, Note Off o sustain nunca borran expected. En Fase 3 `feedback` permanece siempre `none`.

## UI y preferencias

- La partitura es la primera interfaz y ocupa el viewport central.
- Sin selección el estado es `idle`, el selector queda en «Elige una partitura», se muestra «Selecciona una partitura para comenzar» y no se crea OSMD ni aparece un spinner.
- La carga sólo comienza tras elegir o importar una partitura; el selector permanece operable para poder reemplazar A por B durante una operación pendiente.
- Los dos ejercicios incluidos muestran gran pentagrama con claves de Sol/Fa.
- Vistas implementadas: `Pentagrama` y `Pentagrama + teclado`.
- El tipo futuro `score-roll-keyboard` está reservado, pero no aparece como control falso.
- Foco: derecha, izquierda o ambas.
- Zoom: 80%, 100%, 120% y 140%.
- Zoom, vista y foco se guardan en `score.practice.preferences`, separado de las preferencias MIDI y sin migrar el schema Dexie.
- El diagnóstico MIDI sigue completo en un bloque secundario desplegable.
- En móvil la página no desborda: SVG y teclado tienen scroll horizontal local.

## Importación segura

Se aceptan `.musicxml` y `.xml`, con máximo de 5 MiB. La extensión es obligatoria y el MIME es una señal secundaria porque los sistemas operativos suelen anunciar MusicXML como XML genérico u octet-stream.

Se rechazan archivo vacío, tamaño inválido, error de lectura, XML malformado, entidades/subsets internos, DOCTYPE desconocido, root distinto de `score-partwise`, score vacío y contenido fuera del límite. El DOCTYPE externo estándar de MusicXML/Recordare se acepta y elimina antes de `DOMParser`, por lo que nunca se resuelve. El XML nunca se inserta con `dangerouslySetInnerHTML`.

La importación usa un token de generación: una carga antigua no puede sobrescribir otra más reciente. Parser/OSMD cargan en staging y sólo intercambian la superficie al completar; ante error se conserva score, posición, expected y SVG válidos anteriores.

`.mxl` no se agregó: requeriría desempaquetado propio, límites de expansión y protección contra zip bombs para conservar la independencia del dominio.

## Fixtures propios

`public/scores/` contiene:

- `do-re-mi.musicxml`: C4 D4 E4 F4 G4, gran pentagrama;
- `do-mi-sol.musicxml`: acorde C4+E4+G4, gran pentagrama;
- `grand-staff.musicxml`: ambas manos y claves G/F;
- `rests.musicxml`;
- `accidentals.musicxml`: C#4 y Db4;
- `voices.musicxml`;
- `durations.musicxml`;
- `long-practice.musicxml`: 16 compases y 34 ataques.

Son ejercicios originales de prueba y no incorporan repertorio protegido.

## Subset MusicXML

Soportado en Fase 3:

- `score-partwise`;
- metadata básica, parts, staves y medidas;
- notas, silencios, acordes y pitches MIDI integrales;
- `divisions`, durations, `backup` y `forward`;
- voces y dos pentagramas básicos;
- claves G/F (otras conocidas se modelan o advierten);
- armadura, compás y cambios básicos;
- tempo por `sound`/metrónomo;
- ties básicos;
- compás anacrúsico/implícito.

Limitaciones explícitas:

- sin `.mxl` ni `score-timewise`;
- repeats no expanden el timeline;
- grace notes, microtonos, unpitched y transposición no se inventan: se omiten/advierten;
- sin tuplets complejos ni semántica completa de playback;
- slurs pueden ser renderizados por OSMD, pero no pertenecen aún al dominio;
- un color personalizado original de MusicXML se restaura al color de tema después de expected;
- CSP futura deberá permitir `img-src data:` para el cursor estándar OSMD o sustituirlo.

## Matriz automatizada

La suite añadida cubre:

- C4=60, D4=62, E4=64, G4=67;
- C#4/Db4=61 conservando spelling;
- redonda, blanca, negra y corchea;
- compases, índices, beats, rests, voces, `backup`/`forward`, ties e IDs deterministas;
- timeline, acorde único, unísono, manos y navegación;
- validación de extensión/tamaño/MIME diagnóstico/XML seguro;
- carreras de carga e importación fallida preservando score;
- lifecycle completo `start → stop → start` y workspace bajo `<StrictMode>`;
- estado inicial sin selección `idle`, selector operable y carrera A pendiente → B ready → A tardía descartada;
- fetch/fábrica/renderer colgados con timeout terminal, cleanup tardío y reintento;
- renderer sin SVG, fallo de marcador antes del swap y conservación de la superficie válida;
- preferencias de vista/mano/zoom y almacenamiento bloqueado;
- OSMD transaccional, mapping, cursor sin rerender, resize/zoom/tema/mano y cleanup;
- expected C→D y acorde C–E–G en partitura/teclado;
- coexistencia expected+pressed/sustain y MIDI que no avanza posición;
- Playwright con SVG real, MIDI simulado, importación, persistencia, responsive y Axe;
- toda la regresión previa de Fases 1–2 sin relajar assertions.

Resultados finales de la corrección registrados el 24 de agosto de 2026:

```text
lint: PASS (0 warnings)
typecheck: PASS
Vitest: PASS — 25 archivos, 275/275 pruebas
Playwright producción: PASS — 7/7 flujos Chromium (4 MIDI previos + 3 score)
Playwright desarrollo: PASS — 1/1 flujo Chromium con next dev + StrictMode
build: PASS — Next.js 16.3.2, rutas estáticas / y /_not-found
npm run test:regression: PASS
coverage: 86.96% statements · 76.59% branches · 93.02% functions · 87.07% lines
```

Cobertura focalizada de los componentes críticos (`statements · branches · functions · lines`):

```text
musicxml-parser:          87.29% · 74.50% · 91.93% · 87.08%
score-session:            86.11% · 73.33% · 92.98% · 87.04%
score-practice-workspace: 87.32% · 71.42% · 84.37% · 88.40%
osmd-score-view:          82.52% · 79.09% · 87.87% · 82.58%
osmd-score-renderer:      84.82% · 65.00% · 94.59% · 84.70%
```

Los 3 flujos de producción y el flujo específico de desarrollo ejecutan OSMD real en Chromium. El E2E de desarrollo usa el HTTP real de `/scores/do-re-mi.musicxml`, parser real, import dinámico real, OSMD real y SVG real; comienza con selector vacío, avanza C4→D4 y conserva una captura de evidencia. Axe WCAG 2 A/AA se ejecuta en claro/oscuro; el viewport 320 px verifica scroll interno de partitura/teclado y ausencia de overflow del documento.

Commits de esta fase:

```text
976007a docs(midi): record phase 2 physical validation
824f6dd feat(keyboard): show score expected notes
bf0b632 chore(score): add renderer and preference foundations
48a68dc feat(score): add MusicXML domain and timeline
453392e feat(score): render MusicXML with isolated OSMD
9498308 feat(score): add interactive practice workspace
4b5ded6 test(score): cover phase 3 browser flow
aff1f4c fix(score): accept standard MusicXML doctype safely
e00217c fix(score): make phase 3 loading terminal
c4d71cc test(score): reproduce phase 3 under next dev
```

## Validación manual exacta con el NUX

1. Conecta y enciende el NUX NPK-10 por USB; cierra temporalmente otros monitores MIDI.
2. Desde la raíz ejecuta `npm run dev`. Espera `Ready` y deja esa terminal abierta.
3. Abre `http://localhost:3000` en Chrome 151 o posterior compatible y haz recarga forzada una vez.
4. Confirma el estado inicial: selector **Elige una partitura**, mensaje **Selecciona una partitura para comenzar**, sin spinner y sin pentagrama vacío intentando cargar.
5. Abre **Partitura** y elige **Ejercicio de prueba — Do Re Mi**.
6. En pocos segundos deben desaparecer todos los mensajes de descarga/preparación. Si una etapa vence, debe aparecer un error con **Reintentar**, nunca un spinner permanente.
7. Confirma el gran pentagrama con claves de Sol/Fa, el resumen **C4** y C4/MIDI 60 con `◎`/borde expected en el teclado.
8. Pulsa **Siguiente**: C4 deja expected y D4/MIDI 62 pasa a expected. Pulsa otra vez y confirma E4; prueba también **Anterior**, **Compás anterior/siguiente** e **Ir al compás**.
9. Cambia zoom entre 80%, 100%, 120% y 140%; no debe reiniciarse el score ni reaparecer una carga infinita. Cambia modo claro/oscuro.
10. Cambia foco entre **Derecha**, **Izquierda** y **Ambas**; el renderer debe terminar en `ready` en cada caso.
11. Elige **Ejercicio de prueba — Do Mi Sol** y confirma un único ExpectedEvent C4+E4+G4; las tres teclas deben quedar expected simultáneamente.
12. Importa `public/scores/grand-staff.musicxml`; prueba Derecha, Izquierda y Ambas. Luego importa XML truncado: debe aparecer error y permanecer intacta la partitura/SVG anterior.
13. Si aparece un error de fuente u OSMD, pulsa **Reintentar** y confirma que recupera sin recargar toda la aplicación.
14. Abre **Diagnóstico MIDI**, pulsa **Permitir acceso MIDI** y selecciona `Digital Piano` / `DREAM S.A.S.`; no exijas el nombre `NUX NPK-10`.
15. No aceptes conexión hasta ver `connected`, `open`, listener activo y **Escuchando**.
16. Para repetir la antigua comprobación de independencia en la aplicación actual, pulsa **Pausar evaluación**, deja D4 como expected y toca C4: C4 debe verse `pressed`, D4 debe seguir `expected`, ninguna tecla debe ser verde/roja y la posición no debe avanzar.
17. Toca acordes, prueba sustain y desconecta/reconecta USB; la capa física debe funcionar como en Fase 2 sin borrar expected ni reiniciar la partitura.
18. Abre **Diagnóstico de partitura** y confirma `Score state: ready`, `Parser: complete`, eventos no vacíos y `Renderer: ready`; comprueba consola sin errores reales.

Registra navegador/versión, sistema, dispositivo/fabricante mostrado, resultado de cada paso y cualquier nota que no pueda mapearse. Sólo después de esta secuencia debe cambiarse Fase 3 a **PHYSICAL/VISUAL VALIDATION PASS**.

## Riesgos pendientes de esta corrección

- La regresión reproduce `next dev` con Chromium automatizado, no sustituye la nueva comprobación visual en Chrome 151 con el NUX físico.
- El watchdog puede terminar la espera de `osmd.load()`, pero no puede interrumpir `osmd.render()` mientras esa llamada síncrona bloquee el hilo principal. El límite de entrada y las fixtures acotadas reducen el riesgo.
- Una operación subyacente que no acepte `AbortSignal` puede finalizar tarde; el token de generación impide su commit y dispone cualquier renderer tardío.
- El panel diagnóstico existe sólo en desarrollo para no añadir ruido técnico a producción.

## Riesgos registrados al iniciar Fase 4

- La evaluación deberá consumir `ExpectedEvent[]`; nunca leer SVG/OSMD.
- Deberá definir ventanas temporales, tolerancia, velocity, canales, sustain, reataques, ties y acordes parciales sin contaminar el estado físico.
- Repeats/tuplets avanzados necesitarán ampliar el timeline antes de prometer evaluación fiel.
- El mapping OSMD está aislado pero usa APIs gráficas que pueden cambiar; el pin 2.1.2 y Playwright reducen el riesgo.
- Las inferencias de mano deben poder corregirse por metadata de usuario/importador.
- Scores mayores al subset deben conservar warnings visibles y no generar expectativas inventadas.

La Fase 3 queda cerrada con validación física/visual. La Fase 4 terminó su validación automatizada y queda pendiente de la prueba física de evaluación por ataques, feedback y avance automático descrita en [PHASE-4-VALIDATION.md](./PHASE-4-VALIDATION.md); ritmo, duración, tempo, dinámica y fases posteriores siguen fuera de alcance.
