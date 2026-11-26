# Crear partituras desde audio: instalación y uso

## Estado

Funciona localmente con archivos, URLs directas públicas y vídeos de YouTube
compatibles mediante yt-dlp. Se validan bytes, pista de audio, duración y
decodificación antes de transcribir. La disponibilidad técnica no acredita derechos
sobre una fuente. No hay separación instrumental ni adaptación para piano.
[Evidencia de YouTube](./YOUTUBE-VALIDATION.md).

## Instalación reproducible

Ubuntu: Node ≥20.9, Python 3.12 con `venv`, Chrome/Edge. Entorno comprobado:
Python 3.12.3, Basic Pitch 0.4.0, ONNX Runtime 1.23.2 CPU, imageio-ffmpeg 0.6.0
(fallback FFmpeg 7.0.2). La adquisición usa FFmpeg/ffprobe
N-129278-g6e839cf771-20261124, Deno 2.9.8, yt-dlp 2026.11.23 y yt-dlp-ejs 0.8.0.
Versiones transitivas en
`services/audio/requirements.lock.txt`.

```bash
cd "/ruta/a/piano-trainer"
npm ci
npm run audio:setup
npm run audio:doctor
npm run piano
```

Abrir **http://127.0.0.1:3000**. Usa siempre el mismo origen: IndexedDB de
`localhost` y `127.0.0.1`, o puertos distintos, son bibliotecas distintas.

`npm run piano` inicia Next y el servicio auxiliar. Ctrl+C cierra ambos.
La instalación descarga paquetes/modelo, **no canciones del usuario**.
No necesita sudo, CUDA, TensorFlow, una cuenta ni una suscripción.
Todo Python queda en `.tools/audio-venv`; no modifica Python global. FFmpeg,
ffprobe y Deno se instalan en `.tools/audio-bin`, con versiones y SHA-256 fijados
en `scripts/setup-media.py`; yt-dlp/EJS en `requirements-media.lock.txt`.

`audio:doctor` solo comprueba, no instala ni crea archivos. Usa el mismo Python
y resolución de ejecutables que el worker. Admite rutas absolutas con espacios
en `PIANO_FFMPEG`, `PIANO_FFPROBE` y `PIANO_DENO`. Se prefieren esas rutas, luego
los binarios locales y después PATH. `PIANO_AUDIO_DATA` cambia el directorio
escribible de trabajos y `PIANO_AUDIO_PORT` el puerto del servicio (8766).
Configura las variables en el entorno de `npm run piano` para ambos procesos.

Para ejecución compilada:

```bash
npm run build
npm run piano -- --production
```

Para separar procesos:

```bash
npm run audio:service
npm run dev -- --hostname 127.0.0.1
```

Sin el servicio de audio, MIDI, MusicXML y biblioteca siguen funcionando.
El error de importación explica los comandos de instalación/inicio.

Windows: los scripts Node detectan `Scripts/python.exe`, no requieren bash.
Instala Python 3.12 x64 con `venv` y Node, y usa los mismos comandos en PowerShell.
El lock puede instalar wheels específicos de la plataforma. **Windows no se ejecutó
en esta validación**; el instalador contempla FFmpeg/ffprobe y Deno oficiales
para Windows x64, con hashes fijados. No se afirma equivalencia validada de codecs/consumo en Windows.

## Uso

1. **Crear partitura** → pegar URL de YouTube o directa y **Obtener audio del enlace**,
   o subir archivo. Si el vídeo supera 180 segundos, tiene un inicio explícito o
   la pista completa supera 100 MB, primero se muestra su duración y se pide un
   intervalo de hasta 180 segundos. **Obtener fragmento** conserva su desplazamiento.
   Se procesa un solo vídeo; `list` y `start_radio` se ignoran, `t`/`start` reales
   se conservan como inicio sugerido. Una playlist sin vídeo requiere elegir uno.
2. Esperar **Audio disponible**; esto significa que FFmpeg decodificó una pista real.
3. Seleccionar piano solo, canción completa o fragmento. Para 00:35–01:20,
   introducir inicio **35** y final **80**. Escuchar antes de procesar.
4. **Crear partitura** crea un trabajo persistente. Se puede cancelar o reintentar.
5. Se guarda automáticamente un borrador en la biblioteca y se abre la revisión.
6. Escuchar original y transcripción; revisar tempo, compás, inicio, anacrusa y notas.
   Las medidas de edición son pulsos de negra (0 = inicio), con paso de 0,25.
   Cambiar tempo conserva posiciones escritas. **Recuantizar desde original** aplica
   tempo/inicio/rejilla a los eventos originales y restablece notas/manos en una nueva
   revisión. Deshacer permite recuperar el trabajo anterior.
