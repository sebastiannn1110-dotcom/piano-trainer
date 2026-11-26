# Diagnóstico de adquisición de YouTube — 2026-11-25

## Causa comprobada

En la reproducción de `D-X1CwyQLYo`, yt-dlp resuelve un vídeo **público**, de 117 s,
y selecciona formato **251, HTTPS, WebM/Opus**, cliente predeterminado `TVHTML5`.
La petición de bytes a `googlevideo.com` recibe **HTTP 403 Forbidden**, servidor
`gvs 1.0`, `Content-Type: text/plain`, **cuerpo vacío**. El rechazo ocurre antes
de decodificar audio o ejecutar Basic Pitch.

El error de una petición nativa de la biblioteca yt-dlp, ejecutada en el mismo
Python del worker, es exactamente:

```text
HTTP Error 403: Forbidden
```

Nuestro relay observa `HTTP 403 Forbidden`. En este recorrido yt-dlp **no falló al
extraer los metadatos**: la descarga la hace nuestro relay. Por eso buscar solamente
una excepción de yt-dlp durante `extract_info` no revelaba el fallo de adquisición.

La respuesta no identifica por qué el CDN rechaza esa petición. No prueba una
restricción por edad, cuenta, país, DRM, verificación anti-bot o PO Token.
Tampoco demuestra un bloqueo general de la IP: otra fuente de YouTube entrega
audio en este mismo entorno. No se probaron cookies, credenciales, proxies,
clientes alternativos forzados, cambios de formato para evitar el rechazo ni TLS inseguro.

Un 403 vacío tampoco permite distinguir una firma rechazada de una política de
entrega del servidor. La comparación nativa descarta que el rechazo dependa
exclusivamente de nuestro relay, pero no certifica que yt-dlp haya generado una
URL aceptable para ese recurso. Afirmar una causa interna más específica sin
información del proveedor sería inventarla.

Evidencia: [comparación antes de corregir](audio-evidence/acquisition-diagnosis/before-original-network.json)
y [petición nativa y worker corregido](audio-evidence/acquisition-diagnosis/after-original-network.json).

## Qué puede recuperarse del intento histórico

Los `diagnostic.txt` del intento histórico, incluidos los de la fuente
`8572d4e32219adb19627808523ac63d19efdfab24fa3670a057fd0157e172da5`, contienen
únicamente el mensaje genérico traducido. El detalle original **ya fue destruido**;
no es posible reconstruirlo retrospectivamente con certeza.

La reproducción instrumentada antes de cambiar la clasificación capturó
`HTTP 403` como entrada original de `classify`, para 12 y 117 segundos.
Es evidencia del fallo reproducido, no un supuesto log recuperado del pasado.

| Intento | Resultado | Alcance |
|---|---|---|
| Éxito anterior, 0–12 s | 327.680 bytes transferidos, WAV 528.960 bytes, 15 notas | Adquisición real histórica; su informe no registraba formato ID, cabeceras ni CDN |
| Fallo histórico desde UI, 0–117 s | `SOURCE_RESTRICTED`, metadatos resueltos | Mensaje original perdido; la clasificación no demostraba una restricción |
| Reproducción anterior a la corrección, 0–12 y 0–117 s | HTTP 403 → `SOURCE_RESTRICTED` | Misma URL de medios recién resuelta para ambos intervalos |
| Relay con cabeceras predeterminadas / cabeceras del extractor | HTTP 403 en ambos | Las cabeceras omitidas no explican este rechazo observado |
| Petición HTTP nativa de yt-dlp | `HTTP Error 403: Forbidden` | Mismo Python, URL y cabeceras; independiente de nuestro transporte HTTP |
| Worker corregido, 0–12 y 0–117 s | `HTTP_FORBIDDEN`, fase `download`, HTTP 403 | Se conserva el detalle, host final, formato y protocolo |

La URL del CDN se generó nuevamente; su expiración indicada estaba unas seis horas
en el futuro. La diferencia de longitud del fragmento no explica el fallo
reproducido. No hay evidencia de que reinstalar dependencias lo solucione.

## Auditoría y correcciones locales

