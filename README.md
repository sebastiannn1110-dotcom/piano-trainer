# Piano Trainer

Aplicación local de aprendizaje de piano optimizada para un NUX NPK-10 por USB MIDI. Esta entrega cubre exclusivamente las fases 0–4: base técnica, Web MIDI, teclado virtual, pentagrama MusicXML interactivo y evaluación de notas/acordes en Modo Aprendizaje. No incluye ritmo, duración, puntuación temporal, biblioteca, OMR ni profesor IA.

## Qué funciona

- Detección honesta de compatibilidad, contexto seguro y estado del permiso MIDI.
- Solicitud de acceso iniciada por el usuario y sin solicitar SysEx.
- Enumeración de entradas, identificación conservadora del NUX NPK-10 y selección manual cuando hay ambigüedad.
- Apertura explícita y verificada (`connected / open`), listener único, desconexión, hot-plug, reconexión y restauración de la selección mediante IndexedDB.
- «Desconectar y olvidar» persiste la decisión y evita una reapertura automática hasta que se vuelva a elegir una entrada.
- Lectura en tiempo real de notas, velocidad, canal, sustain, notas pulsadas/sonando, bytes y métricas del navegador.
- Parser normalizado para mensajes de canal y sistema en tiempo real; Note On con velocidad cero se interpreta como Note Off.
- Teclado completo de 88 teclas, A0–C8, con blancas/negras, acordes y nombres de referencia.
- Distinción visual y accesible entre tecla físicamente pulsada y nota sostenida por pedal.
- Actualización por tecla: los eventos se agrupan por frame y solo notifican a las notas cuyo estado cambió.
- Capas independientes para nota esperada, pulsación física, sustain, correcta e incorrecta, con símbolos/bordes además del color.
- Diagnóstico visible de dispositivo, fabricante, estado físico, puerto, listener y contador de eventos.
- Tema claro/oscuro, diseño adaptable y estados de error accionables.
- Parser MusicXML propio con Score/Part/Staff/Measure, notas/silencios, tiempo racional e IDs estables.
- Pentagrama real mediante OSMD, gran pentagrama, cursor esperado, navegación manual/automática por tempo, compases, manos y zoom persistido.
- Timeline `ExpectedEvent[]` renderer-independent que agrupa acordes y alimenta el evaluador sin leer SVG.
- Importación segura `.musicxml`/`.xml`, ejercicios originales incluidos y preservación transaccional del score anterior ante error.
- `PerformanceEvaluator` puro para ataques MIDI y `PracticeController` protegido por generaciones para feedback, pausa, reinicio y autoavance.
- Notas incorrectas en rojo sin avance; notas correctas en verde con autoavance; acordes parciales en orden libre dentro de 300 ms.
- Note Off, velocity cero y sustain no generan intentos; duplicados físicos se ignoran hasta el reataque.
- Contadores en memoria para aciertos, errores, extras, eventos completados y precisión.
- Feedback por cabeza de nota en OSMD sin rerenderizar la partitura y actualización diferencial por tecla en el piano virtual.

La aplicación no envía MIDI, no escucha salidas y no usa SysEx.

## Requisitos

- Node.js 20.9 o superior.
- Chrome o Edge reciente en un sistema con Web MIDI disponible.
- `localhost` o HTTPS; Web MIDI no funciona en un contexto HTTP inseguro.
- NUX NPK-10 conectado por USB.

## Desarrollo

```bash
npm install
npm run dev
```

Abre `http://localhost:3000`, concede acceso MIDI y elige la entrada del piano. Puede aparecer como `Digital Piano` / `DREAM S.A.S.` en vez de `NUX NPK-10`; la selección se conserva solo en el perfil local del navegador.

## Arquitectura

```text
src/app                              Página y shell de Next.js
src/features/midi/domain             Parser y estado musical puros
src/features/midi/infrastructure     Adaptador Web MIDI y doble de pruebas
src/features/midi/application        Controlador de conexión y diagnóstico
src/features/midi/ui                 Interfaz de conexión y diagnóstico
src/features/keyboard/domain         Rango, geometría y capas visuales
src/features/keyboard/application    Store MIDI incremental por tecla
src/features/keyboard/ui             Teclado React responsive y accesible
src/features/score/domain            Modelo musical, tiempo, timeline y navegación
src/features/score/infrastructure    Parser/validador y adaptador OSMD aislado
src/features/score/application       Sesión de práctica, catálogo y preferencias
src/features/score/ui                Pentagrama, controles e integración expected
src/features/practice/domain         Evaluación pura, resultados y PerformanceEvent
src/features/practice/application    Orquestación, métricas, timers y autoavance
src/features/practice/ui             Modo Aprendizaje y feedback accesible
src/core/storage                     Repositorio y schema de IndexedDB
public/scores                        Fixtures y ejercicios MusicXML originales
e2e                                 Flujos completos de navegador
```

El callback MIDI publica eventos de dominio de forma síncrona. El teclado reutiliza el mismo reducer de performance, consolida ráfagas con `requestAnimationFrame` y mantiene una suscripción por nota; un acorde de tres notas no vuelve a renderizar las otras 85 teclas.

## Comprobaciones

```bash
npm run lint
npm run typecheck
npm run test
npm run test:coverage
npm run build
npm run test:e2e:run
npm run test:e2e:dev
```

La regresión completa se ejecuta con `npm run test:regression`.

Las pruebas de navegador usan una implementación Web MIDI inyectada que comienza en el estado real `connected / closed` y sólo entrega eventos después de `open()`. Con el NUX físico quedaron validadas las Fases 1–3: USB, ALSA, descubrimiento Web MIDI, apertura real, listener, eventos, acordes, sustain, teclado virtual, reconexión y pentagrama. La evidencia MIDI está en [docs/MIDI-VALIDATION.md](./docs/MIDI-VALIDATION.md).

Estado tras el hotfix: 317 pruebas Vitest en 27 archivos, 9 flujos Playwright de producción y 1 flujo `next dev`/Strict Mode, todos aprobados. La cobertura V8 es 88.14% de statements, 78.63% de branches, 93.61% de funciones y 88.23% de líneas. Fases 1–3 tienen validación física/visual PASS; el núcleo de Fase 4 tiene validación física PASS; el hotfix visual de nota incorrecta tiene validación automatizada PASS y revalidación física pendiente.

Para verificar la Fase 2 con el piano físico, sigue [la secuencia exacta de validación](./docs/PHASE-2-VALIDATION.md). La evidencia de Fase 3 está en [PHASE-3-VALIDATION.md](./docs/PHASE-3-VALIDATION.md). Para aprobar físicamente notas, acordes, sustain y autoavance de Fase 4, usa [PHASE-4-VALIDATION.md](./docs/PHASE-4-VALIDATION.md).

## Privacidad

No hay login, backend remoto ni telemetría. Las preferencias MIDI y de partitura se guardan localmente en IndexedDB; los XML importados no se persisten. La actividad MIDI visible conserva como máximo 24 filas y los `PerformanceEvent`/contadores de evaluación sólo viven en memoria durante la sesión.

Consulta [AUDIT.md](./AUDIT.md) para las decisiones, limitaciones y hallazgos iniciales.
