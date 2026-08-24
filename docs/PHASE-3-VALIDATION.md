# Validación de Fase 3 — Pentagrama interactivo

## Estado

- **Fase 1 — PHYSICAL VALIDATION PASS.**
- **Fase 2 — PHYSICAL VALIDATION PASS.**
- **Fase 3 — AUTOMATED VALIDATION PASS.**
- **Fase 3 — validación visual/física con el NUX del usuario: PENDING.**

La aprobación física previa certifica `Digital Piano` / `DREAM S.A.S.`, apertura `connected / open`, listener, Note On/Off, velocity, acordes, sustain, teclado virtual y reconexión. Fase 3 no altera ese pipeline y no evalúa lo tocado: el MIDI físico y la expectativa de la partitura son estados independientes.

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
- preferencias de vista/mano/zoom y almacenamiento bloqueado;
- OSMD transaccional, mapping, cursor sin rerender, resize/zoom/tema/mano y cleanup;
- expected C→D y acorde C–E–G en partitura/teclado;
- coexistencia expected+pressed/sustain y MIDI que no avanza posición;
- Playwright con SVG real, MIDI simulado, importación, persistencia, responsive y Axe;
- toda la regresión previa de Fases 1–2 sin relajar assertions.

Resultados finales registrados el 24 de agosto de 2026:

```text
lint: PASS (0 warnings)
typecheck: PASS
Vitest: PASS — 24 archivos, 260/260 pruebas
Playwright: PASS — 7/7 flujos Chromium (4 MIDI previos + 3 score)
build: PASS — Next.js 16.3.2, rutas estáticas / y /_not-found
npm run test:regression: PASS
coverage: 87.27% statements · 76.47% branches · 92.96% functions · 87.36% lines
```

Los 3 flujos nuevos ejecutan OSMD real en Chromium. Axe WCAG 2 A/AA se ejecuta en claro/oscuro; el viewport 320 px verifica scroll interno de partitura/teclado y ausencia de overflow del documento.

Commits de esta fase:

```text
976007a docs(midi): record phase 2 physical validation
824f6dd feat(keyboard): show score expected notes
bf0b632 chore(score): add renderer and preference foundations
48a68dc feat(score): add MusicXML domain and timeline
453392e feat(score): render MusicXML with isolated OSMD
9498308 feat(score): add interactive practice workspace
4b5ded6 test(score): cover phase 3 browser flow
```

## Validación manual exacta con el NUX

1. Conecta y enciende el NUX NPK-10 por USB; cierra temporalmente otros monitores MIDI.
2. Ejecuta `npm install` y `npm run dev` desde la raíz.
3. Abre `http://localhost:3000` en Chrome 151 o posterior compatible.
4. Espera que **Ejercicio de prueba — Do Re Mi** muestre gran pentagrama y claves de Sol/Fa.
5. Confirma que el renderer queda listo, Do/C4 aparece esperado en la partitura y C4/MIDI 60 tiene `◎`/borde esperado en el teclado.
6. Pulsa **Siguiente**: C4 deja expected y D4/MIDI 62 pasa a expected, sin tocar el NUX.
7. Repite hasta G4; prueba **Anterior**, **Compás anterior/siguiente** e **Ir al compás**.
8. Elige **Ejercicio de prueba — Do Mi Sol** y confirma un solo momento esperado con C4+E4+G4; las tres teclas deben marcarse simultáneamente.
9. Cambia entre **Pentagrama** y **Pentagrama + teclado**; el score y la posición no deben reiniciarse.
10. Prueba zoom 80/100/120/140, recarga y confirma que se conserva.
11. Importa `public/scores/grand-staff.musicxml`; prueba Derecha, Izquierda y Ambas.
12. Importa un `.musicxml` válido propio. Luego intenta un XML truncado: debe aparecer error y permanecer intacta la partitura anterior.
13. Abre **Diagnóstico MIDI**, pulsa **Permitir acceso MIDI** y selecciona `Digital Piano` / `DREAM S.A.S.`; no exijas el nombre `NUX NPK-10`.
14. No aceptes conexión hasta ver `connected`, `open`, listener activo y **Escuchando**.
15. Deja D4 como expected y toca físicamente C4: C4 debe verse `pressed`, D4 debe seguir `expected`, ninguna tecla debe ser verde/roja y la posición no debe avanzar.
16. Suelta C4, prueba acorde/sustain y confirma que la capa física funciona como en Fase 2 sin borrar expected.
17. Desconecta/reconecta USB y confirma que el teclado físico se limpia/reabre, mientras score y expected permanecen.
18. Comprueba consola sin errores y repite con modo claro/oscuro y, si es posible, ventana de 1024 px.

Registra navegador/versión, sistema, dispositivo/fabricante mostrado, resultado de cada paso y cualquier nota que no pueda mapearse. Sólo después de esta secuencia debe cambiarse Fase 3 a **PHYSICAL/VISUAL VALIDATION PASS**.

## Riesgos para Fase 4

- La evaluación deberá consumir `ExpectedEvent[]`; nunca leer SVG/OSMD.
- Deberá definir ventanas temporales, tolerancia, velocity, canales, sustain, reataques, ties y acordes parciales sin contaminar el estado físico.
- Repeats/tuplets avanzados necesitarán ampliar el timeline antes de prometer evaluación fiel.
- El mapping OSMD está aislado pero usa APIs gráficas que pueden cambiar; el pin 2.1.2 y Playwright reducen el riesgo.
- Las inferencias de mano deben poder corregirse por metadata de usuario/importador.
- Scores mayores al subset deben conservar warnings visibles y no generar expectativas inventadas.

Fase 4 no forma parte de esta entrega y sólo comenzará después de la validación manual del usuario.
