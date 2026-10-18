# Validación de Fase 5 — Ritmo, duración, metrónomo y velocidad

## Estado

- **Fases 1–3 — PHYSICAL/VISUAL VALIDATION PASS.**
- **Fase 4, núcleo — CORE PHYSICAL VALIDATION PASS.**
- **Fase 4, hotfix visual incorrecta — AUTOMATED PASS · PHYSICAL REVALIDATION PENDING.**
- **Fase 5 — AUTOMATED VALIDATION PASS · PHYSICAL VALIDATION PENDING.**

La aplicación incorpora dos estrategias separadas y funcionales: **Aprendizaje** y **Ritmo**. Aprendizaje conserva el comportamiento validado de Fase 4: espera indefinidamente, no penaliza tiempo ni duración y avanza sólo tras completar la nota o acorde correcto. Ritmo usa un reloj musical monotónico y avanza aunque el pianista no toque.

No se implementó Fase 6 ni Modo Interpretación, puntuación de dinámica/velocity, biblioteca, OMR, PDF/fotos, historial avanzado, adaptación automática o práctica avanzada por compases.

## Arquitectura

```text
MusicXML / Score / ExpectedEvent[]
  → buildRhythmTimeline (tempo, compases, beats, count-in, duraciones)
  → PracticeClock (performance.now inyectable; sin timers propios)
  → RhythmPracticeController (único wake de 50 ms)
     ├─ RhythmEvaluator (pitch + timing + chord spread)
     ├─ DurationTracker (tecla física + sounding con sustain)
     ├─ WebAudioMetronome (solo salida; scheduler externo)
     ├─ ScoreSession.goToExpectedEventIndex (cursor idempotente)
     ├─ VirtualKeyboardStore (actualización diferencial)
     └─ snapshot inmutable para React

PracticeRuntimeController
  ├─ estrategia Learning / PracticeController
  ├─ estrategia Rhythm / RhythmPracticeController
  └─ preferencias locales aisladas y serializadas
```

React observa snapshots; no calcula precisión musical. Mover el cursor llama `setExpected()` de forma imperativa y no recarga MusicXML ni ejecuta `osmd.render()` por pulso. Si el cursor sale del viewport o del contenedor interno con overflow, se usa `scrollIntoView({ block: "nearest", inline: "nearest" })`, suave salvo que el usuario prefiera movimiento reducido.

El final visual y el final de evaluación están separados. Si la última nota necesita completar su ventana de asociación o duración, el timeline añade una cola silenciosa exacta: no inventa beats ni clicks, pero todavía acepta el timestamp MIDI válido y mide un Note Off o pedal posterior a la barra final. Los unísonos escritos en varias voces/staves se convierten en un único objetivo físico y conservan todos sus `ScoreNote.id` para feedback gráfico.

## PracticeClock y fuente de tiempo

`PracticeClock` no crea `setInterval`, `setTimeout` ni `requestAnimationFrame`. Proyecta posición desde un único origen monotónico:

```text
elapsed = accumulatedBeforeResume + performance.now() - activeSince
```

Soporta `start`, `pause`, `resume`, `stop`, `restart`, cambio de timeline y proyección de timestamps MIDI. Pausar congela tiempo musical aunque el reloj falso o una pestaña en background avancen varios segundos. Al reanudar se crea un origen nuevo sin sumar el tiempo pausado.

El controlador posee un único wake de 50 ms para publicar UI, recoger misses, mover cursor y preparar audio con 120 ms de lookahead. Si Chrome ralentiza ese wake en background, la siguiente ejecución deriva la posición del tiempo monotónico real; no cuenta callbacks y no acumula drift.

## BPM, mapa de tempo y velocidad

Para cada segmento:

```text
effectiveBpm = originalBpm × speedPercent / 100
durationMs = quarterBeats × 60 000 / effectiveBpm
```

Ejemplos verificados:

