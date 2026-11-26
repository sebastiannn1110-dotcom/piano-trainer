# Piano Trainer — plan maestro

Encargo activo: misión adjunta de Sebastián, 2026-10-18. Sustituye las restricciones de fases anteriores. Objetivo: aplicación personal local, sin cuenta ni servicios remotos, para Digital Piano / DREAM S.A.S. (NUX NPK-10). No se certificará hardware ni Windows mediante mocks.

Baseline: commit `128478f`, árbol limpio, raíz verificada `/ruta/a/piano-trainer`. Node 20.19.0, npm 10.8.2; Next 16.3.2, React 19.2.8, TypeScript 6.0.3, Dexie 4.4.5, OSMD 2.1.2. Se conserva package-lock.json. Leídas AGENTS.md y las guías instaladas de componentes cliente/servidor y Strict Mode.

## Secuencia y aceptación

1. H0: volver a ejecutar baseline dev/producción; trazar rojo hasta píxel; cubrir nota negra, ambos temas y solo pentagrama; eliminar pérdida de ataques durante verde; auditar Fase 5.
2. H1: dominio racional versionado y ocurrencias; MusicXML completo dentro del soporte declarado, MXL seguro, MIDI con revisión de conversión. No practicar silenciosamente notación no soportada.
3. H2: acordes progresivos/juntos, Interpretación, reloj/pedal/dinámica honestos, secciones/bucles/adaptación y pausas seguras.
4. H3: tres vistas, notas cayendo desde el timeline, zoom/pantalla completa y seguimiento sin recargar OSMD.
5. H4: Buscar canciones, repositorios locales, metadatos/historial/grabaciones, backup íntegro y restauración transaccional.
6. H5: preparación PDF/imágenes, cola OMR local real, revisión/editor/versiones. Ausencia del motor no bloqueará práctica.
7. H6: audio local y MIDI de salida, referencia/acompañamiento, grabaciones MIDI/audio con permisos separados.
8. H7: ejercicios parametrizados, lectura/memoria/exámenes, digitación/teoría, controles MIDI y atajos.
9. H8: regresión cruzada, rendimiento/recursos, seguridad, lanzadores Ubuntu/Windows y auditoría de cada fila.

Dependencias: H4 puede adelantar repositorios para H5/H6; H1 debe estabilizar identidad antes de persistir resultados. Cada requisito sigue inspección → aceptación → prueba reproducible → cambio → pruebas focales → regresión afectada → navegador → evidencia → siguiente. Cada hito integrado exige `npm run test:regression` aprobado.

## Límites de cierre

IMPLEMENTACIÓN COMPLETA exige todas las filas implementadas e integradas. AUTOMATED_PASS sólo se asigna con pruebas ejecutadas. MANUAL_PASS sólo con observación física explícita. Mantener pendientes y bloqueos en FEATURE-MATRIX.md y HANDOFF.md; no convertir límites de respuesta en finalización del producto.
