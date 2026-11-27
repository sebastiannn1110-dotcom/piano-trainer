# Multimedia ampliada: implementación y evidencia

## Qué cambia

Crear partitura presenta **Subir audio o vídeo**, **URL directa de audio o vídeo** y **Enlace de plataforma**. La extensión y el MIME ya no restringen el selector: FFprobe inspecciona el contenido real y las pistas. Los vídeos se procesan con `-map` para la pista elegida y `-vn -sn -dn`; no se decodifica la imagen del vídeo. El navegador previsualiza el WAV resultante, por lo que no necesita admitir el códec de vídeo original.

Una fuente con varias pistas espera a que el usuario elija una. Una fuente local/directa de más de diez minutos espera la selección del fragmento; el archivo original permanece intacto. La vista muestra índice, título/idioma, códec y canales. La posición de origen se guarda separadamente de las notas relativas al fragmento, también en la copia portable y en las versiones revisadas.

Límites distintos: **100 MB por archivo o adquisición, 2 horas de duración original, 10 minutos de audio preparado automáticamente para una sola pista, 180 segundos por fragmento seleccionado y por transcripción**. Una URL directa se descarga completa dentro de 100 MB antes de inspeccionarla; se avisa antes del botón. Los enlaces de plataformas usan lectura por rango cuando la fuente lo permite, con presupuesto de bytes incluso entre seeks; una fuente que no permite adquirir el intervalo bajo esos límites falla explícitamente. No hay truncado silencioso ni directos indefinidos.

Se mantiene una adquisición y una inferencia concurrentes como máximo, cancelación, timeout por etapa, recuperación explícita e identificación de trabajos por contenido/fragmento/configuración. No cambia Basic Pitch ONNX ni se incorporan servicios de pago. La revisión musical conserva las versiones anteriores y continúa siendo necesaria.

## Formatos realmente comprobados

`services/audio/test_media_formats.py` genera material original y lo decodifica con los FFmpeg/ffprobe instalados. Se verifica duración, pistas, presencia de vídeo y publicación del audio preparado, incluso con nombre de archivo de extensión no habitual.

| Contenedor | Códec de audio probado | Vídeo real en la muestra |
|---|---|---|
| WAV | PCM 16 bits | No |
| MP3 | MP3 / libmp3lame | No |
| FLAC | FLAC | No |
| M4A | AAC | No |
| AAC / ADTS | AAC | No |
| Ogg | Vorbis | No |
| Ogg | Opus | No |
| AIFF | PCM big endian | No |
| MP4 | AAC | MPEG-4 |
| MOV | PCM | MPEG-4 |
| MKV | FLAC | MPEG-4 |
| AVI | PCM | MPEG-4 |
| WebM | Opus | VP8 |

La whitelist también contempla AU, ASF, MPEG, MPEG-TS, WavPack y APE como contenedores independientes de FFmpeg, pero no se afirma haber probado todas sus combinaciones de códecs. Un códec ausente produce un error específico. Se distinguen archivo corrupto y vídeo sin audio.

La prueba multipista genera dos senos diferentes, escoge la segunda pista y comprueba la frecuencia del WAV, su duración/offset y el hash intacto del original. La prueba de fuente larga utiliza 610 segundos y extrae exactamente 605–609 s sin decodificar previamente toda la fuente. HLS, DASH/XML, M3U, PLS y FFconcat se rechazan antes de ejecutar FFprobe; FFmpeg mantiene whitelist de protocolos y contenedores sin demuxers de manifiestos.

## Enlaces y seguridad

YouTube conserva sus formas cortas, shorts, embed y tiempo inicial; listas/radio se normalizan a un vídeo individual. Vimeo acepta un ID público individual; SoundCloud una pista, no álbumes/listas. Se cargan únicamente `YoutubeIE`, `VimeoIE` o `SoundcloudIE`, sin extractor genérico. La integración usa la versión fijada de yt-dlp; no se descarga una actualización en la práctica.

Los extractores sólo pueden resolver direcciones públicas. El audio se entrega a FFmpeg mediante un relay de un solo recurso: DNS público fijado por conexión, redirecciones revalidadas, cabeceras de credenciales excluidas, límite acumulado de bytes y timeout. Sólo se admiten medios HTTP(S) independientes; **no se permite que un manifiesto haga peticiones a subrecursos**. No se usan cookies, cuentas, proxies externos ni se desactiva TLS. Autenticación/CSRF de producción, worker loopback y endpoints existentes permanecen activos.