```text
120 BPM → negra de 500 ms
60 BPM  → negra de 1 000 ms
120 BPM al 50% → 60 BPM efectivos → negra de 1 000 ms
80 BPM al 50%  → 40 BPM efectivos → negra de 1 500 ms
```

El rango es **25–150%**, con botones 25/50/75/100 y slider continuo. Se muestran tempo original y efectivo. La velocidad puede cambiar antes de iniciar o durante pausa; el playhead conserva el mismo beat y el evaluador restaura notas ya resueltas para no duplicar aciertos/misses. Si queda una nota física o sostenida pendiente, los ajustes de timeline permanecen bloqueados hasta soltar tecla y pedal.

Los cambios MusicXML se integran por segmentos, incluso cuando una nota cruza un cambio de tempo. Una dirección cuyo onset es posterior a beat 0 no se aplica retroactivamente; antes se usa el fallback documentado de **120 BPM**. Un cambio declarado exactamente en beat 0 sí gobierna desde el inicio.

Modo, velocidad, metrónomo, volumen, count-in y preset se guardan en `practice.rhythm.preferences`, separado de MIDI y preferencias de partitura. Las escrituras rápidas se serializan para garantizar last-write-wins.

## Count-in y metrónomo

El count-in es exactamente un compás según la firma inicial:

- 4/4: cuatro clicks;
- 3/4: tres clicks;
- 6/8: seis pulsos de corchea;
- otras firmas válidas usan su número y unidad de beat.

El score comienza después del count-in y no se generan misses durante esa entrada. El primer pulso de cada compás usa acento.

`WebAudioMetronome`:

- crea `AudioContext` de forma lazy desde gesto de usuario;
- reutiliza una sola instancia;
- genera osciladores locales, sin archivos ni red;
- usa 1600 Hz/65 ms para acento y 1000 Hz/45 ms para pulso regular;
- aplica volumen 0–100%;
- no posee timers: recibe deadlines del controlador/PracticeClock;
- silencia fuentes pendientes al pausar, detener, cambiar de modo o desmontar;
- libera su `AudioContext` al desmontar y puede recrearlo durante el ensayo setup/cleanup/setup de Strict Mode sin duplicarlo.

Si Web Audio no está disponible o autoplay bloquea `resume()`, la práctica rítmica sigue funcional, la UI no inventa que el audio está listo y anuncia el problema mediante un estado accesible.

## Asociación, pitch y timing

Cada `Note On` válido conserva `expectedOnsetMs`, `actualAttackMs` y:

```text
timingOffsetMs = actualAttackMs - expectedOnsetMs
negativo = anticipado
positivo = tarde
```

Pitch y timing son dimensiones independientes. Do correcto 220 ms tarde sigue siendo `pitch=correct`, `timing=late`; nunca se presenta como altura equivocada. Un ataque con otra altura dentro de la ventana es `incorrect`; fuera de toda ventana es `extra`. Una nota pendiente cuyo límite fue superado es `missed` una sola vez y el reloj continúa.

Políticas centralizadas e inclusivas:

| Preset | A tiempo | Asociación | Spread de acorde | Duración sounding correcta |
| --- | ---: | ---: | ---: | ---: |
| Principiante | ±250 ms | ±500 ms | ≤200 ms | 50–150% |
| Normal | ±150 ms | ±350 ms | ≤120 ms | 70–130% |
| Estricto | ±80 ms | ±250 ms | ≤70 ms | 85–115% |

La ventana de asociación es deliberadamente mayor que la tolerancia: permite identificar una nota con pitch correcto como early/late. Los límites exactos son aceptados; un milisegundo adicional cruza de categoría.

Una nota final no se vuelve `missed` al llegar simplemente a la barra final: sólo después de superar su deadline real. Un paquete entregado tarde por el navegador conserva su timestamp monotónico y puede asociarse si ese timestamp estaba dentro de la ventana.

## Acordes

Las políticas están separadas:

