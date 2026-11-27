# Giro de la aplicación (27 de noviembre de 2026)

El botón **Girar 180°** cambia a **Volver a posición normal**. En móvil y concentración muestra **180° / Restaurar**; conserva el nombre accesible completo. Ajustes y salida del modo enfocado también usan etiquetas visuales breves sin cambiar sus acciones. Está en los controles constantes de la práctica, incluso en concentración, y existe un botón flotante de respaldo en Aprender, Biblioteca, Crear, Ajustes y acceso. La preferencia `piano-trainer.rotation.v1` se conserva en el navegador. Restaurarla no solicita MIDI/micrófono ni inicia una práctica.

`AppOrientationShell` se encuentra en el layout raíz. Gira una única caja del tamaño de la ventana, sin montar otra copia de las páginas. Al girar, las páginas largas usan su contenedor interior con desplazamiento; al volver, el desplazamiento se transfiere al documento. El host `AppPortal` recibe los futuros diálogos de la aplicación dentro de esa misma caja. Los menús, permisos y controles propios del navegador o sistema operativo no son DOM de la aplicación y no se giran.

No se aplica una transición de transform: se respeta movimiento reducido y no hay un período con coordenadas intermedias. Las sesiones, evaluadores, temporizadores y dispositivos pertenecen a sus controladores existentes. Un cambio de orientación publica únicamente una notificación de presentación.

## Coordenadas y comportamiento

- Las mediciones visuales de `getBoundingClientRect` se convierten una sola vez al espacio lógico usando la inversa del giro de la caja raíz. Se reutiliza esa función en teclado, cascada y seguimiento OSMD; la perspectiva de la cascada sigue siendo responsabilidad de su renderer.
- Solo se invierten deltas en gestos propios: arrastre de partitura, arrastre de cascada y divisor de altura del teclado. El hit testing, selects, rangos y scroll táctil nativos quedan a cargo del navegador.
- Los observadores reciben el cambio de orientación para recalcular geometría. El objetivo de OSMD vuelve a su zona de lectura cuando el seguimiento está activo; la exploración manual continúa donde estaba si el seguimiento está desactivado.
- La pantalla completa existente usa `document.documentElement`, por lo que contiene la caja y su botón de restauración.
- Las notas detectadas por micrófono se etiquetan como estimaciones acústicas. El resumen del teclado no las presenta como pulsaciones físicas o pedal.

La solución sigue el comportamiento documentado de [CSS transform](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/transform) y de [getBoundingClientRect](https://developer.mozilla.org/en-US/docs/Web/API/Element/getBoundingClientRect). Se revisaron las guías instaladas de layout y CSS de Next 16.4.6 antes de modificar el layout.

## Verificación reproducible

```bash
npx vitest run src/core/orientation/orientation.test.ts src/components/app-orientation-shell.test.tsx src/features/cascade/application/keyboard-geometry-store.test.ts src/features/score/infrastructure/osmd-score-renderer.test.ts --maxWorkers=1
npm run test:e2e:dev -- e2e-dev/orientation.spec.ts
# Tras una compilación de producción:
npm run test:e2e:run -- e2e/orientation.spec.ts --workers=1
```

Los scripts oficiales inician sus propios servidores en 3200 (desarrollo) y 3100 (producción); detener antes cualquier servidor de pruebas propio que ya ocupe ese puerto. No es necesario borrar IndexedDB ni tocar el servidor habitual de 3000.

La suite usa OSMD y las tres cascadas reales. Mide posiciones del navegador a 1366×768, 1280×720, 820×1180 y 390×844, en ambos temas y ambas orientaciones; comprueba solapamientos y alineación de barras con teclas. También ejercita un acorde parcial, progreso por varios compases, seguimiento y exploración manual, divisor con ratón/teclado, concentración, pantalla completa, scroll de páginas largas, touch Chromium y campos de acceso. Las capturas y mediciones están en `docs/orientation-evidence/`.

Los paquetes MIDI son **simulados**; no constituyen comprobación física del NUX. El touch es una entrada emulada real del navegador, no una prueba en una tableta física. El audio de prueba descrito en el informe de micrófono es sintético y no acredita acústica de una habitación concreta.

## Comprobación manual

1. Abrir una pieza, tocar Do y pausar antes de completar un acorde.
2. Pulsar Girar 180°, cambiar entre Partitura y Cascada y volver a posición normal: se conserva el objetivo parcial.
3. Reanudar, completar el acorde y avanzar varios compases. Explorar con el dedo o ratón y pulsar Seguir práctica.
4. Probar el divisor, concentración y pantalla completa; la acción para restaurar debe seguir accesible.
5. Recargar con el giro activo: se conserva la orientación y el micrófono requiere su activación explícita.

Resultados finales: **20/20 casos E2E aprobados en producción local** (16 de orientación y los 4 casos móviles originales de regresión) (`http://127.0.0.1:3100`, compilación aislada `.next-live-validation`), en 1,2 minutos para orientación y 17,9 segundos para los cuatro casos móviles, con un solo worker. Incluye micrófono activo e inactivo en ambos temas y todos los tamaños/vistas/giros, sin perder la captura durante esos cambios. Las capturas y todos los JSON de geometría se regeneraron contra esa producción; no muestran el indicador de desarrollo de Next.

También se aprobaron 27 pruebas unitarias focalizadas (22 de giro/geometría/OSMD y 5 del teclado) y los 14 casos de navegador sin captura activa en desarrollo con Strict Mode. La captura sintética en desarrollo se revisa además en los tests propios del pipeline. Esto no acredita Safari/iPad/NUX físicos ni un despliegue de esta versión en Render.

Capturas representativas sugeridas para publicar (todas las mediciones JSON se conservan):

- `Partitura-1366x768-light-0.png` y `Partitura-1366x768-light-180.png`.
- `Clásica-1280x720-dark-0.png` y `Clásica-1280x720-dark-180.png`.
- `Perspectiva-820x1180-light-180.png`.
- `Manos separadas-390x844-light-0.png` y `Manos separadas-390x844-light-180.png`.
- `microphone-Partitura-1280x720-dark-180.png`, tomada con captura real Chromium y audio sintético.

El resto de capturas se puede conservar localmente para auditoría sin publicar imágenes redundantes.


## Corrección del espacio en concentración

La regresión geométrica detectó que las etiquetas largas de los controles añadidos creaban una tercera fila en 390×844 y una segunda en 844×390. Se acortó solo el texto visible: permanecen entrada, detener micrófono, pausa, ajustes y giro; los controles mantienen 44 px de altura y nombres accesibles completos.

Las cuatro pruebas existentes de layout volvieron a pasar sin cambiar umbrales. En desarrollo, 390×844 conserva dos filas (92 px) y la música ocupa 81,61% en partitura / 84,81% en cascadas; 844×390 conserva una fila (44 px) y 72,52% / 79,44%, respectivamente. También pasaron cinco regresiones focalizadas de orientación, captura y acorde parcial. Medidas en `compact-controls-development.json`. La producción final se reconstruyó y los cuatro casos volvieron a pasar sin cambios de aserciones: 81,61% / 84,81% en 390×844 y 72,52% / 79,44% en 844×390. `compact-controls-production.json` conserva las mediciones finales; `production-validation.json` registra los veinte casos aprobados. No quedan comprobaciones de producción pendientes para el giro y la compactación de controles.