El archivo `services/audio/validate_platforms.py --network` es una comprobación explícita de red, fuera de los tests offline. Fuente autorizada: **Big Buck Bunny**, © 2008 Blender Foundation, CC BY 3.0 ([licencia del proyecto](https://peach.blender.org/about/)). Sólo solicita cuatro segundos para adquisición, no evalúa precisión pianística y los medios permanecen en `.local`.

Resultado real desde este equipo, 26 de noviembre de 2026:

- Vimeo `1084537`: el extractor informa de que su cliente requiere iniciar sesión. Se presenta como restricción de autenticación; no se intentó usar cookies o eludirla.
- YouTube `YE7VzlLtp-4`: metadatos resueltos, pero el CDN de audio devuelve **HTTP 403**. No aporta una causa de cuenta, edad o región; no se afirma haber descargado audio.
- SoundCloud: normalización, extractor restringido y rechazo de manifiestos comprobados con metadatos simulados. **No se ha validado una descarga real de SoundCloud**.

La disponibilidad de un extractor no garantiza acceso a una obra concreta. Ninguna de estas pruebas acredita acceso desde Render. Archivo local y URL directa permanecen como alternativas reales.

## Navegador y persistencia

La regresión de desarrollo/Strict Mode ejecutó los ocho escenarios de audio existentes correctamente. El caso nuevo MKV falló inicialmente al recuperar el body de una respuesta de CDP expulsada de su caché; se corrigió el test para esperar la pista visible y leer el ID persistido por la aplicación, sin variar aserciones musicales. La repetición focalizada pasó **1/1**.

Ese escenario carga vídeo + pista silenciosa + pista Do–Re–Mi, recarga antes de seleccionar, elige la pista musical, reproduce el fragmento y realiza inferencia CPU real. Resultado: **MIDI 60, 62, 64**, tres notas MusicXML visibles en OSMD. Se comprobó el avance del elemento de audio; no se afirma haber escuchado los altavoces. Evidencia: `docs/media-evidence/multitrack-ui.json` y `multitrack-review.png`.

La biblioteca personal no está limitada a las 100 piezas del recorrido. Su restauración admite hasta 5000 registros dentro del límite existente de 150 MB, conservando validación de cada registro e idempotencia. Una regresión restaura 101 importaciones sin reemplazar la canción ya guardada, y conserva la procedencia de plataforma/pista.

## Comandos y alcance de pruebas

```bash
npm run test:audio:service
npx vitest run src/features/transcription --maxWorkers=1
npm run test:e2e:audio:dev
# Sólo si se desea una comprobación de red autorizada:
.tools/audio-venv/bin/python services/audio/validate_platforms.py --network
```

Servicio Python: **37/37** tests, incluidos 13 subcasos de formatos reales, pistas, fuente larga, errores, seguridad, cancelación y recuperación. Dominio/biblioteca TypeScript: **20/20**. ESLint focalizado aprobado. El informe global registra la ejecución final de producción y contenedor de esta revisión; estas cifras no sustituyen esas comprobaciones.

Documentación primaria: [FFprobe](https://ffmpeg.org/ffprobe.html), [selección de pistas FFmpeg](https://ffmpeg.org/ffmpeg.html#Stream-selection), [extractores yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md). Se validó la instalación fijada, no se asumió compatibilidad por la lista más reciente.


## Revisión final del límite de seguridad

El proxy existente aplica la sesión personal y validación de solicitudes a todas las rutas de audio, incluidos `sources/:id/acquire`, cancelación y archivos WAV. Python exige su token interno y rechaza `Origin`. Las rutas y límites siguen compartidos: no se añadió una API pública alternativa para Vimeo/SoundCloud.

Los extractores explícitos resuelven metadatos dentro de `public_dns_only`: cada resolución de DNS, también la de redirecciones y subrecursos de configuración, rechaza direcciones privadas, reservadas y mixtas. No se habilitan extractores genéricos, cookies, credenciales ni componentes remotos. La adquisición final pasa por `open_public`, que fija la IP pública validada y vuelve a comprobar cada redirección. El relay admite un recurso con ruta aleatoria y un presupuesto acumulado de 100 MB; no actúa como proxy arbitrario. Sólo se eligen formatos HTTP independientes; HLS/DASH no se admiten como entrada de FFmpeg. El conjunto de formatos y protocolos de FFprobe/FFmpeg también impide que un manifiesto camuflado cargue archivos locales o recursos de red.

Regresión final: `npm run test:audio:service` aprobó 37/37 en 10,48 s. Incluye dos casos nuevos: metadatos de plataforma que intentan resolver un subrecurso privado (simulación de red, rechazado antes de conectar), y documentos M3U/XML con BOM o espacios que eluden el aviso inicial pero son rechazados por FFprobe real. La selección de pista rechaza booleanos, cadenas, índices inexistentes o fraccionarios; los fragmentos rechazan NaN, infinito, rangos invertidos y fuera de duración. Los casos existentes verifican redirecciones privadas, cabeceras sin credenciales, diagnósticos redactados y cancelación del proceso real.

Evidencia de plataformas: [platform-network.json](media-evidence/platform-network.json) contiene sólo las URLs públicas de Blender y diagnósticos redactados. Documenta explícitamente los fallos de acceso observados y que no se probó Render. No se publican los medios descargados ni logs privados.