- Aprendizaje usa una ventana permisiva configurable de **800 ms** y permite completar el acorde progresivamente.
- Ritmo calcula `spreadMs = último ataque - primer ataque` y usa 200/120/70 ms según preset.

Un acorde incompleto queda `pending`; completo queda `withinTolerance` o `tooWide`. Si es demasiado abierto, la UI anuncia, por ejemplo, `Acorde demasiado separado: 180 ms (máximo 120 ms)` sin convertir sus alturas correctas en notas equivocadas.

Si MusicXML escribe el mismo unísono en dos voces o pentagramas, una sola tecla física resuelve ambas cabezas, produce una sola medición/duración y no crea un `missed` duplicado.

## Duración y sustain

`DurationTracker` conserva por nota:

- `physicalKeyDurationMs`: Note On → Note Off físico;
- `effectiveSoundingDurationMs`: Note On → fin real del sonido según sustain;
- duración esperada, clasificación y razón de cierre.

Fase 5 puntúa la duración sounding. Si el pedal está abajo, un Note Off temprano sólo registra la liberación física; la medición termina al liberar sustain. También funciona si CC64 llegó antes del primer Note On. Velocity 0 se interpreta como Note Off y rearma el latch para un reataque inmediato.

CC120/CC123, reset y desconexión no dejan notas colgadas. Reset/desconexión abortan una duración pendiente como `not-evaluated`: no fabrican un release ni un error corto. La desconexión pausa automáticamente el reloj; tras reconectar, el usuario decide cuándo reanudar.

El pedal ya presionado antes de pulsar **Iniciar** se reconstruye desde el snapshot MIDI. Un release posterior al final visual conserva su timestamp real; por ejemplo, una duración esperada de 1000 ms liberada a 1800 ms se registra como 1800 ms y `long`, no se recorta en la barra final. **Detener** también cierra cualquier duración pendiente como `not-evaluated`.

Las cadenas de ties MusicXML agregan su duración sounding en el ataque raíz y no crean ataques nuevos en los `tie.stop`.

## Transporte y cursor

- **Iniciar:** prepara audio opcional, reinicia datos de run y comienza count-in/score.
- **Pausar:** congela reloj, cursor, misses y metrónomo; el teclado MIDI físico continúa visible.
- **Reanudar:** continúa desde el mismo beat si el piano sigue conectado.
- **Reiniciar:** vuelve al comienzo, limpia evaluaciones/misses/duraciones y conserva score/MIDI/preferencias.
- **Detener:** vuelve a idle sin descargar la partitura ni cerrar el piano.

En Ritmo el cursor deriva del reloj y no espera aciertos. En Aprendizaje el cursor conserva el autoavance por respuesta correcta de Fase 4.

## PerformanceEvent y puntajes

`PerformanceEvent` mantiene compatibilidad de Fase 4 y añade modo, ID de evaluación rítmica, `scoreNoteId`, pitch, onset esperado/real, offset, timing, duración esperada, duración física/sounding y resultado. Aprendizaje rellena explícitamente `not-evaluated` para timing/duración; no fabrica ceros.

Fórmulas actuales:

```text
Note Accuracy = correctPitch / (correctPitch + incorrectPitch + extras + missedNotes)

Por nota rítmica asociada:
  1.0 dentro de tolerancia
  decaimiento lineal hasta 0.0 en el borde de asociación
  missed = 0.0
Rhythm Accuracy = promedio de esos valores

Por duración medida:
  durationValue = min(actual, expected) / max(actual, expected)
  missed = 0.0
Duration Accuracy = promedio de esos valores
```

Ataques incorrectos/extras no se reinterpretan como timing correcto. Duraciones abortadas/no evaluadas se excluyen. La UI presenta por separado Notas, Ritmo y Duración, además de a tiempo, anticipadas, tardías y omitidas.

## UI y accesibilidad