7. Seleccionar casillas de notas, acorde o rango. **Asignar a derecha/izquierda** no
   cambia automáticamente el pentagrama: sirve también para manos cruzadas.
   La tabla distingue sugerencias y correcciones. No se propone digitación.
8. Editar altura, inicio, duración o pentagrama; insertar, eliminar o excluir notas.
   Los silencios se reconstruyen al cambiar sus notas vecinas. Se guardan revisiones
   y el borrador original permanece disponible. Exportar MusicXML/MIDI es opcional.
9. **Practicar** abre el mismo flujo de MusicXML. Elegir derecha, izquierda o ambas.
   Aprendizaje y Ritmo, velocidad, metrónomo, teclado y feedback existentes se conservan.
   El acompañamiento sintetizado de la otra mano es un transporte libre desde la
   posición actual: no sigue las esperas del modo Aprendizaje ni se sincroniza con el
   count-in del modo Ritmo. Nunca entra al evaluador MIDI.
10. Biblioteca → **Copia de seguridad** para trasladar canciones, originales,
    revisiones y audio conservado a otro navegador/equipo. **Restaurar copia** agrega
    canciones ausentes y conserva las existentes. El formato es JSON local versionado.

## Formatos y límites

- WAV/PCM, MP3, FLAC, AAC/ADTS, M4A, MP4 y WebM con audio: decodificados realmente
  con FFmpeg. No todos los codecs existentes están garantizados por la extensión.
- Máximo 100 MB de entrada, 10 minutos por fuente y 3 minutos por trabajo.
- Archivos y URLs directas de más de diez minutos se rechazan. En YouTube se
  puede elegir un fragmento antes de descargar aunque el vídeo sea más largo.
  Nunca se publica un recorte automático como canción completa.
- 1 trabajo CPU simultáneo; 2 hilos de cálculo; inferencia limitada a 15 minutos de
  ejecución; preparación a 3 minutos; descarga directa a 2 minutos y 5 redirecciones.
  YouTube: resolución a 75 segundos, adquisición a 240 segundos y transferencia
  limitada a 100 MB incluso contando solicitudes de rangos.
- Máximo 12.000 eventos por trabajo y 2 GB de archivo local; margen mínimo libre 512 MB.
- URLs HTTP/HTTPS públicas en puertos 80/443. No playlists, páginas HTML, credenciales,
  redes privadas, enlaces con acceso de cuenta, DRM ni fuentes protegidas.
- Polifonía, voces, silencios, alteraciones, duraciones individuales y ligaduras;
  rejillas binarias hasta semicorchea. No se infieren rubato/mapas de tempo,
  tonalidad, tresillos, repeticiones, articulación o digitación desde audio.
- Estimación de tempo por intervalos entre ataques, ambigua a mitad/doble pulso.
  El 4/4 inicial es una opción de edición explícita, no un compás detectado.

## Persistencia y recuperación

`piano-trainer` IndexedDB v2 conserva preferencias previas y agrega `songs`.
Cada canción tiene original en segundos, notación, versiones, MusicXML, MIDI,
estado de revisión y última práctica. El audio del fragmento se incluye por defecto;
la casilla avanzada controla esa copia adicional en el navegador.

`.local/audio` contiene SQLite (`jobs.sqlite3`), fuentes originales, WAV normalizado,
fragmentos, resultados JSON y diagnóstico de procesos fallidos. Los resultados se
recuperan al abrir Crear partitura o Mi biblioteca. Un reinicio del servicio marca
trabajos activos como interrumpidos; **Reintentar** usa fuentes/fragmentos existentes.
La identidad incluye hash del audio normalizado, fragmento, modelo/pesos y parámetros.
Un trabajo cancelado no publica un resultado tardío. Un trabajo ya completado se
devuelve como completado si llega una cancelación obsoleta.

Guardar puede fallar por cuota del navegador. El servicio conserva audio y resultado;
**Revisar / reintentar guardado** intenta guardar sin otra inferencia. Las revisiones
que no pudieron guardarse permanecen en pantalla y muestran un error: no cierres
la página hasta reintentar. No se confunde procesada con revisada o dominada.

