# Evidencia de audio → partitura

Informe histórico de audio: 2026-11-24. Ubuntu, CPU, Python 3.12.3, 7,4 GiB RAM del equipo.
La integración de YouTube cambió el 2026-11-25: consulta
[YOUTUBE-VALIDATION.md](./YOUTUBE-VALIDATION.md) para el proveedor implementado,
la adquisición real conservada y el bloqueo externo del nuevo intento.
Se distinguen implementación, ejecución real y calidad. No hay validación física
nueva con el NUX ni validación de Windows.

## Auditoría y baseline

Repositorio raíz confirmado por `git rev-parse --show-toplevel`:
`/ruta/a/piano-trainer`. Se conservaron todos los cambios que existían
al comenzar, incluida la importación OMR y los cambios de feedback/práctica.

Baseline antes de editar: lint y tipos PASS, **479/479** pruebas Vitest,
build PASS, **15 Playwright producción PASS**, 1 caso OMR omitido por su bandera,
**2 Playwright next dev/Strict Mode PASS**. La primera ejecución de Playwright
falló al abrir el servidor dentro del sandbox; al ejecutarla con acceso a loopback
pasó. Logs iniciales: `/tmp/piano-audio-baseline*.log`.

## Motor: inferencia realmente ejecutada

Basic Pitch 0.4.0, checkpoint ONNX oficial incluido en el wheel, runtime 1.23.2,
proveedor `CPUExecutionProvider`, 2 hilos intra-op y 1 inter-op. Pesos, licencia,
hash, instalación y requisitos en [SETUP](./AUDIO-TO-SCORE-SETUP.md).
Transkun y Basic Pitch TS se investigaron documentalmente; **no se ejecutaron**,
por lo que no hay comparación empírica entre modelos. El elegido sí se instaló y
se ejecutó antes de integrar la interfaz.

Criterio fijado previamente en [PLAN](./AUDIO-TO-SCORE-PLAN.md): correspondencia
uno a uno por MIDI exacto y ataque a ±100 ms, pares ordenados por distancia,
F1 global ≥0,80 y al menos un acierto por caso de piano. No se modificaron
umbrales del motor tras ver resultados: onset 0,5, frame 0,3, mínimo 127,7 ms.

| Muestra propia | Referencia | Detectadas | Acertadas | Omitidas | Añadidas | F1 | Tiempo s | RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Do–Re–Mi con silencios | 3 | 3 | 3 | 0 | 0 | 1,000 | 12,66 | 371 |
| Do–Mi–Sol simultáneos | 3 | 4 | 3 | 0 | 1 | 0,857 | 1,38 | 264 |
| Melodía y bajo | 6 | 11 | 6 | 0 | 5 | 0,706 | 1,37 | 267 |
| Ataques repetidos | 3 | 4 | 3 | 0 | 1 | 0,857 | 1,37 | 265 |
| Nota larga/cola sintética | 1 | 1 | 1 | 0 | 0 | 1,000 | 1,36 | 266 |
| Mezcla sintética, control negativo | 3 de piano | 10 | 3 | 0 | 7 | 0,462 | 1,33 | 265 |

Piano sintético agregado: **16 TP, 0 FN, 7 FP; precisión 0,696, recall 1,000,
F1 0,821**. Pasa el criterio global fijado, pero melodía y bajo tiene bastantes
notas añadidas. No significa calidad profesional ni fidelidad general a cualquier
grabación. La primera ejecución incluye carga/JIT frío; las siguientes reutilizan
la caché de compilación, pero cada inferencia se hace en un proceso nuevo.

Errores medios de ataque: Do–Re–Mi 9,62 ms; acorde 8,51 ms; melodía/bajo 4,68 ms;
repetidas 3,43 ms; nota larga 0,77 ms. Se conservan eventos originales con intensidad
estimada. `amplitude` es salida interna, no probabilidad de acierto. No se puntúa
offset como si fuera duración física de tecla. La cola sintética no valida un pedal
acústico real. Las fixtures se generan con `services/audio/quality.py` (CC0).

## URL directa y grabación acústica

