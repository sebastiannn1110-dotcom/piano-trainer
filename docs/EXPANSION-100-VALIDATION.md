# Piano Trainer: validación de la ampliación a 100 piezas

Fecha del trabajo: 26 de noviembre de 2026, zona America/Bogota. Base: `035c2f9664446d3194f92e188a934e25e8f80379`. Se utiliza exclusivamente el checkout con historial saneado.

## Resultado implementado

Práctica compacta con partitura y teclado simultáneos, ajustes ocultables que recuperan espacio, cuatro pestañas y concentración independiente de fullscreen. En pantallas estrechas el panel superpuesto pausa la sesión y exige continuar explícitamente. Partitura, cascada clásica, perspectiva y manos separadas comparten sesión, objetivos, transporte y conexión MIDI. El teclado y las barras comparten geometría; el reparto de alturas admite ratón, tacto y teclado.

La ruta tiene exactamente 100 partituras locales en diez bloques, búsqueda y filtros, 20 tarjetas por página y entrenamiento por fragmentos. Las diez piezas anteriores conservan identidad y bytes. El catálogo incluido no sustituye las importaciones ni la ficha pendiente de Mia & Sebastian’s Theme. [Las 100 fichas y fuentes](catalog100-repertoire.md) y [alcance musical](catalog100-validation.md).

La inspección multimedia usa FFprobe real, permite elegir pista y fragmento y conserva la transcripción CPU, revisión, cancelación y controles de acceso. La corrección de manos de una importación conserva su XML anterior y archiva sólo los resultados de esa revisión. [Formatos y proveedores](media-expansion-validation.md).

## Verificaciones de desarrollo completadas

- Matriz geométrica: 26 combinaciones de tamaño/tema, cuatro representaciones, ajustes abiertos/cerrados y concentración. Incluye 1304×590, 1280×600, 1280×720, 1366×768, tabletas, 390×844 y móvil horizontal. Se miden cajas y ancestros que recortan notas; no se deduce de clases CSS.
- En 1304×590 la partitura pasó de unos 44 px a 287 px útiles, con teclado de 140 px; cascada de unos 65 px a 315 px. Capturas en [practice-2026-evidence](practice-2026-evidence).
- Navegación, Biblioteca, Aprender y filtros: cero incidencias Axe en ocho combinaciones probadas; títulos largos comprobados en portátil y móvil.
- MIDI simulado: pausa conserva el plazo restante del acorde parcial; cambiar vistas y orientación conserva objetivos/resultados/listener único. Una barra parcial vuelve a esperada al expirar el objetivo. Error visible después de Note Off y pedal sin ataques adicionales.
- Gestos reales de dos dedos en Chromium: `visualViewport.scale` cambió de 1 a 3,56 sobre cascada y teclado. También se comprobó arrastre horizontal y orientación. No es una prueba física con iPad.
- Copia exportada/restaurada entre 127.0.0.1 y localhost: XML, revisiones, favoritos, progreso, preferencias nuevas y audio embebido. El registro privado de recuperación de preferencias anteriores no se exporta como una preferencia de usuario.
- Catálogo: 105 pruebas focales, 100 validaciones XSD oficiales, regeneración determinista y revisión simbólica de las 100 correspondencias parser/timeline/previsualización.

La regresión final de producción y contenedor figura a continuación. Las cifras de los informes de desarrollo se conservan con su alcance original.

## Regresión final

TypeScript y ESLint: aprobados. Vitest: **807 pruebas en 60 archivos**, todas aprobadas en 86,94 s. El build de producción Next.js terminó correctamente. La suite completa de navegador, la conversión PDF real y el contenedor terminaron correctamente.

Prueba densa en Chromium de producción: 4096 barras del MusicXML importado, 64 visibles, 120 frames medidos; mediana de dibujo 1,00 ms, p95 1,50 ms y máximo 2,30 ms. Son medidas de dibujo Canvas locales, no una promesa de FPS ni de velocidad de transcripción. [Datos medidos](cascade-evidence/dense-render-performance.json).

Las pruebas anteriores que buscaban toda la biblioteca dentro de práctica se adaptaron a la navegación y pestañas reales. La aserción de diez tarjetas se sustituyó por la colección completa de las cinco páginas: 100 IDs únicos y 100 archivos renderizados. Los resultados detallados se abren al finalizar una pasada. La geometría de manos separadas suma el espacio útil de sus dos paneles; medir sólo uno no demostraba el espacio total recuperado. Se conservaron las aserciones de objetivos, errores, precisión, contraste y ausencia de solapamiento. Ningún umbral musical se redujo para aprobar.



