# Auditoría inicial — Fase 0

Fecha: 23 de agosto de 2026  
Entorno auditado: `/home/sebastian/Escritorio/nux piano`

## Estado encontrado antes de modificar

- La carpeta no contenía código, manifiesto, dependencias, rutas ni pruebas.
- `node`: 20.19.0 (cumple el mínimo 20.9 requerido por Next.js 16).
- `npm`: 10.8.2.
- Navegador disponible para pruebas: Google Chrome 134.0.6998.88.
- El comando Git resolvía inicialmente a un repositorio ajeno en `/home/sebastian`, con numerosos cambios personales no relacionados.
- `install`, `lint`, `typecheck`, `test` y `build` no se podían ejecutar porque no existía `package.json`.

## Decisiones de arquitectura

- Next.js App Router + React + TypeScript estricto para mantener la opción solicitada y separar componentes de servidor/cliente.
- Web MIDI nativo, sin SysEx, encapsulado detrás de un servicio para poder probarlo sin hardware.
- IndexedDB mediante Dexie detrás de repositorios; ningún componente accede directamente a la base.
- Vitest + Testing Library para unidades/integración y Playwright para el flujo de navegador.
- Sin backend, cuenta, nube, autenticación ni telemetría.
- Repositorio Git y manifiesto npm locales para aislar la aplicación del repositorio y el paquete ajenos encontrados en la carpeta superior.
- El flujo MIDI vive fuera de React: entrega síncrona a consumidores de dominio y publicación visual agrupada por frame.
- Reconexión por `id` exacto y, solo si existe una coincidencia única, por identidad normalizada de fabricante/nombre.

## Riesgos conocidos

- Web MIDI exige un navegador compatible, permiso explícito y un contexto seguro (`localhost` o HTTPS).
- Firefox y Safari no ofrecen compatibilidad suficiente; se priorizan Chrome y Edge en equipos con acceso Web MIDI.
- El nombre expuesto por el sistema y el navegador no es necesariamente el comercial; debe tratarse como una identidad opaca y seleccionable.
- El `id` de un puerto puede cambiar; la reconexión debe usar identidad normalizada de forma conservadora.
- `requestMIDIAccess()` puede fallar por permiso, política del navegador o porque otro programa mantiene ocupado el puerto; cada caso se presenta sin simular una conexión.
- La métrica «Entrega a la app» usa los relojes expuestos por el navegador. No representa la latencia acústica total tecla-a-sonido.

## Hallazgos y correcciones de Fase 0

- Las versiones mayores más nuevas de algunas herramientas exigían Node.js 22 o aún no eran compatibles con el ecosistema de Next.js. Se fijaron versiones compatibles con Node.js 20.19 y con los peers reales.
- El ejecutor TypeScript experimental de Next.js no capturó correctamente la salida de `tsc --showConfig` en este entorno. Se desactivó únicamente ese ejecutor; `next build` conserva su comprobador de tipos y la regresión ejecuta además `tsc --noEmit` explícitamente.
- La primera auditoría no podía producir una línea base ejecutable porque la carpeta estaba vacía. La línea base creada en Fase 0 quedó verde antes de implementar MIDI.
- La primera pasada de accesibilidad E2E encontró un contraste de 4.38:1 en un texto de estado. Se ajustaron los colores y la segunda pasada quedó sin infracciones WCAG 2 A/AA detectables por Axe.
- Se protegió «Desconectar y olvidar» frente al `statechange` que algunos navegadores emiten al cerrar el puerto. La supresión automática se conserva en IndexedDB y los fallos de cierre se mantienen para reintento, con aviso visible.
- La revisión independiente encontró carreras entre desmontaje/reinicio, lecturas antiguas atribuidas a otro teclado, resets de sustain incompletos, identidades anónimas ambiguas y revocación de permiso. Se añadieron invariantes y pruebas diferidas para cada caso antes de la regresión final.
- La validación física de Fase 2 reveló que el controlador esperaba `open()`, pero luego fabricaba `connection: open` sin confirmar el descriptor nativo. Los fakes siempre abrían con éxito y emitían aun cerrados, ocultando el falso estado. El lifecycle ahora exige `connected / open`, instala el listener después de comprobarlo y filtra por referencia viva, no solo por ID.

## Evidencia automatizada

