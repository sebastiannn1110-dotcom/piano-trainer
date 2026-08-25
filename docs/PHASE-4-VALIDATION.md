# Validación de Fase 4 — Motor de evaluación MIDI

## Estado

- **Fases 1–3 — PHYSICAL/VISUAL VALIDATION PASS.**
- **Fase 4 — AUTOMATED VALIDATION PASS.**
- **Fase 4 — PHYSICAL VALIDATION PENDING.**

La aprobación automatizada certifica el dominio, la integración, el renderer, el teclado y los flujos de navegador. No sustituye tocar el NUX NPK-10 real. Fase 4 sólo podrá declararse físicamente aprobada cuando el usuario confirme que una nota/acorde correcto mueve la partitura.

## Alcance

El único modo funcional es **Aprendizaje**. Compara ataques MIDI por altura, espera indefinidamente y no penaliza tiempo. Una respuesta incorrecta conserva el objetivo; una respuesta correcta confirma visualmente y avanza.

Quedan expresamente fuera: ritmo, duración, early/late, BPM, metrónomo, cuantización, rubato, puntuación de velocity, biblioteca, OMR, historial persistente, gamificación y profesor IA.

## Arquitectura

```text
Web MIDI
  → MidiController
  → MidiEvent normalizado (publicación síncrona)
  → PerformanceEvaluator ↔ EvaluationTarget / ExpectedEvent
  → EvaluationResult + PerformanceEvent
  → PracticeController
  ├─→ ScoreSession
  ├─→ VirtualKeyboardStore
  ├─→ ScoreRenderer / OSMD
  └─→ PracticeStatus accesible
```

`PerformanceEvaluator` vive en dominio y no conoce React, OSMD, SVG, IndexedDB ni el controlador MIDI. `PracticeController` es el orquestador: activa el target, conserva métricas, agenda feedback/avance y publica un snapshot inmutable para UI. La evaluación ocurre en la suscripción síncrona a eventos MIDI, antes del batching visual por `requestAnimationFrame`.

`ScoreSession` sigue siendo la fuente de `ExpectedEvent`. Sólo se amplió con una revisión monotónica de navegación y `restart()`; no se duplicó el modelo musical.

## Contrato del evaluador

Sólo un `Note On` nuevo con velocity mayor que cero crea un `PerformanceEvent` y un `EvaluationResult`:

- `correct`: ataque esperado aceptado; puede completar el evento.
- `partial`: parte válida de un acorde; expone matched/missing y deadline.
- `incorrect`: altura ajena al target; se clasifica como `incorrect` o `extra`.

Cada `PerformanceEvent` conserva ID/run/secuencia/generación, score y ExpectedEvent, IDs de notas esperadas, MIDI, canal, velocity, clasificación, si completó el evento, timestamp MIDI, timestamp de recepción, timestamp efectivo y latencia normalizada. El timestamp MIDI válido gobierna la ventana del acorde; recepción y reloj local son fallbacks monotónicos.

`Note Off`, `Note On velocity=0`, CC64/sustain, otros control changes y mensajes realtime no generan intentos. CC123 limpia el latch del canal y System Reset limpia todos los latches.

## Política de notas y acordes

- Ventana fija del acorde: **300 ms**, inclusiva en el límite.
- Se abre con la primera altura esperada válida y usa timestamps MIDI.
- El orden de las notas es libre.
- Una nota extra suma error/extra, pero no borra matches válidos ni extiende la ventana.
- Si vence la ventana, el parcial se limpia sin añadir otro error.
- Un `Note On` duplicado mientras la tecla sigue físicamente pulsada se ignora.
- `Note Off` rearma esa combinación canal+nota, incluso si el sonido continúa por sustain.
- Unísonos lógicos comparten pitch: un ataque marca todos los `noteIds` de esa altura.
- Feedback correcto antes de avanzar: **180 ms**.
- Feedback incorrecto: **500 ms**; después vuelve al prompt sin borrar el contador.

## Sustain

El estado físico/sounding sigue en el reducer MIDI ya validado. El evaluador sólo conserva un latch de ataques físicos:

```text
Note On → ataque evaluable
Note Off con pedal abajo → rearma la tecla, no evalúa
CC64 → cambia sustain visual/sonoro, no evalúa
nota que continúa sonando → no crea un acierto nuevo
```

Esto evita que una nota sostenida complete accidentalmente el ExpectedEvent siguiente. Un reataque físico real bajo pedal sí puede evaluarse después de su Note Off.