- **`provider.py`**: ejecuta `media_worker.py` con `sys.executable`; el lanzador usa
  `.tools/audio-venv/bin/python`. No había otro Python ni un binario yt-dlp global.
  `acquire` vuelve a resolver la fuente, no reutiliza una URL firmada persistida.
  Su disponibilidad comprueba componentes locales; no certifica acceso a un vídeo.
  Se verificó este contrato con una prueba; no necesitó cambios.
- **`media_errors.py`**: HTTP 403 ya no significa `SOURCE_RESTRICTED`.
  Se mantienen restricciones únicamente ante evidencia explícita, con motivo
  específico. Un error de formato ya no cae en la coincidencia genérica
  `not available` → vídeo eliminado. HTTP, DNS, TLS, conexión, configuración y
  decodificación tienen categorías propias. Los números dentro de IDs no se
  interpretan como estados HTTP.
- **`media_worker.py`**: conserva errores y avisos del extractor; el logger anterior
  los descartaba. El relay conserva el estado HTTP original antes de la traducción,
  la fase y el host final, y comunica un 502 local a FFmpeg sin sustituir la causa
  remota. Los resets al leer del servidor ya no se ignoran como si FFmpeg hubiera
  cerrado el fragmento. Las cabeceras no sensibles del extractor se transmiten;
  se excluyen credenciales, Host, Range externo y CR/LF. Esto corrige un defecto
  de integración, pero no se presenta como solución del 403 observado.
- **`server.py`**: ya no recorta stderr a 2.000 caracteres *antes* de analizar el
  JSON, lo que corrompía diagnósticos largos. El límite del proceso sigue vigente.
  Persiste y devuelve el diagnóstico acotado, lo limpia al reintentar y conserva
  el error original incluso cuando atraviesa worker, JSON, SQLite y API.
- **`sources.py`**: la adquisición HTTP directa conserva estado, host y errores
  de transporte. El rechazo de redes privadas conserva `UNSAFE_URL`.
- **Interfaz de importación**: «Diagnóstico de importación» incluye la causa concreta.
  Ejemplo: `phase=download`, `httpStatus=403`, `detail=HTTP 403 Forbidden`,
  `host=…googlevideo.com`, `formatId=251`, `protocol=https`.

Los diagnósticos eliminan URLs firmadas, cookies y tokens antes de persistir o
mostrarse. No se modificaron MIDI, pentagrama, evaluador, biblioteca ni motor
de transcripción. No se reinstaló ninguna dependencia. Todo el trabajo es local.

## Fuentes y entorno controlados

Se ejecutó desde `.tools/audio-venv/bin/python` (3.12.3), con yt-dlp 2026.11.23,
EJS 0.8.0, Deno 2.9.8, FFmpeg/ffprobe N-129278-g6e839cf771-20261124,
Basic Pitch 0.4.0 y ONNX Runtime 1.23.2. [Diagnóstico local](audio-evidence/acquisition-diagnosis/dependencies.json).

Una primera ejecución aislada tuvo un fallo DNS causado por el sandbox. Se guardó
separadamente y se repitió con red permitida; ese resultado no se confundió con
una respuesta de YouTube.

- **`D-X1CwyQLYo`**, fuente aportada: HTTP 403 en el CDN, metadatos públicos.
- **`BaW_jenozKc`**, vídeo de prueba tradicional de yt-dlp: el extractor informa
  `This video is unavailable`; no se adquiere audio. Es un control negativo de
  disponibilidad, distinto de HTTP 403.