- Selector `Aprendizaje | Ritmo` con explicación corta.
- Tempo original/efectivo, presets/slider, metrónomo, volumen, count-in y tolerancia.
- Transporte y posición de compás/pulso.
- Feedback en español mediante texto, símbolos y `aria-live=polite`.
- Estados `early`, `late`, `missed`, duración y chord spread no dependen sólo del color.
- El resumen final enumera Correctas, Incorrectas, Omitidas, Extras, Anticipadas y Tardías.
- Un fallo al activar el audio del metrónomo se anuncia con texto y `aria-live`, no sólo mediante el checkbox.
- Modo claro/oscuro, forced colors, responsive y foco visible.
- Aprendizaje no muestra métricas temporales irrelevantes.

La auditoría Axe de la nueva UI detectó inicialmente 4,48:1 en el subtítulo del modo seleccionado. Se reforzó el foreground y las pasadas finales claro/oscuro quedaron sin infracciones WCAG 2 A/AA detectadas.

## Matriz automatizada

Vitest/integración cubre:

- 60/120 BPM, 25/50/100/150%, mapas de tempo y cambios durante notas;
- firmas 4/4, 3/4, 6/8 y 2/2; count-in exacto y acentos;
- reloj fake, pausa de 5 s, background jump, restart e idempotencia;
- early/onTime/late en límites exactos, missed único y pitch separado;
- acordes parciales/completos/extra y spread exacto/+1 ms en tres presets;
- duración short/ok/long en límites de tres presets;
- sustain previo/posterior al ataque, velocity 0, reataque, reset y disconnect;
- pedal ya pulsado antes de Start, release largo tras la barra final y Stop sin duración fabricada;
- unísonos multivoz como un solo objetivo físico y feedback para todas sus cabezas;
- cola final de asociación, deadline exacto y timestamp MIDI entregado después del wake;
- cancelación de Start mientras `AudioContext.resume()` está pendiente;
- liberación/recreación de Web Audio bajo cleanup y Strict Mode;
- runtime de modos, preferencias IndexedDB, carreras de persistencia y warnings;
- transporte, feedback español, métricas, ARIA y controles bloqueados/desbloqueados;
- ties, navegación de cursor idempotente y autoscroll sin rerender OSMD;
- toda la regresión de Fases 1–4.

Playwright producción usa tiempo monotónico falso sin esperas musicales largas. En `do-re-mi` al 50% verifica cuatro clicks de entrada, pausa congelada, C a tiempo, D 250 ms anticipada, E a tiempo, F 250 ms tarde, G omitida, finalización y puntajes 80%/60%/76,7%. También comprueba tick/acento lógico, una sola instancia de AudioContext, frecuencias distintas, persistencia tras reload y Axe claro/oscuro.

Playwright `next dev`/Strict Mode comprueba que avanzar exactamente 750 ms a 80 BPM produce un solo movimiento C→D, un único miss, un incremento de tick y un solo AudioContext; una pausa posterior no avanza aunque el reloj falso salte 5 s.

## Resultados automatizados

La matriz final se registra tras ejecutar, sin omitir pasos:

```bash
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run build
npm run test:e2e:run
npm run test:e2e:dev
npm run test:regression
git diff --check
```

Resultado final del 18 de octubre de 2026:

```text
lint: PASS — 0 warnings
typecheck: PASS
Vitest unidad/integración: PASS — 37 archivos, 448/448 pruebas
build: PASS — Next.js 16.3.2; rutas estáticas / y /_not-found
Playwright producción: PASS — 10/10 flujos Chromium
Playwright next dev/Strict Mode: PASS — 2/2 flujos Chromium
Axe WCAG 2 A/AA: PASS en claro, oscuro y los flujos cubiertos
npm run test:regression: PASS
git diff --check: PASS
```

Cobertura V8 global:

```text
Statements 88.86% (4429/4984)
Branches   79.94% (2850/3565)
Functions  93.25% (926/993)
Lines      88.99% (4344/4881)
```