- Pruebas unitarias y de integración para almacenamiento, parser, nombres de nota, tiempos, sustain, estado por canal, identificación, gateway y controlador.
- Pruebas de componente para todos los estados principales y la actualización diagnóstica.
- Prueba Playwright del flujo `connected / closed` → opening diferido → `open` → listener → `Digital Piano` → teclado virtual → pedal → desconexión → nueva instancia → reapertura → recarga/persistencia.
- Prueba Playwright independiente de fallo de `open()`, ausencia de estado optimista y reintento explícito.
- Prueba Playwright independiente que conserva el reconocimiento del alias comercial `NUX NPK-10`.
- Prueba Playwright del estado sin Web MIDI, accesibilidad automatizada y viewport de 320 px.
- Línea base previa a Fase 3: 184 pruebas de Vitest y 4 flujos Playwright. Cobertura V8: 86.23% statements, 77.46% branches, 92.42% funciones y 86.36% líneas.

## Evidencia física de Fases 1 y 2

El 24 de agosto de 2026 el usuario validó con un NUX NPK-10 real en Linux y Chrome 151 que USB lo anuncia como `DREAM S.A.S. Digital Piano`, ALSA como `Digital Piano`, `aseqdump` recibe Note On, Note Off y velocity reales, y Chrome descubre el puerto. Una apertura manual en consola confirmó `connected / open` y mensajes reales.

La UI anterior mostró «Piano conectado / Escuchando» mientras el puerto seguía `closed`. Tras la corrección, el usuario revalidó físicamente apertura real, listener, Note On/Off, velocity, acordes, sustain, teclado virtual y desconexión/reconexión. La evidencia queda en [docs/MIDI-VALIDATION.md](./docs/MIDI-VALIDATION.md) y confirma tanto la apertura explícita como la decisión de no depender de una coincidencia exacta con `NUX NPK-10`.

## Implementación de Fase 2

- Layout inmutable A0–C8: 88 teclas, 52 blancas y 36 negras.
- Store de performance fuera de React que reutiliza el reducer MIDI probado y conserva estado por canal.
- Suscripciones por número de nota y publicación máxima de un frame; solo se notifican teclas cuyo estado final cambió.
- Estado separado para pulsación física y sustain, con capas futuras `expected`, `correct` e `incorrect` preparadas pero sin lógica de evaluación.
- Teclado neutral al desconectar, scroll horizontal local en móvil, tema claro/oscuro y señales de forma/patrón además del color.
- Regresiones para Note On, Note Off, velocity cero, acordes, sustain, extremos, ráfagas, hot-plug y reconexión.

## Auditoría e implementación de Fase 3

- No existía un modelo Song/Score/Measure/tempo/beat previo reutilizable. El dominio MIDI sólo describe performance física y no se mezcló con tiempo musical.
- Se eligió OpenSheetMusicDisplay 2.1.2 fijado exactamente, detrás de un puerto propio y con carga dinámica sólo cliente. El wrapper React de ejemplo no ofrecía el control de mapping/cursor requerido.
- MusicXML se parsea primero a un dominio propio con IDs deterministas y tiempo racional. OSMD sólo renderiza; futura evaluación consumirá `ExpectedEvent[]`.
- El mapping semántico enlaza parte/compás/onset/MIDI/duración/staff/voz con objetos gráficos; nunca depende de IDs SVG ni de la convención de octava OSMD.
- `ScoreSession` y su repositorio de preferencias son independientes de `MidiController` y del contrato de settings MIDI.
- El store del teclado fue extendido mediante diferencia simétrica para expected; continúa notificando únicamente teclas afectadas por frame.
- La carga OSMD usa una superficie staging y swap atómico. Parser/render fallido no elimina la partitura válida anterior.
- La UI pasó a priorizar partitura, controles y teclado; el diagnóstico físico validado se conserva completo como sección secundaria.

### Corrección crítica posterior a la validación física

La validación real encontró este fallo aunque el MusicXML built-in devolvía HTTP 200 y era válido: **«Built-in MusicXML fetched successfully but UI remained indefinitely in preparation state during physical validation.»**

La etapa exacta era anterior a OSMD. En `next dev`, Strict Mode ejecutaba setup/cleanup/setup; el workspace llamaba `initialize()` y luego `dispose()` sobre la misma `ScoreSession`. El cleanup dejaba `disposed=true` de forma irreversible. Una selección manual todavía publicaba `loading`, pero el parser terminado no podía hacer commit porque `isCurrent()` rechazaba toda operación de una sesión disposed. El selector no se actualizaba y no existía transición terminal.

Los 7/7 Playwright anteriores usaban `next start` y los tests del workspace no envolvían la sesión completa en `<StrictMode>`, por lo que no ejercían esa secuencia de desarrollo.