- **`aqz-KE-bpKQ`**, Big Buck Bunny: metadatos públicos, formato 258 M4A/AAC;
  HTTP 206 y 1.024 bytes tanto con yt-dlp nativo como con nuestro transporte.
  El flujo real en navegador obtiene 40–52 s, 851.968 bytes de red, WAV validado
  de 529.278 bytes y 12 s. © 2008 Blender Foundation / www.bigbuckbunny.org;
  [licencia del proyecto CC BY 3.0](https://peach.blender.org/about/).
  Se usa como control técnico; no se afirma precisión pianística de su banda sonora.
- **Beethoven, Sonata 14**, interpretación de Dorian Pâquet: control de audio
  acústico por URL directa, [fuente y CC BY-SA 4.0](https://commons.wikimedia.org/wiki/File:Beethoven_Sonate_n14_1er_mvt.wav).
- **Muestras sintéticas propias CC0**: regresión determinista y generación de partitura.

Los controles HTTP sintéticos prueban 403, 404, 429, 503, DNS, TLS, resets,
timeout, formatos, DRM, restricciones explícitas y configuración ausente.
No se presentan como descargas reales de YouTube.

## Reproducción

```bash
npm run audio:doctor
.tools/audio-venv/bin/python services/audio/diagnose_acquisition.py \
  --url 'https://www.youtube.com/watch?v=D-X1CwyQLYo' \
  --output .local/audio-diagnosis/recheck.json --acquire
npm run test:audio:service
npm run test:regression
npm run test:audio:quality
npm run test:e2e:audio
npm run test:e2e:audio:dev
npm run test:e2e:audio -- --youtube-control
npm run test:e2e:audio -- --remote
```

`diagnose_acquisition.py` consulta metadatos y hace lecturas de 1.024 bytes con la
misma URL resuelta. `--acquire` añade conversiones limitadas de 12 s y hasta 180 s;
no publica, no instala componentes ni cambia la identidad del cliente.

Un servicio Python ya iniciado debe reiniciarse para cargar estas correcciones.
Los registros históricos se conservan sin inventar una causa: abrir el diagnóstico
y pulsar **Reintentar adquisición** genera evidencia nueva. No usar `audio:setup`
para tratar un HTTP 403 con todas las dependencias disponibles.

## Resultados de validación

| Prueba | Resultado final |
|---|---|
| `npm run test:regression` | Lint, tipos y build PASS; 501/501 Vitest, 43 archivos; 15/15 E2E producción; 2/2 desarrollo |
| Audiveris PDF real | 1 caso opt-in omitido, como en la regresión preexistente; fuera del cambio de audio |
| `npm run test:audio:service` | 28/28 PASS; incluye errores largos atravesando proceso real/SQLite y relay HTTP real con upstream controlado |
| Audio en producción | 7 casos preexistentes PASS; nuevo caso de diagnóstico PASS en repetición dirigida tras corregir su selector |
| `npm run test:e2e:audio -- --dev` | 8/8 PASS, incluidos diagnóstico, generación, manos, persistencia y cancelación |
| Calidad sintética | PASS; F1 de aceptación 0,820513 ≥ 0,80; no se cambiaron umbrales ni motor |
| Reinicio real del servicio | PASS; recupera `interrupted`, reintenta, completa 3 notas y conserva un único trabajo |
| `--youtube-control` | PASS: descarga real 40–52 s → Basic Pitch → 56 notas → OSMD → guardado → MusicXML de 31.861 caracteres |
| `--remote` | PASS: descarga real Wikimedia → 12 s → 60 notas → partitura guardada, 23,5 s total |
| `--youtube` original, 2026-11-26 00:10:20 UTC | **FAIL externo**: CDN HTTP 403; el test esperaba `ready`. No se convirtió en éxito ni se sustituyó por fixture |

El nuevo caso de interfaz inicialmente seleccionaba dos `role=alert`: el mensaje
de la aplicación y el anunciador de rutas de Next.js. Se limitó el selector a la
región de importación, sin cambiar el comportamiento de la aplicación. Pasó en
producción (2,3 s) y en la suite completa de desarrollo. También se repitieron
lint y tipos después del ajuste de los tests.

Las primeras pruebas de sockets dentro del sandbox no podían abrir loopback;
se repitieron fuera de él. No son evidencia de un fallo de red de YouTube.

[Resumen verificable](audio-evidence/acquisition-diagnosis/verification.json),
[último fallo original con diagnóstico](audio-evidence/acquisition-diagnosis/original-current-ui.json),
[partitura de control](../.local/audio-diagnosis/control-score.musicxml) y
[captura de control](../.local/audio-diagnosis/control-score.png).
Logs y traza del fallo original: `.local/audio-diagnosis/logs` y
`.local/audio-diagnosis/original-ui-failure`. La partitura de control se genera de
audio con acompañamiento/efectos; estos resultados verifican el recorrido técnico,
no la exactitud de su notación. Ninguna de estas pruebas usa un piano físico.
