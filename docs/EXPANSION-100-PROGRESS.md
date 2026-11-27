# Piano Trainer: ampliación a 100 piezas y práctica adaptable

Base: `035c2f9664446d3194f92e188a934e25e8f80379`, checkout publicado y saneado. No utilizar el historial original de nux piano.

## Alcance vigente

Implementar los dos textos del usuario: catálogo de exactamente 100 piezas progresivas; práctica compacta con ajustes ocultables, concentración, panel desplazable y reparto de alturas; cascadas Clásica, Perspectiva y Manos separadas; compatibilidad multimedia real y revisión; pruebas, GitHub y preparación de Render sin desplegar.

## Auditoría inicial

La versión publicada está limpia y el servidor habitual sigue en 127.0.0.1:3000, Python en 8766. Se conserva la identidad noreply verificada. Capturas iniciales reales en `docs/practice-2026-evidence`: 1304×590 deja sólo 44,4 px para pentagrama y 65 px para canvas. No había errores JavaScript en las 14 capturas.

Respaldo Git recuperable y snapshot SQLite online, privados fuera del checkout: directorio privado de respaldos del usuario, checkpoint `20261127T003257Z-expansion100`. Los datos del navegador no se borran ni se cambia de origen. La actualización de presentación será aditiva y conservará un registro recuperable antes de escribir nuevas preferencias.

## Responsabilidades

- Raíz: distribución, panel, concentración, persistencia de presentación, biblioteca/filtros, integración y regresión final.
- Catálogo: 100 MusicXML distintos, metadatos, fuentes, validación musical y progresión.
- Cascada: tres representaciones, geometría compartida, rangos y separador accesible.
- Multimedia: formatos, pistas, fragmentos, límites, seguridad y pruebas reales.

## Estado

Implementación y validación local completadas; ver el cierre al final y el informe definitivo. La publicación nueva está pendiente de autenticación GitHub. Render está preparado y no se ha desplegado. Los checkpoints intermedios siguientes conservan el contexto del trabajo.

## Checkpoint de integración

- Localhost estaba ejecutando la copia histórica: se detuvieron únicamente sus procesos y se inició la copia publicada en el mismo origen127.0.0.1:3000, con Python8766. Los6registros SQLite comparados eran equivalentes; no se borró IndexedDB.
- Partitura compacta:287px útiles en1304×590, frente a44px anteriores; teclado140px. Cascadas314px y teclado140px. Capturas reales antes/después en el directorio de evidencia.
- Ajustes acoplados o superpuestos, pausa explícita cuando cubren notas, concentración, preferencias con recuperación aditiva, separador y controles de teclado implementados.
- Clásica, Perspectiva y Manos separadas implementadas. Se corrigió centrado trasresize y se congeló el plazo parcial de acorde al pausar con el reloj existente.
- Revisión de manos de MusicXML personal conserva fuente previa y resultados asociados a esa revisión; no modifica XML del catálogo.
-100XML y manifiesto incorporados; revisión de melodías y fuentes aún en curso. Aprender pagina20tarjetas y solo expande el plan activo.
- Multimedia:37pruebas Python y nuevaE2E MKV multipista con extracción/transcripciónCPU real aprobadas. Vimeo pide sesión y YouTube devuelve403deCDN; no se atribuye causa sin evidencia.
- Integración focal:32pruebas de controles/almacenamiento/preferencias y16de corrección/restauración aprobadas. Matrizvisual y regresión final pendientes; estas cifras no sustituyen la ejecución final.

Siguiente: terminar revisión de100piezas, pruebas responsive y persistencia, regresión global, build/imagen desde checkout limpio, revisión de publicación y push sinforce. Render permanece sin despliegue.

## Congelación de implementación

100 piezas y fuentes consolidadas; matriz visual, gestos de zoom, importaciones y traslado entre orígenes aprobados en desarrollo. Corregidas las revisiones consecutivas de manos y el guardado pendiente de progreso. Se inicia regresión final y build desde copia limpia. La rama local es `review/practice-100-20261126`; el push requiere autenticación GitHub todavía no disponible. Render no se despliega. El informe final es [EXPANSION-100-VALIDATION.md](EXPANSION-100-VALIDATION.md).


## Cierre de validación

Implementación terminada. Informe definitivo: [EXPANSION-100-VALIDATION.md](EXPANSION-100-VALIDATION.md). 807 unitarias, 88 E2E generales, 3 OMR, 2 Strict Mode, 37 Python, 9 audio, 13 acceso privado y 12 comprobaciones Docker aprobadas. Se corrigió la restauración del cursor y dos defectos de fixtures (lectura antes del frame del teclado y PDF vacío); las aserciones musicales y de seguridad permanecen.

Imagen construida desde checkout limpio, 100 partituras incluidas, 1 CPU/2 GiB, máximo de memoria muestreado 784,5 MiB. Render continúa sin desplegar. La publicación nueva requiere autenticación GitHub; la rama de revisión conserva el historial y noreply. No volver a desarrollar cascadas ni regenerar el catálogo para retomar: completar sólo autenticación/push y, tras autorización independiente, despliegue.