| Comprobación final | Resultado |
|---|---|
| `npm run typecheck` / `npm run lint` | Aprobados |
| `npm test -- --maxWorkers=1` | 807/807, 60 archivos |
| `npm run build` | Producción y recursos estáticos incluidos |
| `npm run test:e2e:run -- --workers=1` | 88 aprobadas; 1 PDF real reservado a la suite siguiente |
| `npm run test:e2e:omr` | 3/3, incluido Audiveris real |
| `npm run test:e2e:dev` | 2/2, Strict Mode oficial |
| `npm run test:audio:service` | 37/37 |
| `npm run test:e2e:audio` | 9/9 sobre el build final |
| `npm run test:access` | 13/13 sobre el build final |
| XSD MusicXML | 100/100 archivos |
| Docker desde checkout limpio | Build y comprobaciones reales aprobados |

No se suman como casos nuevos los tests focalizados repetidos. El caso OMR omitido por defecto en la suite general se ejecutó explícitamente con el script correspondiente y en el contenedor.

## Prueba manual breve

1. Abre Aprender → Paseo de cinco notas y conecta **Digital Piano / DREAM S.A.S.** en Ajustes. Toca **Do, Re, Mi**; pulsa después una nota distinta de la esperada y comprueba el rojo y que el objetivo espere.
2. Alterna Partitura/Cascada. En Mostrar ajustes → Vista prueba Clásica, Perspectiva y Manos separadas; cambia Do–Re–Mi por C–D–E. La posición y el resultado deben permanecer iguales.
3. Abre una pieza de dos manos, prueba Izquierda, Derecha y Ambas y comprueba partitura/barras y piano simultáneos. En móvil, cierra el panel y pulsa Continuar tras su pausa explícita.
4. Abre al menos una pieza de cada bloque; puedes usar los filtros o las cinco páginas de Aprender sin superar puntuaciones obligatorias.
5. En Crear partitura importa un vídeo propio, elige su pista y fragmento, transcribe y revisa alturas/manos antes de practicar. Cierra y vuelve a abrir la aplicación para comprobar Continuar y el progreso por mano.

## Alcance y límites

Las pruebas MIDI automatizadas simulan paquetes; no acreditan el USB físico del NUX. No se afirma escucha humana de las 100 piezas. WebKit pudo descargarse, pero no arrancó por falta de `libavif.so.16`; no se modificó el sistema para eludirlo. Sigue pendiente comprobar Safari/iPad y el teclado físico.

Vimeo exigió sesión y YouTube devolvió un rechazo 403 del CDN después de obtener metadatos. No se atribuye una causa no demostrada ni se afirma descarga real desde Render. SoundCloud conserva cobertura de metadatos simulada; véase el informe multimedia para el alcance exacto.

## Publicación y Render

