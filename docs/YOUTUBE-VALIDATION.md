# Integración local de YouTube — 2026-11-25

**Actualización de diagnóstico:** el código anterior clasificaba cualquier HTTP
403 como `SOURCE_RESTRICTED` y perdía el error original. La reproducción identifica
un **HTTP 403 del CDN de audio**, sin causa de acceso más específica. Véase el
[informe de auditoría y corrección](YOUTUBE-ACQUISITION-DIAGNOSIS.md).
Los resultados que siguen describen la integración anterior.

El proveedor está implementado y conectado al flujo existente. Se obtuvo audio
real de `D-X1CwyQLYo` y se transcribió; esa adquisición persistida también pasó
por OSMD, biblioteca y práctica por manos en navegador. Un intento posterior de
descarga desde la interfaz falló con `SOURCE_RESTRICTED`, después de resolver
metadatos. **No se declara disponibilidad continua de YouTube ni éxito de ese
intento nuevo.** El fallo externo no se sustituyó por una simulación.

| Estado | Evidencia |
|---|---|
| PROVEEDOR IMPLEMENTADO | yt-dlp real, aislado del motor de transcripción |
| DEPENDENCIAS VERIFICADAS | Versiones y rutas del mismo Python que ejecuta el worker |
| OBTENCIÓN REAL VERIFICADA | Adquisición anterior 0–12 s; intento posterior fallido, mal clasificado como restricción |
| TRANSCRIPCIÓN VERIFICADA | 15 eventos de Basic Pitch CPU |
| PARTITURA GUARDADA | MusicXML, OSMD, IndexedDB y copia restaurable |
| PRÁCTICA INTEGRADA | Derecha/izquierda/ambas con evaluador y MIDI simulado |
| VALIDACIÓN FÍSICA PENDIENTE | NUX NPK-10 por comprobar por el usuario |

## Causa y corrección

El mensaje original procedía de `prepare_source` en `services/audio/server.py`:
la rama `kind == "youtube"` lanzaba siempre `ValueError` antes de adquirir bytes.
Había normalización y procedencia, pero faltaban proveedor y dependencias. No era
un problema causado por `list` o `start_radio`.

