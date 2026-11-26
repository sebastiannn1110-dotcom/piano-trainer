# Informe de validación

Fecha del usuario: 2026-10-18, America/Bogota. Entorno: Ubuntu/Linux, Node 20.19.0, npm 10.8.2. Commit inicial `128478f`, sin cambios del usuario. No se ha realizado una prueba física nueva ni una ejecución Windows.

## Baseline en ejecución

`npm run test:regression` iniciado antes de editar código. Log provisional `/tmp/piano-baseline.log`. Incluye lint, typecheck, unidad/integración, build, Playwright producción y next dev/Strict Mode. Resultados por registrar cuando finalice.

## Hallazgos comprobados por inspección

- `PracticeController.scheduleCorrectAdvance` retrasa target 180 ms; `PerformanceEvaluator.completed` descarta ataques durante ese intervalo. Requisito de secuencias rápidas incumplido en baseline.
- Teclado tiene relleno rojo/verde y pruebas de estilo calculado. Ampliar prueba a negras y solo pentagrama; no presumir validación física.
- Ritmo tiene reloj monotónico, asociación separada de tolerancia, count-in y metrónomo; completar auditoría de políticas y casos de Fase 5.
- No hay importadores MXL/MIDI, persistencia de canciones, OMR ni grabaciones. La matriz conserva ese alcance.
- No se encuentran ejecutables audiveris/java mediante `command -v`.
