# Validación local de producción y preparación de Render

Comprobación realizada el **25 de noviembre de 2026**, hora local. **No se desplegó en Render ni se crearon recursos facturables.** GitHub y su SHA se documentan por separado en la entrega del proyecto.

## Imagen inicial construida y ejecutada

```text
piano-trainer:local
sha256:6dde0612a327371bb6b24cda8a571c6a4444220a21acd8550875125b05b1f5e5
```

`docker build -t piano-trainer:local .` terminó correctamente. El build ejecutó `npm ci` (0 vulnerabilidades), Next.js 16.4.6 en producción y la comprobación de tipos. La imagen fija Node 22.23.5 y Python 3.12.16 por digest, instala los motores desde sus lockfiles/artefactos verificados y arranca con usuario 10001. Se comprobó la disponibilidad de FFmpeg, ffprobe, Deno, yt-dlp/EJS, Basic Pitch/ONNX y Audiveris con Java incluido. No se incorporaron `.tools`, `.local`, datos de navegador, audios personales ni documentación al contexto Docker.

Comandos de validación ejecutados:

```bash
node scripts/container-smoke.mjs piano-trainer:local
node scripts/container-smoke.mjs piano-trainer:local --cpus=1 --memory-gib=2
python3 scripts/production-backup.test.py
npm run test:audio:service
npx vitest run src/features/score/infrastructure/audiveris-converter.server.test.ts
```

## Comprobación adicional desde un checkout limpio

Se construyó de nuevo usando exclusivamente el clon local del commit **`27b12688bd0b04e1043e40a89038ac4fa00af063`**. `git status --short` estaba vacío al comenzar; el contexto excluyó dependencias, motores, datos y builds del equipo. `docker build -t piano-trainer:clean .` terminó correctamente, incluyendo instalación y build de producción dentro de la imagen.

```text
piano-trainer:clean
sha256:0b208baf5736ea026c08f8cf12a4e522d4b8bcef3e5c80f886f8c70947e0ee2a
```

Como la imagen difería de la inicial, se repitieron **las doce comprobaciones completas con 1 CPU/2 GiB**, con resultado aprobado. El directorio de trabajo de la prueba fue el clon: no se sobrescribieron los informes anteriores. No se cambiaron el código de la aplicación ni los umbrales durante esta comprobación.

| Carga desde checkout limpio | Tiempo transcurrido | CPU acumulada | Máximo de memoria muestreado |
|---|---:|---:|---:|
| Audio Do–Re–Mi de 4 s | 22,20 s | 21,61 s | 550,4 MiB |
| PDF original de 1 página | 30,51 s | 30,45 s | 494,8 MiB |
| Audio y PDF simultáneos | 49,82 s | 49,77 s | 578,3 MiB |

La peor respuesta de salud durante concurrencia fue **232 ms**. Se mantienen las limitaciones de representatividad descritas abajo. [Informe con SHA del código y de la imagen](render-evidence/clean-checkout-container.json), [partitura](render-evidence/score-clean-checkout-1366.png), [cascada](render-evidence/cascade-clean-checkout-1366.png).

## Resultado del contenedor: 12 comprobaciones aprobadas

- Salud conjunta de web y Python; usuario sin privilegios; solo el puerto web publicado en loopback del equipo de prueba.
- Endpoints privados devuelven 401 sin sesión. Inicio de sesión real, cookie HttpOnly/Secure/SameSite=Strict y rechazo de Origin ajeno.
- Chromium carga JavaScript y recursos de la imagen, abre **Paseo de cinco notas** con OSMD real y cambia a Cascada. La geometría confirma partitura/cascada, controles y teclado simultáneamente visibles en 1366 × 768.
- Los diez MusicXML incluidos se sirven desde la imagen.
- Audio sintético original de cuatro segundos: Basic Pitch ONNX detecta exactamente MIDI 60, 62 y 64 (Do, Re, Mi).
- Cancelación de un trabajo asíncrono.
- Reinicio: fuentes y resultados sobreviven en el volumen; el trabajo en curso aparece como interrumpido.
- Audiveris convierte un PDF de una página del ejercicio original, generado con OSMD. El resultado contiene MusicXML con notas.
- Transcripción y PDF simultáneos, conservando una respuesta rápida del endpoint de salud.
- Copia online coherente de SQLite y archivos publicados, con comprobación de hash del audio.
- Copia offline y restauración en carpeta nueva, con integridad SQLite y hashes de archivos.
- Fallo deliberado de Python: el supervisor termina la web y el contenedor sale con código 1; no queda un servicio parcialmente sano.

Las doce comprobaciones pasaron en **ambas configuraciones: 2 CPU/4 GiB y 1 CPU/2 GiB**, con la misma imagen y sin cambiar el heap, límites de archivos, timeouts ni umbrales. El navegador utilizó una interceptación local que reproduce el salto del proxy HTTPS al HTTP interno del contenedor. No se desactivó TLS en descargas ni se verificó un certificado de Render. Los problemas encontrados en el banco de pruebas —Fetch de Node sustituyendo Host, puerto Docker aleatorio cambiado al reiniciar y finalización del propio inyector de fallo— se corrigieron sin debilitar el acceso de la aplicación.