Se añadió `YouTubeProvider` en `provider.py`, con disponibilidad, metadatos y
adquisición aislada en `media_worker.py`. Se eligió yt-dlp por su integración local
en Python y su soporte documentado de YouTube. FFmpeg prepara el archivo y ffprobe
comprueba que contiene audio. No hay servicio comercial ni credenciales nuevas.
Los componentes JavaScript se instalaron siguiendo la documentación oficial de
[yt-dlp](https://github.com/yt-dlp/yt-dlp) y [EJS](https://github.com/yt-dlp/yt-dlp/wiki/EJS):
runtime Deno local y paquete EJS fijado, sin descargar scripts remotos durante el trabajo.

La fuente pasa al mismo `create_job`/`process_job`, Basic Pitch, `SongLibrary`,
generador MusicXML y modelo de práctica que los archivos subidos. La biblioteca
conserva URL original/canónica, desplazamiento, audio, notas, revisiones y manos.

## Dependencias comprobadas en el Python del worker

| Componente | Versión ejecutada |
|---|---|
| Python local | 3.12.3 |
| yt-dlp | 2026.11.23 |
| yt-dlp-ejs | 0.8.0 |
| Deno | 2.9.8 |
| FFmpeg y ffprobe | N-129278-g6e839cf771-20261124 |
| Basic Pitch | 0.4.0 |
| ONNX Runtime CPU | 1.23.2 |

`audio:setup` fija paquetes y hashes de los binarios; no modifica paquetes globales.
`audio:doctor` verifica versiones, rutas, modelo, importación del runtime y permisos
del directorio temporal sin instalar ni escribir archivos. Las pruebas también
verifican ejecutables locales con PATH vacío. `.tools/audio-venv` ocupa 783 MB y
`.tools/audio-bin` 434 MB en este equipo. Windows x64 está contemplado en el
instalador y la terminación de procesos, pero **no fue ejecutado**.

## Enlaces, límites y recuperación

El enlace proporcionado conserva `D-X1CwyQLYo` y la URL original, y se normaliza a
`https://www.youtube.com/watch?v=D-X1CwyQLYo`. `list` y `start_radio` no participan
en la descarga; `start_radio=1` no produce un inicio de un segundo. `noplaylist`
está activado. `t`/`start` reales se guardan aparte y una playlist sin vídeo se rechaza.

- 100 MB de entrada, incluidos bytes transferidos por solicitudes de rango.
- 10 minutos por fuente importada y 180 segundos por transcripción.
- Un vídeo largo permite seleccionar hasta 180 segundos antes de adquirir bytes;
  se conserva el desplazamiento y no se recorta silenciosamente.
- Resolución limitada a 75 segundos, adquisición a 240 y transcripción a 900.
- Un worker de adquisición y uno de transcripción; trabajos deduplicados, cancelación
  de procesos y descarte de resultados tardíos. El reinicio recupera estados interrumpidos.
- Archivos vacíos, HTML, manifiestos, ausencia de audio, duración incompleta y exceso
  de tamaño no producen `ready`. La validación comprueba archivo, ffprobe y decodificación.
- Solo HTTP(S) público, DNS/redirects comprobados y dirección pública fijada para
  los bytes. FFmpeg recibe un relay local con token aleatorio de un solo recurso.
- No se usan cookies de navegador, cuentas, proxies rotatorios, TLS desactivado ni
  evasión de DRM. Los errores públicos y diagnósticos omiten URLs firmadas.

La disponibilidad técnica, el acceso de una fuente y los derechos sobre ella son
estados distintos. El proveedor no devuelve una autorización inventada. En la
fuente proporcionada, el campo de licencia fue `null`; la prueba no acredita una licencia.

## Evidencia real y su alcance

La ejecución anterior finalizó antes de reanudar este trabajo. Se comprobó el
reporte y se conservaron sus archivos, sin repetir la adquisición:

- Vídeo original: 117 segundos; selección explícita 0–12 segundos.
- Transferencia real: 327.680 bytes; WAV validado: **528.960 bytes**, 11,992789 s.
- SHA-256 del WAV: `348733cfe1edacea88e8a8d3e7c7f85dac845de9b2d23be76603cbc702eaeb40`.
- Basic Pitch CPU: **15 notas**, trabajo `completed`. La inferencia anterior tardó
  373,37 s y el proceso completo 457,40 s; no se presenta como rendimiento habitual.
- [Reporte original](./audio-evidence/youtube-real.json), con parámetros, notas y modelo.

La prueba `--youtube-saved` copia esos registros SQLite y archivos a un directorio
de prueba aislado. Arranca el servidor real y recupera la transcripción real; no
inyecta respuestas de proveedor, inferencia ni biblioteca. Verificó:

1. Audio original reproducible y cabezas de nota visibles en OSMD, sin notas sin mapear.
2. Corrección de la primera nota a izquierda y guardado en IndexedDB.
3. Derecha: objetivo MIDI 66; izquierda: 61; ambas: 61. Aciertos mediante el evaluador
   existente y puerto MIDI simulado realmente abierto. Se reinicia el ejercicio
   después de cada cambio de mano porque el selector conserva el compás.
4. Exportación de copia, MusicXML (12.578 bytes) y MIDI (176 bytes).
5. Recarga, reapertura y partitura visible con todas las rutas de audio bloqueadas.

Resultado: **1/1 PASS**, 7,3 s de caso; 9,4 s total.
[Metadatos de biblioteca](./audio-evidence/youtube-saved-ui.json) y
[captura de la revisión](./audio-evidence/youtube-review.png).
La copia restaurable, con audio, queda localmente en
`.local/audio-quality/youtube-library.json`; MusicXML/MIDI en esa misma carpeta.

El intento posterior `--youtube` entró por el botón real con la URL exacta, resolvió
el vídeo y falló antes de obtener audio completo: **SOURCE_RESTRICTED**, última etapa
completada **Metadatos resueltos**. No se atribuye el fallo a un componente ausente
ni se afirma cuál de cuenta/edad/región/bloqueo remoto lo originó sin más evidencia.
[Reporte del intento](./audio-evidence/youtube-live-attempt.json).
No se reintentó con cookies, credenciales o técnicas de evasión. Esta prueba externa
queda fallida; la prueba sobre la adquisición anterior no se cuenta como una nueva descarga.

## Pruebas de regresión

La primera suite heredada de audio tenía cinco fallos. Al reanudar, no quedaban
workers ni Playwright ejecutándose. Se preservaron sus informes en
`.local/youtube-resume-before` y los del intento externo en
`.local/youtube-live-restricted-evidence`.

Se corrigió el caso controlado que recargaba y emitía MIDI con un nuevo puerto
cerrado y permiso `prompt`: ahora solicita permiso de nuevo y verifica apertura.
Las siete pruebas de audio de producción pasaron en 56,5 s; los otros fallos de
tiempo no se reprodujeron al ejecutarlas secuencialmente. No se desactivaron pruebas.

Regresión general final: **lint, typecheck y build PASS; 501/501 Vitest en 43
archivos; 15/15 Playwright habilitados en producción; 2/2 next dev/Strict Mode**.
El caso de PDF real con Audiveris permanece opt-in y omitido, igual que en el
baseline. No se atribuye su validación a este trabajo. Log conservado en
`/tmp/piano-youtube-final-regression.log`.

Audio en next dev/Strict Mode: **7/7 PASS** (1,4 minutos). Incluye el recorrido
controlado de YouTube, selección previa, recarga, manos, cancelación, dependencias
y conservación ante errores de guardado. Log: `/tmp/piano-youtube-final-audio-dev.log`.

Servicio Python final: **21/21 PASS**, incluyendo adquisición controlada, audio
decodificado real, siete formatos, cancelación de proceso, deduplicación y
conservación del audio ante fallo posterior de inferencia. Log:
`/tmp/piano-youtube-final-service.log`.

La primera ejecución dentro del sandbox fue terminada con SIGTERM al comenzar
Vitest. La regresión completa posterior fuera del sandbox terminó con código 0.

## Repetir en este equipo

```bash
cd "/ruta/a/piano-trainer"
npm run audio:doctor
npm run piano
```

Si faltan componentes: `npm run audio:setup`. Abrir `http://127.0.0.1:3000` y usar
**Crear partitura → enlace → Obtener audio del enlace**. Esperar Audio disponible,
elegir un fragmento de hasta tres minutos y pulsar Crear partitura. Revisar notas
y manos, guardar y Practicar. Tras la corrección, `SOURCE_RESTRICTED` requiere
evidencia explícita; un 403 sin motivo se muestra como `HTTP_FORBIDDEN`.
Reinstalar componentes no demuestra que lo resuelva.

Para revisar ahora el resultado conservado: **Mi biblioteca → Restaurar copia**,
seleccionar `.local/audio-quality/youtube-library.json`, abrir Escuchar · Revisar
y luego Practicar. Esto reutiliza la adquisición real existente.

```bash
npm run test:regression
npm run test:audio:service
npm run test:e2e:audio
npm run test:e2e:audio:dev
# Prueba externa explícita; requiere que la fuente vuelva a ser accesible:
npm run test:e2e:audio -- --youtube
# Comprobar la adquisición anterior sin volver a descargar:
npm run test:e2e:audio -- --youtube-saved
```

## Archivos de esta integración

- `services/audio/{provider,media_worker,media_errors,dependencies}.py`: proveedor,
  adquisición, errores y diagnóstico; `server.py`/`sources.py`: trabajos y URLs.
- `services/audio/requirements-media.lock.txt`, `scripts/setup-media.py`,
  `scripts/setup-audio.mjs`: instalación local reproducible.
- `src/app/api/audio/[...path]/route.ts`: proxy local para fuentes, adquisición y trabajos.
- `src/features/transcription/{domain/types.ts,ui/audio-studio.tsx,infrastructure/library.ts}`:
  estados, selección previa, recuperación y desplazamiento de procedencia.
- `services/audio/test_youtube.py`, `validate_youtube.py`, `e2e_server.py`,
  `e2e-audio/*.ts`, `playwright.audio.config.ts`, `scripts/audio-e2e.mjs`: pruebas
  controladas, adquisición real y recuperación de registros reales.
- README, guía de instalación y este informe: comandos, evidencia y límites actuales.

No se publicaron cambios en GitHub ni Render. Validación física del NUX, Windows,
calidad musical con referencia alineada y separación instrumental siguen pendientes.