## Avance, pausa, reinicio y carreras

Cada target tiene generación y fingerprint con documento, revisión, estado, mano, revisión de navegación, posición, ExpectedEvent ID, note IDs y MIDI. Todos los callbacks diferidos revalidan esa identidad.

- Navegación manual o cambio de partitura/mano cancela parciales, feedback y timers viejos.
- Un acierto agenda exactamente un avance; el último evento marca `Ejercicio completado` sin navegar fuera del timeline.
- Pausar conserva el teclado físico y bloquea evaluación/avance. Si ya había un acierto confirmado, el avance queda pendiente y ocurre una sola vez al reanudar.
- Reiniciar vuelve al primer evento, limpia métricas/eventos/feedback y no recarga MusicXML ni desconecta MIDI.
- Desconectar limpia latches y parciales. Un acierto ya aceptado no queda varado durante los 180 ms de confirmación.
- `Recorrer` suspende evaluación; al cambiar su posición el target se resincroniza.
- `start → stop → start` es idempotente y no duplica suscripciones bajo Strict Mode.

## Contadores

Se conservan en memoria durante el run:

- `correctAttempts`: ataques esperados aceptados, incluidos parciales de acorde.
- `incorrectAttempts`: ataques incorrectos y extras.
- `extraNotes`: subconjunto de errores ocurrido ante un acorde.
- `completedEvents`: ExpectedEvents únicos completados dentro del run.
- `totalEvents`: tamaño del timeline visible.

```text
accuracy = correctAttempts / (correctAttempts + incorrectAttempts)
```

Antes del primer intento, accuracy es `null` y la UI muestra `—`; nunca se fabrica 100%. Repetir manualmente un ExpectedEvent aumenta los intentos, pero no duplica `completedEvents`.

## Feedback visual y accesible

- Esperada: morado + borde discontinuo + `◎`.
- Correcta: verde + borde doble + `✓`.
- Incorrecta: rojo + borde sólido + `×`.
- Pulsada: azul + geometría de tecla presionada.
- Sustain: azul + patrón discontinuo + `S`.

El teclado combina `physical`, `expected` y `feedback` sin reemplazar capas. `VirtualKeyboardStore` calcula diferencias y sólo ensucia/notifica las notas que cambian; no rerenderiza las 88 teclas por cada paquete.

OSMD recibe IDs estables, no decisiones musicales. En acordes VexFlow comparte un grupo SVG; el adaptador usa `vfnoteIndex` para decorar cada cabeza individual, de modo que C y E pueden quedar verdes mientras G continúa morada. El cambio es imperativo y no vuelve a cargar/renderizar la partitura. Una nota extra no crea un símbolo falso.

La UI publica nombres españoles, símbolos y una región `aria-live`. Si el dominio acepta una nota que OSMD no logra mapear, evaluación y avance continúan y aparece `Evaluación correcta; mapping visual no disponible`.

## Matriz automatizada

Vitest cubre, entre otros:

- correcta, incorrecta, varios errores y recuperación;
- acordes en cualquier orden, extra, ventana exacta 300/301 ms y expiración;
- timestamp MIDI distinto del timestamp de recepción;
- Note Off, velocity cero, duplicate Note On, sustain, CC123 y reset;
- A0/C8, unísonos y cambio de target con ID reutilizado;
- avance a 180 ms, rojo a 500 ms, navegación/reinicio/cambio de score;
- pausa durante confirmación, disconnect/reconnect y final del ejercicio;
- conteo único al repetir manualmente un ExpectedEvent;
- Strict Mode y reemplazo de MIDI/session inyectados;
- actualización diferencial del teclado y coexistencia de capas;
- mapping OSMD individual de acorde sin rerender y fallo visual no fatal.

Playwright producción cubre:

1. Flujo MIDI previo completo, puerto inicialmente `connected / closed`, apertura real, sustain y reconexión.
2. Incorrecta sin avance y correcta con autoavance.
3. Pausa, reinicio, cinco notas y final 5/5.
4. Acorde parcial, extra, completo, tres cabezas OSMD correctas y Axe con feedback visible.
5. Regresiones MusicXML/import/manos/zoom, responsive 320 px, claro/oscuro y Axe.

Playwright `next dev` usa MusicXML, parser, import dinámico, OSMD y SVG reales bajo Strict Mode. Comprueba D4 incorrecta, C4 correcta, un único avance y contadores 1/1 sin doble suscripción.