Commits separados:

```text
d35973f fix(practice): keep incorrect note feedback visible
ad3260d feat(practice): add rhythm duration and metronome training
```

El commit documental que contiene esta propia lista se informa en la entrega final.

## Validación física extremadamente simple

### Hotfix de Fase 4

1. Conecta el NUX, carga **Ejercicio de prueba — Do Re Mi**, concede MIDI y selecciona **Digital Piano**.
2. Deja **Aprendizaje** seleccionado. La partitura espera **Do**.
3. Toca **Re** y suéltala enseguida.
4. Re debe verse roja con `×` aproximadamente medio segundo; Do sigue esperada y no hay avance.
5. Toca Do. Debe verse verde con `✓` y avanzar solo a Re.

No marques el hotfix físico como aprobado si Re no conserva el rojo después de soltarla.

### Ritmo al 50% — prueba básica Do–Re–Mi

1. En el mismo ejercicio, cambia a **Ritmo**.
2. Pulsa **50%**, activa **Metrónomo**, deja **Cuenta de entrada · 1 compás** y tolerancia **Normal**.
3. Pulsa **Iniciar ritmo**. No toques durante los cuatro clicks de entrada.
4. Cuenta esos cuatro clicks. **Toca Do con el quinto click**, que es el primer click fuerte de la partitura.
5. Toca **Re con el sexto click** y **Mi con el séptimo**.
6. Suelta cada tecla justo antes de tocar la siguiente; el intervalo es lento, aproximadamente 1,5 s por negra.
7. Debes ver Do, Re y Mi como pitch correcto; cada una indica `A tiempo`, `Anticipada` o `Tarde` por separado. El cursor avanza incluso si no tocas.
8. Para probar el contraste, reinicia y toca Re entre dos clicks: debe decir anticipada o tarde, pero no «nota equivocada» si Re era el pitch esperado.

Comprobaciones adicionales, después de aprobar Do–Re–Mi:

- continúa con Fa y Sol o espera para comprobar `Omitida` y el resumen de tres puntajes;
- para sustain, toca Do en el click, pisa pedal, suelta Do pronto y libera el pedal cerca del click siguiente: debe usar duración sounding;
- desconecta el USB durante Ritmo: debe pausar automáticamente. Reconecta `Digital Piano` y pulsa **Reanudar**; no debe saltar tiempo ni fabricar misses durante la pausa.

En la sesión local abierta para esta entrega usa `http://localhost:3897`. Si más adelante ejecutas sólo `npm run dev` sin puerto explícito, la URL predeterminada vuelve a ser `http://localhost:3000`.

## Riesgos pendientes

- Fase 5 requiere validación física con el NUX; la automatización no certifica latencia perceptual ni salida acústica.
- Web Audio depende de la política de autoplay y del dispositivo de audio del navegador; el motor MIDI/rítmico sigue funcionando si el click no puede sonar.
- El wake de UI es de 50 ms; la clasificación usa timestamps monotónicos exactos, pero el texto/cursor puede aparecer hasta un frame/wake después.
- Repeats no se expanden y tuplets/ornamentos complejos conservan los límites MusicXML de Fase 3.
- Los scores y `PerformanceEvent[]` viven en memoria; no hay historial persistente.
- No existe compensación calibrada de latencia MIDI/acústica por dispositivo en esta fase.
- El wake de 50 ms recorre snapshots/historiales en memoria; es holgado para los ejercicios incluidos, pero partituras excepcionalmente largas deberán perfilarse antes de ampliar la biblioteca.

## Confirmación de alcance

```text
Fases 1–3: PHYSICAL/VISUAL PASS
Fase 4 core: PHYSICAL PASS
Fase 4 hotfix incorrecta: AUTOMATED PASS · PHYSICAL REVALIDATION PENDING
Fase 5: AUTOMATED PASS · PHYSICAL VALIDATION PENDING
```

No se avanzó más allá de Fase 5.