Rama [publicada y verificada en GitHub: review/practice-100-20261126](https://github.com/sebastiannn1110-dotcom/piano-trainer/tree/review/practice-100-20261126), derivada del historial saneado; commits con la dirección noreply verificada. No se publicaron audios personales, bases de datos, tokens ni copias personales. `main` conserva el SHA base `035c2f9664446d3194f92e188a934e25e8f80379`.

El intento inicial falló por ausencia de credenciales. Después de completar la autenticación, el push real terminó correctamente y `git ls-remote --heads origin` confirmó `1bc1b4f1e75c7d6f71e1054413ed0a0755adec9f` en la rama de revisión. Este es el commit de contenido verificado antes del cierre documental; los cambios de este cierre afectan únicamente documentación. No se usaron force push ni etiquetas. [Registro de publicación](PUBLICATION-REVIEW.md).

Blueprint con auto-deploy desactivado, una instancia Docker y disco persistente. Validado contra el esquema oficial vigente; Render CLI no está instalado. **No se crearon recursos ni se desplegó en Render.** [Preparación y requisitos](RENDER.md).

## Corrección encontrada durante la regresión final

La primera ejecución completa de producción aprobó 87 casos, omitió explícitamente el PDF real (suite separada) y detectó un fallo al volver de sistemas a horizontal. El cursor conservaba el evento correcto, pero quedaba en x=1178–1208 frente a un viewport que terminaba en x=1016: el navegador cancelaba el scroll nativo durante el reemplazo de SVG. Se impidió que el SVG oculto iniciara scroll y se restaura el viewport de forma atómica al confirmar la geometría nueva. El avance normal mantiene seguimiento suave. La misma prueba, sin bajar su umbral ni cambiar sus notas, pasó cinco repeticiones en desarrollo; 21 pruebas focalizadas OSMD también pasaron.

Multimedia final de producción: 9/9 casos aprobados, incluyendo inferencia real CPU y MKV multipista. Servicio Python: 37/37. Acceso privado de producción: 13/13 comprobaciones. Los proveedores simulados se identifican en los nombres de pruebas; no prueban adquisición desde Internet ni Render.

La segunda pasada completa detectó una lectura prematura del test de manos: el objetivo textual ya era Mi4, pero el test leyó el frame anterior del teclado antes de su publicación por rAF. Se corrigió únicamente el test para esperar y exigir los MIDI escritos48/64, conservando la comparación conjunta, el feedback y las métricas. Ambos temas pasaron cinco repeticiones cada uno (10/10); no se alteró el evaluador ni se añadió una espera fija.

## Imagen de producción comprobada

Checkout limpio `cc633e189bb51c12fdd83adbb79cf323ee2621d8` (sin `.tools`, `.local` ni `node_modules`); el Dockerfile instaló y construyó desde sus lockfiles, reutilizando las capas de dependencias disponibles. Imagen `sha256:bcffc61d0e430c2deca094b766d8113573cc45e92f5e942a3eaff0f99bb3b8fe`. Las últimas modificaciones respecto al código de aplicación `a501ced1cd57bfe01f8a9406cc8d27035a4a1e63` son del test de sincronización del teclado.

Pasaron 12 comprobaciones bajo 1 CPU/2 GiB: usuario sin privilegios, salud web/Python, acceso, cuatro vistas, 100 MusicXML, Basic Pitch real, cancelación, reinicio/interrupción, Audiveris real, audio+PDF concurrentes, copias/restauración y salida ante fallo de Python. [Informe de contenedor](render-evidence/expansion100-container-1cpu-2g.json) · [Correspondencia del build](render-evidence/expansion100-build.json).


## Recursos del contenedor y evidencias finales

| Trabajo real bajo 1 CPU / 2 GiB | Tiempo | CPU acumulada | Máximo de memoria muestreado |
|---|---|---|---|
| Audio original de 4 s, Basic Pitch ONNX | 17,68 s | 17,39 s | 683,4 MiB |
| PDF original de una página, Audiveris | 29,79 s | 29,48 s | 524,8 MiB |
| Audio y PDF simultáneos | 37,46 s | 37,44 s | 784,5 MiB |

Mayor latencia del endpoint de salud durante concurrencia: 157,9 ms. Muestreo `memory.current` cada 500 ms y CPU de cgroup v2, incluidos web, worker, subprocesos y caché. La muestra no predice el consumo de todos los PDFs o audios admitidos. Se conserva 1 CPU/2 GB como propuesta de alojamiento personal, con sus límites y costes documentados en [RENDER.md](RENDER.md); no hace falta contratarlo para utilizar localhost.

La prueba OMR había generado una página totalmente blanca de 661 bytes al copiar el SVG destinado a práctica. Se corrigió únicamente ese fixture: ahora OSMD pagina el MusicXML original, se comprueban tinta y geometría y se obtiene un PDF real de 14.750 bytes. Se mantuvieron las aserciones HTTP 200 y Do4. No se relajó el reconocimiento ni se aceptó el rechazo como éxito. El contenedor convirtió independientemente su propio PDF de prueba.

| Captura real final | Portátil | Móvil |
|---|---|---|
| Partitura | [1366×768](practice-2026-evidence/after-score-1366x768-closed.png) | [390×844](practice-2026-evidence/after-score-390x844-closed.png) |
| Clásica | [1366×768](practice-2026-evidence/after-classic-1366x768-closed.png) | [390×844](practice-2026-evidence/after-classic-390x844-closed.png) |
| Perspectiva | [1366×768](practice-2026-evidence/after-perspective-1366x768-closed.png) | [390×844](practice-2026-evidence/after-perspective-390x844-closed.png) |
| Manos separadas | [1366×768](practice-2026-evidence/after-hands-1366x768-closed.png) | [390×844](practice-2026-evidence/after-hands-390x844-closed.png) |

[Antes a 1304×590](practice-2026-evidence/before-score-1304x590.png) · [Después a 1304×590](practice-2026-evidence/after-score-1304x590-closed.png). Los archivos `geometry-*.json` incluyen las 26 combinaciones de tamaño/tema. El contenedor produjo además sus cuatro capturas y [medidas propias](render-evidence/layout-docker-1366-1cpu-2g.json).

El código de aplicación validado permanece igual al commit `a501ced1cd57bfe01f8a9406cc8d27035a4a1e63`. Los cambios posteriores afectan únicamente pruebas, documentos y capturas; no necesitan otro build de la aplicación. Los tests del fixture OMR se ejecutaron con el build final ya comprobado.
