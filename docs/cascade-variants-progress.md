# Cascada, teclado y pausa · 26 de noviembre de 2026

Checkout activo: raíz de este repositorio (`.`). La copia histórica `nux piano` permanece intacta. Esta tarea delegada no crea commits ni publica cambios.

## Implementación

- `CascadePracticeStage` comparte ScoreSession, PracticeController, RhythmPracticeController y VirtualKeyboardStore. Clásica y Perspectiva presentan un solo piano; Manos separadas presenta uno por mano escrita. No incorpora otro parser, evaluador, listener MIDI ni reloj musical.
- La perspectiva utiliza Canvas 2D y una proyección matemática con profundidad máxima de 0,65. En la línea de pulsación conserva exactamente las coordenadas de cada tecla. Las etiquetas permanecen horizontales, a 13 px y con posiciones alternativas para acordes. Nombres y octavas usan las preferencias comunes.
- Las manos mantienen su asignación musical, incluidos registros cruzados. El unísono escrito en ambas manos aparece en dos paneles y requiere un único ataque MIDI. Las notas sin mano asignada se muestran en ambos con un aviso para revisarlas.
- Registro automático estable según canción, fragmento y mano; también existe la vista de 88 teclas. El rango visual nunca limita la evaluación. ResizeObserver sincroniza piano y barras al abrir ajustes, redimensionar o girar la pantalla. El piano único muestra el acorde completo cuando cabe: Do3–Mi5 ya no recorta su nota superior a 390 px.
- Desplazamiento horizontal con teclado, ratón, rueda y gesto táctil sobre Canvas, sin modificar la posición musical. El divisor de altura funciona con puntero, flechas y Home/End; conserva límites útiles. Los ajustes se persisten desde el propietario común.
- La lista permanente de próximas notas pasa al desplegable accesible «Notas». Abrirlo pausa; cerrarlo no reanuda. El objetivo breve sigue en la barra común.
- Espera conserva sus reglas y una transición visual de 90 ms que no bloquea ataques. Los avances rápidos cancelan la transición previa. Ritmo consulta el transporte existente. Se cancelan rAF y observadores al desmontar, sin actualizar React por cada barra y frame.
- La pausa explícita congela el tiempo restante del acorde. Reanudar desplaza su plazo usando el mismo reloj, sin inventar intentos. Los callbacks cancelados tardíos quedan invalidados; reinicio, mano, documento y desconexión limpian objetivos. Una nota mantenida durante pausa requiere soltar y pulsar de nuevo.
- El estado de las barras del objetivo actual consulta `correctNoteIds` del controlador: una nota parcial expirada deja de verse verde, aunque su intento anterior permanezca correctamente en el historial.
- La revisión de MIDI detectó y corrigió un conflicto entre observadores al redimensionar Ajustes: ahora una tecla pulsada o sostenida sigue visible cuando no existe objetivo musical.

## Evidencia ejecutada

- **199/199 pruebas en 11 archivos** de cascada, geometría, teclado, PracticeController y PerformanceEvaluator. Cada uno de los 100 MusicXML se valida como caso individual, conservando el límite temporal de cada prueba.
- **15/15 regresiones Playwright** de `e2e/cascade.spec.ts` con Chromium y Next en desarrollo. Abren las 100 canciones sin servicios externos y comprueban alteraciones, ligaduras, duraciones diferentes, La0/Do8, nombres, manos, pausa, tempo, visibilidad de pestaña, acordes y feedback.
- **7/7 pruebas de variantes**: geometría en 1304 × 590, 820 × 1180 y 1180 × 820; unísono; cambios de representación; pausa larga con panel superpuesto; acorde completo a 390 × 844; arrastre con ratón y gesto táctil inyectado en Chromium; retorno de una barra parcial al estado esperado cuando vence el acorde.
- Partitura y cascada clásica: 1366 × 768, 1280 × 720, 820 × 1180 y 390 × 844, en claro y oscuro. Capturas y medidas en `docs/cascade-evidence/`; variantes y móvil corregido en `docs/cascade-variants-evidence/`.
- A 1304 × 590, música de 314,81 px y piano de 140 px sin solapamiento; separación de 2 px entre contacto y teclas; error horizontal máximo observado de 0,18 px. Medidas del Canvas y DOM reales.
- Prueba densa original: 4096 barras, 64 visibles, 121 frames; dibujo mediano de 0,60 ms, p95 de 1,10 ms y máximo de 1,40 ms a 1280 × 720. Son medidas locales del dibujo; excluyen parseo e inferencia de audio y no garantizan FPS en otros equipos.
- Typecheck completo y ESLint focalizado aprobados. Sin build propio para evitar colisiones con la validación de producción coordinada por el agente principal.
- Aprender y Biblioteca: cuatro combinaciones de área y ancho (1304/390), 20 tarjetas por página, catálogo real de 100, búsqueda por ID única y filtros sin desbordamiento. Capturas y medidas `hub-geometry.json`; consola limpia en `hub-browser-errors.json`.