## Resultados automatizados — 24 de agosto de 2026

```text
lint: PASS — 0 warnings
typecheck: PASS
Vitest: PASS — 27 archivos, 316/316 pruebas
build: PASS — Next.js 16.3.2; rutas estáticas / y /_not-found
Playwright producción: PASS — 9/9 flujos Chromium
Playwright next dev/Strict Mode: PASS — 1/1 flujo Chromium
Axe WCAG 2 A/AA: PASS en los flujos cubiertos
npm run test:regression: PASS
git diff --check: PASS
```

Cobertura V8 global:

```text
Statements 88.11% · Branches 78.58% · Functions 93.61% · Lines 88.21%
```

Cobertura focal (`statements · branches · functions · lines`):

```text
PerformanceEvaluator 95.83% · 92.00% · 95.45% · 95.78%
PracticeController   94.27% · 87.23% · 97.61% · 94.55%
PracticeStatus       94.11% · 91.66% · 100%   · 93.93%
```

Comandos auditados:

```bash
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run build
npm run test:e2e:run
npm run test:e2e:dev
npm run test:regression
```

## Validación física simple con el NUX

1. Conecta y enciende el NUX por USB.
2. Ejecuta `npm run dev` y abre `http://localhost:3000` en Chrome.
3. Elige **Ejercicio de prueba — Do Re Mi**.
4. Pulsa **Permitir acceso MIDI** y selecciona **Digital Piano**. Confirma **Piano conectado**, puerto `open` y listener activo. No busques obligatoriamente el nombre `NUX NPK-10`.

### Caso 1 — incorrecta

La partitura espera **Do**. Toca **Re**.

- Re debe verse roja con `×`.
- Do sigue morada/esperada.
- La partitura no avanza.
- Errores sube a 1.

### Caso 2 — correcta y avance

Suelta Re y toca **Do**.

- Do debe verse verde con `✓`.
- Tras una confirmación breve, la partitura avanza automáticamente a **Re**.
- Aciertos sube a 1.

### Caso 3 — acorde

Elige **Ejercicio de prueba — Do Mi Sol**. Toca **Do + Mi** casi a la vez.

- Do y Mi quedan verdes.
- Sol sigue esperada.
- No avanza ni termina todavía.

Sin superar aproximadamente 300 ms desde la primera nota, toca **Sol**. Las tres deben quedar verdes y debe aparecer **Ejercicio completado**.

### Caso 4 — sustain

Reinicia el ejercicio de acorde, pisa sustain y repite Do + Mi + Sol. Suelta físicamente las teclas manteniendo el pedal:

- el teclado puede mostrarlas sostenidas;
- sustain/Note Off no deben crear intentos ni falsos avances;
- sólo nuevos ataques físicos cuentan;
- al soltar el pedal, desaparece la capa sostenida.

Prueba además **Pausar evaluación**: las teclas físicas deben seguir moviéndose, pero no debe aparecer correcta/incorrecta ni avanzar. Al reactivar, suelta y vuelve a atacar la nota para evaluarla.

## Riesgos y límites pendientes

- La validación física de Fase 4 sigue pendiente; los mocks no sustituyen el timing del NUX/Chrome real.
- La ventana inicial de acorde es 300 ms y puede ajustarse tras esa validación, sin cambiar el dominio.
- Durante los 180 ms verdes no se almacena play-ahead: un ataque anticipado del evento siguiente se ignora y debe reatacarse.
- Dos notas consecutivas iguales requieren Note Off y un nuevo ataque físico.
- Completar manualmente el último target termina el ejercicio aunque se hayan omitido eventos; el resumen `completedEvents / totalEvents` conserva la diferencia.
- Estadísticas y `PerformanceEvent[]` viven sólo en memoria.
- Repeats, tuplets complejos y metadata de mano conservan las limitaciones documentadas en Fase 3.
- OSMD 2.1.2 está fijado; su mapping gráfico permanece encapsulado y cubierto por regresión.

## Commits

```text
da40ca3 feat(practice): add MIDI evaluation engine
8ba1226 test(practice): cover phase 4 evaluation flows
docs(practice): record phase 4 validation (este documento)
```

El hash del commit de documentación se informa en la entrega final porque contiene esta propia lista.

## Confirmación de alcance

No se implementaron ritmo, duración, early/late, metrónomo, tempo score ni velocity score. El estado final es:

```text
Fase 4:
AUTOMATED VALIDATION PASS
PHYSICAL VALIDATION PENDING
```