Se descargó por **el adaptador real `sources.download`**, con DNS público fijado,
la grabación [Beethoven, Sonata n.º 14, primer movimiento](https://commons.wikimedia.org/wiki/File:Beethoven_Sonate_n14_1er_mvt.wav).
Intérprete **Dorian Pâquet (Hérisson grognon)**, piano Chavanne, junio–julio de 2016.
Licencia [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- URL utilizada: `https://upload.wikimedia.org/wikipedia/commons/9/97/Beethoven_Sonate_n14_1er_mvt.wav`.
- Descarga real de **37.496.910 bytes**; SHA-256
  `bc084707204ab00747f9cac69709d6071a4cba61bf82923633f7bf8edc4b5b2e`.
- Se seleccionaron explícitamente **0–12 segundos**, mono 22050 Hz, para prueba.
- Inferencia real: **60 eventos**, **1,37 s**, **278 MiB** RSS; descarga + preparación
  + inferencia del script: **8,83 s**.
- Alturas detectadas: 37, 49, 52, 56, 57, 61, 64, 68, 73, 76. Incluyen el material
  de Do sostenido menor, pero no se dispone de referencia interpretativa alineada
  independiente: **no se declara F1 ni fidelidad completa de esta grabación**.
- Derivados de esa grabación (fragmento/transcripción) mantienen atribución y
  CC BY-SA 4.0. No se incorporó el audio de 35,76 MB a git.

Reproducir adquisición: `npm run audio:validate:remote`. Produce original,
fragmento, eventos y reporte en `.local/audio-quality`. La regresión no depende
de la disponibilidad de Wikimedia: usa el fragmento guardado cuando existe.

También pasó la prueba **real de la URL desde la interfaz compilada**, ejecutada
con `npm run test:e2e:audio -- --remote`: fuente de **390,592 s**, selección explícita
0–12 s, reproducción con avance real del audio, inferencia de 60 notas, cabezas
visibles en OSMD y borrador persistente. Se descargó la copia de biblioteca y se
verificaron URL/procedencia, fragmento, audio, XML y MIDI conservados. **1/1 PASS,
19,7 s de caso**. [Metadatos de la copia real](./audio-evidence/remote-ui.json).
No fue una respuesta simulada ni únicamente un título reconocido.

**YouTube al 2026-11-24 (superado por la integración del día 25):** solo adaptador
de identificación, normalización y procedencia.
Pruebas controladas: watch, youtu.be, shorts, embed, punto de inicio; fallo
recuperable y conservación del enlace. **No hay adquisición real de audio ni
validación de una conversión de YouTube**. No se usaron Data API, thumbnails,
iframe ni evasión de controles como sustituto de un archivo. Bloqueo concreto:
falta un mecanismo documentado y autorizado que entregue audio descargable;
las [políticas III.E.1](https://developers.google.com/youtube/terms/developer-policies)
no otorgan permiso genérico para almacenar el audiovisual. El permiso para usar
modelos no aporta ese acceso. Ese era el estado del día 24; el informe de YouTube documenta la corrección posterior.

## Separación instrumental

La mezcla de control fue inferida realmente **sin separación** y dio 7 extras.
No hay motor de separación integrado/validado ni comparación con/sin separación.
No se etiqueta un stem “otros” como piano. La interfaz conserva la fuente y explica
la limitación; recomienda una interpretación de piano solo. Adaptación: no implementada.

## Integración y regresión

- Pruebas de notación/importador: acordes con duraciones distintas, silencios,
  ligaduras sin reataque, anacrusa, 3/4, alteraciones, voces, unísonos, manos cruzadas
  y duración total de una mano silenciosa en Ritmo.
- Persistencia: captura concurrente deduplicada, recarga, revisiones sin alterar
  original, v1→v2 conservando preferencias, progreso y estados de revisión.
- Seguridad: origen/Host local, tamaño, protocolos, redirecciones a redes privadas,
  IPv4/IPv6, respuestas DNS mixtas y conexión fijada a la IP verificada.
- Servicio: cancelación con resultado tardío, fragmentos/configuraciones diferentes,
  interrupción detectada, resultado vacío, checkpoint ausente/corrupto y audio
  silencioso inferido realmente sin falso éxito.
- FFmpeg real: WAV, MP3, FLAC, M4A, AAC, MP4 y WebM; rechazo de vídeo sin pista de audio.
- Playwright de audio usa FFmpeg, modelo ONNX, MusicXML, importador, OSMD e IndexedDB
  reales. Solo la entrada MIDI es simulada. Incluye corrección de nota/mano,
  deshacer, derecha/izquierda/ambas, backup/restore, recarga, export/reimport,
  fallos de guardado, enlaces inaccesibles y cancelación/reintento.

Se descubrió en navegador un XML aceptado por el parser pero vacío en OSMD por una
dirección sin `direction-type`. Se corrigió el exportador y la prueba exige cabezas
visibles y ausencia de notas sin mapear. Esto evitó declarar éxito por generar XML.
La prueba visual se revisó en temas claro y oscuro.

El MIDI exportado desde el navegador se abrió con un lector independiente,
`pretty_midi` 0.2.11: **3 notas MIDI 60/62/64**, ataques 0,5/1,5/2,5 s, duración
0,75 s, dos partes y tempo 60 correctos. [Reporte](./audio-evidence/midi-roundtrip.json)
y [archivo MIDI](./audio-evidence/practicable.mid). La partitura XML también se
exportó y volvió a cargar con el importador existente.

Regresión general final: lint y tipos PASS, **500/500 Vitest (43 archivos)**,
build PASS, **15/15 casos habilitados de Playwright en producción** y **2/2 en
next dev/Strict Mode**. El caso OMR real continúa omitido sin `PIANO_TEST_OMR=1`,
igual que en el baseline; no se atribuye su validación al módulo de audio.

Servicio Python: **11/11 pruebas PASS**, incluyendo inferencia de silencio real,
decodificación de los siete formatos, URL/redirecciones, recuperación de registros
al iniciar y cancelación con resultado tardío.

Además pasó una **interrupción real de procesos en Ubuntu** mediante
`services/audio/validate_restart.py`: inicia un servicio aislado, importa audio,
crea el trabajo y termina su grupo de procesos con SIGTERM mientras está activo.
Al arrancar otro proceso con el mismo SQLite, el estado es `interrupted`; se conserva
el archivo y un reintento con el motor real devuelve Do/Re/Mi. Sigue existiendo
**un solo trabajo**. Esto verifica reinicio de aplicación, no un corte eléctrico.

Audio en navegador con Strict Mode: **5/5 PASS**, incluida grabación acústica,
fallo inicial de captura y fallo al guardar una corrección. Una edición que no se
guardó permanece visible, indica «Cambios sin guardar» e impide practicar la versión
anterior hasta reintentar. La copia se restauró en otro contexto de navegador con
el servicio de audio bloqueado; la partitura y las manos se recuperaron.

Audio en navegador compilado: **5/5 PASS (47,3 s)**. Incluye FFmpeg y modelo reales,
OSMD, edición/manos, MIDI simulado, recarga, copia, exportación/reimportación,
dos fragmentos distintos, cancelación/reintento y recuperación de fallos de guardado.
URL pública real en navegador: **1/1 PASS** (prueba separada opt-in).
Logs locales: `/tmp/piano-audio-final-regression.log`,
`/tmp/piano-audio-python.log`, `/tmp/piano-audio-dev-e2e.log`,
`/tmp/piano-audio-e2e.log` y `/tmp/piano-audio-remote-ui.log`.
Se conservan [reportes, XML practicable y capturas](./audio-evidence/README.md).

| Capacidad | Implementada | Probada realmente | Pendiente |
|---|---|---|---|
| Subir audio/vídeo | Sí | Siete formatos con audio; corrupción/vídeo sin audio | Otros codecs no garantizados |
| URL directa | Sí | Descarga pública, reproducción, fragmento, partitura y biblioteca | No se validan todos los hosts |
| YouTube | Proveedor local integrado el día 25 | Adquisición/transcripción real conservada; ver informe específico | Disponibilidad externa de cada fuente y NUX físico |
| Transcripción de piano | Sí, CPU | Sintéticos con referencia y grabación acústica | Calidad acústica con referencia alineada |
| Separación instrumental | No | Mezcla sin separación como control negativo | Motor y comparación con/sin separación |
| Partitura editable | Sí | Cambios de datos, OSMD, XML y práctica | Tresillos, rubato, notación avanzada |
| Asignación de manos | Sí | Sugerencia, corrección, cruce y evaluación separada | Validación física NUX |
| Guardado en biblioteca | Sí | IndexedDB, recarga, versiones, copia/restauración, cuota | — |
| Práctica con evaluación | Sí, motor existente | MIDI simulado, Aprendizaje/Ritmo y regresión | NUX físico; sincronizar acompañamiento libre |
| Exportación MusicXML/MIDI | Sí | Reimportación XML y lectura MIDI independiente | — |

## Límites pendientes

- Acceso externo por fuente de YouTube; separación/adaptación; Windows y NUX físico.
- Calidad acústica con referencia de notas/ataques alineada y pedal físico real.
- Notación avanzada: tresillos, rubato, detección fiable de compás/tonalidad.
- Acompañamiento libre disponible; sincronización con esperas/count-in no implementada.
- Las pruebas automáticas no afirman que todas las grabaciones produzcan una
  partitura útil sin correcciones. El resultado siempre empieza pendiente de revisión.