Se investigó un aviso de hidratación durante las primeras capturas del catálogo: Playwright inyectaba `caret-color: transparent` antes de terminar la hidratación. Las capturas finales esperan una interacción React comprobada y usan `caret: "initial"`; no se modificó la aplicación para esconder el aviso.

## Reproducción y límites

Después del build, los scripts habituales permiten ejecutar:

```sh
npx vitest run src/features/cascade src/features/keyboard src/features/practice/application/practice-controller.test.ts src/features/practice/domain/performance-evaluator.test.ts
npx playwright test e2e/cascade.spec.ts e2e/cascade-variants.spec.ts --workers=1
```

Durante el trabajo se reutilizó el servidor de desarrollo del puerto 3000 mediante una configuración temporal externa. La validación de producción y Strict Mode global corresponde al cierre principal. La regresión adicional de `score-flow`, `midi-flow` y `score-import` terminó con 15 casos aprobados y 1 omitido explícitamente: OMR real, que requiere activación específica. Se conservaron las comprobaciones Axe, métricas, tiempos y límites. Axe detectó contraste insuficiente en el botón principal oscuro; el propietario de la interfaz lo corrigió y la comprobación pasó.

MIDI fue simulado; OSMD, Canvas, DOM y gestos del navegador fueron reales. Faltan la comprobación física del NUX y de una tablet real. El teclado continúa siendo una guía visual; no se presenta como un piano táctil con síntesis.

## WebKit local: bloqueo concreto

Se ejecutó `npx playwright install webkit`: WebKit 26.5, revisión 2336, se descargó correctamente en la caché de Playwright (102 MiB). El intento real de `webkit.launch({headless:true})` falló en la validación de dependencias del host porque falta **libavif16**. No se instalaron paquetes del sistema, no se modificó la seguridad y no se omitió la validación del navegador.

Por tanto, la ejecución local en WebKit, su audio por gesto y la validación de Safari/iPad quedan pendientes. Las pruebas de tamaños y gestos descritas arriba se realizaron en Chromium y no se presentan como pruebas en un iPad físico. La instalación del navegador por sí sola no cuenta como validación aprobada.

## Zoom táctil accesible · cierre focalizado
Canvas usa `touch-action: pan-y pinch-zoom`; teclado compacto, `pan-x pinch-zoom`. Solo el pequeño divisor conserva `none`. La prueba nueva reproduce el fallo anterior (escala visual inmóvil en 1) y verifica dos dedos mediante eventos táctiles CDP reales, sin forzar la escala para obtener el resultado.
- `cascade-canvas`: `visualViewport.scale` de 1.00 a 3.56.
- `virtual-keyboard-scroll`: `visualViewport.scale` de 1.00 a 3.56.

Después del gesto se comprobó el cambio de orientación 820 × 1180 → 1180 × 820: objetivo y notas esperadas conservados, 0 intentos nuevos, un solo listener MIDI y alineación inferior a 1 px. Los dos casos focalizados (pinch y arrastre horizontal previo) pasan. El restablecimiento explícito de escala únicamente separa las dos mediciones. Evidencia: `docs/cascade-variants-evidence/touch-pinch-zoom.json`.

## Restauración OSMD después de reconstruir el SVG

La regresión completa de producción detectó un fallo intermitente al alternar Sistemas → Horizontal después de avanzar al compás 7, cambiar zoom y explorar manualmente. Se reprodujo con el build de producción: cursor x=1178–1208 fuera del viewport x=10–1016, `scrollLeft=0`, seguimiento activo y SVG de 3888 px. La identidad musical permanecía correcta.

El staging oculto ya no inicia desplazamientos nativos. Al reemplazar el SVG se cancela el scroll anterior y se restaura inmediatamente el cursor usando la geometría definitiva. Zoom y resize usan la misma restauración; el avance musical normal sigue siendo suave y la exploración manual mantiene el control del usuario.

Validación focal: 21/21 unitarias OSMD, ESLint y typecheck correctos; cinco repeticiones consecutivas del caso real con OSMD/MIDI simulado en desarrollo (incluido Strict Mode de React) pasan sin cambiar la aserción geométrica ni su umbral de 5 segundos. Captura actualizada: `docs/redesign-evidence/following-real-osmd.png`. La regresión final de producción se coordina después del único build final.
