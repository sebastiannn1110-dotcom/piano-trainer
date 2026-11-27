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

Las ejecuciones finales de producción y contenedor se incorporarán a este documento al completarse. Las cifras anteriores describen verificaciones reales de desarrollo y no sustituyen esa regresión final.

## Alcance y límites

Las pruebas MIDI automatizadas simulan paquetes; no acreditan el USB físico del NUX. No se afirma escucha humana de las 100 piezas. WebKit pudo descargarse, pero no arrancó por falta de `libavif.so.16`; no se modificó el sistema para eludirlo. Sigue pendiente comprobar Safari/iPad y el teclado físico.

Vimeo exigió sesión y YouTube devolvió un rechazo 403 del CDN después de obtener metadatos. No se atribuye una causa no demostrada ni se afirma descarga real desde Render. SoundCloud conserva cobertura de metadatos simulada; véase el informe multimedia para el alcance exacto.

## Publicación y Render

Rama local: `review/practice-100-20261126`, derivada del historial saneado; commits con la dirección noreply verificada. No se publica audio, bases de datos, tokens ni copias personales. El remoto público conservaba `main` en el SHA base durante la auditoría.

La publicación nueva está bloqueada mientras no haya autenticación GitHub disponible en esta sesión. El intento de push de comprobación falló por ausencia de credenciales; no cuenta como publicación. No se solicitan tokens en el chat. Un commit local y un build Docker tampoco equivalen a despliegue.

Blueprint con auto-deploy desactivado, una instancia Docker y disco persistente. Validado contra el esquema oficial vigente; Render CLI no está instalado. **No se crearon recursos ni se desplegó en Render.** [Preparación y requisitos](RENDER.md).