Evidencia conservada: [informe de 4 GiB](render-evidence/container-validation.json), [informe de 2 GiB](render-evidence/container-validation-1cpu-2g.json), [partitura desde Docker](render-evidence/score-docker-1366-1cpu-2g.png), [cascada desde Docker](render-evidence/cascade-docker-1366-1cpu-2g.png).

## Recursos medidos

Memoria de todo el cgroup (`memory.current`), muestreada cada 500 ms; CPU acumulada de todos sus procesos (`cpu.stat usage_usec`). Incluye web, Python, motores y caché del sistema de archivos. No incluye Chromium, ejecutado en el equipo de pruebas. Ninguna de las dos configuraciones permite swap adicional.

**Control original: 2 CPU y 4 GiB.**

| Carga | Tiempo transcurrido | CPU acumulada | Máximo de memoria muestreado |
|---|---:|---:|---:|
| Audio Do–Re–Mi de 4 s | 35,34 s | 37,02 s | 689,1 MiB |
| PDF original de 1 página | 29,39 s | 35,61 s | 665,8 MiB |
| Audio y PDF simultáneos, cachés ya utilizadas | 23,50 s | 36,37 s | 828,0 MiB |

Durante el trabajo simultáneo, la peor respuesta de salud medida fue **121 ms**.

**Plan mínimo comprobado: 1 CPU y 2 GiB.**

| Carga | Tiempo transcurrido | CPU acumulada | Máximo de memoria muestreado |
|---|---:|---:|---:|
| Audio Do–Re–Mi de 4 s | 17,66 s | 17,32 s | 595,2 MiB |
| PDF original de 1 página | 34,00 s | 33,90 s | 543,0 MiB |
| Audio y PDF simultáneos, cachés ya utilizadas | 47,95 s | 47,94 s | 568,5 MiB |

La peor respuesta de salud durante concurrencia fue **207,1 ms**. Son ejecuciones separadas bajo distinta carga del equipo y estado de cachés: no se debe inferir que una CPU sea más rápida que dos a partir del caso de audio. Estos resultados corresponden a muestras pequeñas; no prueban todas las transcripciones de tres minutos ni todos los PDFs admitidos. La medición por muestreo puede omitir picos entre muestras.

El Blueprint propone ahora **`1c-2g` (1 CPU/2 GB)**: las doce comprobaciones pasaron y el consumo observado deja más de 1 GB de margen. El plan de 512 MB queda por debajo del consumo observado. Precio: **25 USD/mes + 1,25 USD/mes por 5 GB = 26,25 USD/mes**, en workspace Hobby, antes de impuestos y excedentes. [Fuente oficial](https://render.com/pricing).

Audiveris conserva su heap máximo de 2 GB; un PDF exigente podría alcanzar ese límite junto con la memoria del resto del servicio. Para PDFs complejos o audios más largos puede ser necesario ampliar a `2c-4g` (86,25 USD/mes con el disco), opción que también se probó. Esta recomendación inicial se basa en los casos medidos y no garantiza un límite universal para cualquier archivo aceptado.

## Otras comprobaciones focalizadas

- **28/28** pruebas del servicio de audio aprobadas después de los cambios de temporales, cierre y recuperación.
- **4/4** pruebas de backup/restauración: integridad y archivos, negativa a sobrescribir, bloqueo con servidor activo, rechazo de alteraciones y snapshot online con trabajos pendientes marcados como interrumpidos.
- **1/1** prueba de límite temporal OMR: un proceso de prueba genera un archivo disperso de 600 MB; se detiene y su directorio se elimina. Es una prueba del límite y del ciclo de vida, no de reconocimiento musical.
- ESLint de los archivos de esta preparación aprobado.
- `render.yaml` válido contra el esquema oficial vigente descargado de Render. [Evidencia y hash del esquema](render-evidence/blueprint-validation.json). El CLI de Render no está instalado: no se ejecutó `render blueprints validate`.

El conjunto completo de pruebas de interfaz, MIDI simulado y biblioteca se informa en la entrega general, sin sumar aquí ejecuciones históricas.

## Pendiente del servicio alojado y del equipo físico

- Aplicar el Blueprint y verificar su despliegue requiere una autorización posterior. No se ha probado TLS, dominio, montaje del disco, Shell/SSH, red ni rendimiento en Render.
- No se ha probado YouTube desde una IP de Render. Su disponibilidad se evalúa por fuente y sus restricciones externas permanecen diferenciadas de errores de la aplicación.
- Las pruebas usan audio sintético original, un PDF original y MIDI simulado donde corresponde. La comprobación física del NUX sigue pendiente del usuario.
- El reconocimiento automático sigue necesitando revisión musical. Esta validación no equivale a escuchar o aprobar cualquier transcripción importada.

Consulta [RENDER.md](RENDER.md) para variables, comandos, costes, límites, copias y traslado de la biblioteca entre orígenes.