Para archivar/liberar espacio: exporta y verifica primero una copia de la biblioteca,
cierra ambos procesos y mueve **toda** `.local/audio` a una carpeta de respaldo. Al
reiniciar se crea un archivo de trabajos vacío. Las canciones con audio conservado
en IndexedDB no dependen de esa carpeta. No elimines archivos individuales dejando
referencias de trabajos incoherentes. Mantén el respaldo si desmarcaste conservar audio.

## Modelo y licencias

- Código y checkpoint oficial `basic-pitch==0.4.0`: [Spotify, Apache-2.0](https://github.com/spotify/basic-pitch).
  Checkpoint incluido en el wheel PyPI, `saved_models/icassp_2022/nmp.onnx`:
  **230.444 bytes**, SHA-256
  `2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec`.
  El instalador verifica/repara los pesos; el adaptador verifica antes de inferir.
- [ONNX Runtime](https://github.com/microsoft/onnxruntime): MIT. CPU obligatoria,
  GPU no necesaria ni habilitada en este adaptador.
- [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg): BSD-2-Clause para el
  wrapper; FFmpeg tiene su propia licencia. El binario Linux instalado informa
  `--enable-gpl --enable-version3` (GPLv3). No se incorporan binarios a git.
- El perfil original de transcripción ocupaba **739 MB**; los binarios de
  adquisición son adicionales, frente a ~225 KiB del modelo. Reserva al menos
  2 GB para instalación y datos de prueba; las canciones requieren espacio adicional. RAM observada de inferencia corta: ~264–371 MiB; no es una cota para
  todos los audios ni incluye el navegador/Next.
- Basic Pitch 0.4.0 declara TensorFlow antiguo en Python ≥3.11. Se instala con
  `--no-deps` y lock explícito para usar ONNX en Python 3.12. `pip check` puede señalar
  la dependencia declarativa de TensorFlow; la prueba real ONNX verifica este perfil.
  `setuptools==80.9.0` se conserva por `pkg_resources` en resampy 0.4.2.

No se eligió Transkun: PyTorch/torchaudio y checkpoints más grandes, sin inferencia
local comparativa realizada; no se atribuyen resultados medidos a ese candidato.
Basic Pitch TS es alternativa posible, no instalada. music21 no es un transcriptor;
la notación se construye en TypeScript para reutilizar el modelo musical existente.

Se consultó [Demucs](https://github.com/facebookresearch/demucs): su modelo de seis
fuentes describe el piano como experimental. No se instaló ni se midió una mejora
con separación; **otros instrumentos** nunca se etiqueta como piano aislado.

## Pruebas

```bash
npm run test:regression
npm run test:audio:service
npm run test:audio:quality
npm run test:e2e:audio
npm run test:e2e:audio:dev
# Ubuntu: interrupción y reinicio real en un entorno temporal aislado
.tools/audio-venv/bin/python services/audio/validate_restart.py
```

La suite de audio necesita instalación previa y build para producción; genera
fixtures propias. La adquisición de la muestra acústica autorizada es separada:

```bash
npm run audio:validate:remote
# Comprobar además el recorrido de URL en navegador (red, opt-in):
npm run test:e2e:audio -- --remote
# YouTube real, prueba separada con el enlace proporcionado para esta integración:
npm run test:e2e:audio -- --youtube
# Validar la adquisición real ya guardada (sin nueva descarga):
npm run test:e2e:audio -- --youtube-saved
```

Ese comando descarga una grabación CC BY-SA de Wikimedia por el mismo adaptador
de URL directa, guarda la atribución y crea un fragmento explícito de 12 segundos.
No depende de YouTube ni se ejecuta automáticamente con las regresiones rápidas.
Con la muestra local presente, las dos suites de navegador ejecutan también el caso
acústico. Sin ella se informa como omitido; nunca equivale a validación real.
La opción `--remote` descarga la fuente pública desde la pantalla Crear partitura,
selecciona 0–12 segundos, escucha el audio, transcribe y comprueba la procedencia
en la copia de biblioteca. Necesita el build de producción y acceso a Wikimedia.
No se incluye en la regresión normal para no depender de un servidor externo.

Validación física pendiente: conectar NUX (`Digital Piano` / `DREAM S.A.S.`), elegir
una canción revisada y comprobar derecha, izquierda, ambas, sustain, reconexión,
Aprendizaje y Ritmo. MIDI simulado no sustituye este recorrido.