Correcciones auditadas:

- lifecycle reiniciable `start/stop/start`; `dispose` ya no se usa como cleanup React;
- sesión inicial `idle` sin selección, spinner ni instancia OSMD;
- estados explícitos `fetching/validating/parsing/preparing` y `renderer-loading/rendering`, todos con salida `ready/error`;
- selección solicitada separada de la confirmada, selector operable y generaciones A/B;
- timeout y cancelación cooperativa para fetch, import dinámico y load del renderer;
- retry de fuente/renderer, disposición de resultados tardíos y preservación del score/SVG previo;
- verificación de contenedor conectado y SVG real antes de `ready`;
- trazas por etapa sólo en desarrollo y E2E adicional contra `next dev` con parser/MusicXML/OSMD reales.

La corrección automatizada está en **PASS**. La primera validación física/visual de Fase 3 queda registrada como **FAILED** y la revalidación posterior del 24 de agosto de 2026 como **PASS**: MusicXML carga, OSMD muestra la partitura, cursor y `ExpectedEvent` avanzan por Do/Re/Mi/Fa/Sol, y el NUX conserva su flujo MIDI independiente.

La arquitectura, subset, matriz de pruebas e instrucciones físicas están en [docs/PHASE-3-VALIDATION.md](./docs/PHASE-3-VALIDATION.md).

Regresión final de la corrección: lint/typecheck/build PASS, 275/275 pruebas Vitest, 7/7 flujos Playwright de producción y 1/1 flujo Playwright `next dev`/Strict Mode PASS, incluidos los cuatro flujos MIDI anteriores. Cobertura V8: 86.96% statements, 76.59% branches, 93.02% funciones y 87.07% líneas. Axe WCAG 2 A/AA pasa en temas claro/oscuro y la regresión de 320 px confirma overflow local. La revalidación visual/física de Fase 3 fue aprobada posteriormente por el usuario.

## Implementación y auditoría de Fase 4

- Fases 1–3: **PHYSICAL/VISUAL VALIDATION PASS**.
- Fase 4 core: **CORE PHYSICAL VALIDATION PASS** con el NUX real.
- Hotfix visual de nota incorrecta: **AUTOMATED VALIDATION PASS · PHYSICAL REVALIDATION PENDING**.
- Alcance implementado: evaluación de ataques por nota/acorde en Modo Aprendizaje, feedback correcta/incorrecta/parcial, contadores en memoria y avance automático.
- Fuera de alcance: ritmo, duración, early/late, metrónomo, puntuación de tempo o velocity y cualquier fase posterior.

El motor se separó en `PerformanceEvaluator` puro y `PracticeController`. Consume el `MidiEvent` normalizado que `MidiController` ya publicaba síncronamente y toma `ExpectedEvent` como target; no lee React, SVG ni OSMD. `PerformanceEvent` conserva timestamps MIDI/recepción, velocity, canal, generación e IDs para métricas futuras sin acoplar IndexedDB.

Política original auditada: acorde fijo de 300 ms gobernado por timestamp MIDI, verde 180 ms y rojo 500 ms. Fase 5 amplió únicamente la ventana de Aprendizaje a 800 ms para hacerla permisiva; el spread rítmico vive en otra política. Note Off, velocity cero y sustain no evalúan. Una nota extra no reinicia el acorde; duplicate Note On se bloquea por canal+pitch hasta Note Off. Los contadores distinguen ataques correctos, errores, extras y ExpectedEvents únicos.

Las carreras se protegen con generación y fingerprint de documento/mano/navegación/ExpectedEvent/notas. La revisión independiente encontró y se corrigieron antes del cierre: pérdida de un acierto al cambiar renderer/conexión, avance durante pausa, prioridad incorrecta del timestamp de recepción, runtime atrapado en props iniciales, rojo textual sin expiración, estado completado contradictorio y doble conteo al repetir un evento. Cada hallazgo recibió una regresión focal.

El teclado combina capas físicas/expected/feedback por diferencia simétrica. OSMD aplica feedback imperativo por `ScoreNote.id`; en acordes usa el índice VexFlow de cada cabeza, porque el grupo SVG es compartido. Un fallo de mapping publica diagnóstico, pero no altera evaluación ni avance.

La validación física confirmó Do correcto, verde y autoavance a Re, pero reveló que Re incorrecta conservaba el fondo de pulsación/reposo y sólo recibía un contorno rojo poco perceptible. La traza probó que `feedback=incorrect` sí sobrevivía a Note Off durante 500 ms. El hotfix da prioridad visual explícita al feedback mediante relleno, patrón, borde, `×` y nombre accesible, con regresión de estilo computado en claro/oscuro y protección contra timers obsoletos.

Regresión final:

```text
lint/typecheck/build: PASS
Vitest: 27 archivos, 317/317 pruebas PASS
Playwright producción: 9/9 PASS
Playwright next dev/Strict Mode: 1/1 PASS
Axe WCAG 2 A/AA: PASS
coverage: 88.14% statements · 78.63% branches · 93.61% functions · 88.23% lines
```

Arquitectura, políticas, matriz, riesgos e instrucciones físicas están en [docs/PHASE-4-VALIDATION.md](./docs/PHASE-4-VALIDATION.md).

## Límite tras el hotfix de Fase 4

El núcleo de Fase 4 está aprobado físicamente. La corrección visual automatizada permanece pendiente de revalidación con el NUX real; no se afirma lo contrario. Fases posteriores deben conservar Aprendizaje sin penalización temporal.

## Implementación y auditoría de Fase 5

- Fases 1–3: **PHYSICAL/VISUAL VALIDATION PASS**.
- Fase 4 core: **CORE PHYSICAL VALIDATION PASS**.
- Hotfix incorrecta de Fase 4: **AUTOMATED PASS · PHYSICAL REVALIDATION PENDING**.
- Fase 5: **AUTOMATED PASS · PHYSICAL VALIDATION PENDING**.

Se mantuvo `PracticeController` como estrategia exclusiva de Aprendizaje y se añadió `RhythmPracticeController` detrás de `PracticeRuntimeController`; cambiar de modo detiene una estrategia antes de iniciar la otra y reinicia posición sin recargar MusicXML ni desconectar MIDI. Las preferencias viven en una key propia y las escrituras se serializan para evitar que un slider rápido termine persistiendo un valor antiguo.

`PracticeClock` es timer-free y usa una fuente monotónica inyectable. Un solo wake de aplicación publica UI, procesa misses, mueve el cursor y alimenta el lookahead de Web Audio. La revisión independiente encontró y corrigió antes del cierre: tempo futuro aplicado retroactivamente, firma inicial tomada de un compás posterior, beat final ficticio, CC64 previo al primer ataque descartado, velocity-zero que no liberaba el latch del controlador, duración pendiente tras reset/disconnect, settings pausados sin rehidratar notas evaluadas, autoscroll que sólo comprobaba viewport pero no clipping interno, unísonos contados dos veces, cierre prematuro de la última ventana/duración, política de duración obsoleta tras cambiar preset en pausa y una carrera Start/Stop durante `AudioContext.resume()`.

El timeline integra mapas de tempo, cambios dentro de duraciones, 25–150%, compases, count-in y ties. Pitch/timing/duración son contratos independientes. Los presets centralizan tolerancia temporal, asociación, spread y ratios; los límites exactos y +1 ms están probados para los tres niveles. Una cola silenciosa separa final visual de final evaluable, por lo que no adelanta misses ni recorta un release posterior a la barra final. `DurationTracker` mide key y sounding, usa sustain efectivo y aborta reset, desconexión o Stop sin fabricar releases.

El metrónomo crea un único `AudioContext` lazy desde gesto de usuario, genera clicks locales diferenciados y no crea timers propios. Libera el contexto al desmontar, puede recrearlo tras el rehearsal de Strict Mode y rechaza un `resume()` obsoleto. La prueba `next dev`/Strict Mode verifica un solo contexto, un solo tick y un solo avance para un beat falso; el test de background demuestra que el dominio recupera posición por tiempo monotónico y no por cantidad de callbacks.

La UI separa Notas/Ritmo/Duración, anuncia early/late/missed/chord spread/duración en español y conserva claro/oscuro/forced-colors. Axe halló 4,48:1 en el subtítulo seleccionado; se elevó el contraste y las pasadas finales quedaron limpias.

Regresión final:

```text
lint/typecheck/build: PASS
Vitest unidad/integración: 37 archivos, 448/448 PASS
Playwright producción: 10/10 PASS
Playwright next dev/Strict Mode: 2/2 PASS
Axe WCAG 2 A/AA: PASS
coverage: 88.86% statements · 79.94% branches · 93.25% functions · 88.99% lines
```

La especificación completa, fórmulas, matriz y prueba física están en [docs/PHASE-5-VALIDATION.md](./docs/PHASE-5-VALIDATION.md). No se implementó ninguna funcionalidad posterior a Fase 5.
