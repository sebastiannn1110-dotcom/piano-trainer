# Validación local de producción y preparación de Render

Comprobación realizada el **25 de noviembre de 2026**, hora local. **No se desplegó en Render ni se crearon recursos facturables.** GitHub y su SHA se documentan por separado en la entrega del proyecto.

## Imagen realmente construida y ejecutada

```text
piano-trainer:local
sha256:6dde0612a327371bb6b24cda8a571c6a4444220a21acd8550875125b05b1f5e5
```

`docker build -t piano-trainer:local .` terminó correctamente. El build ejecutó `npm ci` (0 vulnerabilidades), Next.js 16.4.6 en producción y la comprobación de tipos. La imagen fija Node 22.23.5 y Python 3.12.16 por digest, instala los motores desde sus lockfiles/artefactos verificados y arranca con usuario 10001. Se comprobó la disponibilidad de FFmpeg, ffprobe, Deno, yt-dlp/EJS, Basic Pitch/ONNX y Audiveris con Java incluido. No se incorporaron `.tools`, `.local`, datos de navegador, audios personales ni documentación al contexto Docker.

Comandos de validación ejecutados:

```bash
node scripts/container-smoke.mjs piano-trainer:local
python3 scripts/production-backup.test.py
npm run test:audio:service
npx vitest run src/features/score/infrastructure/audiveris-converter.server.test.ts
```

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

El navegador utilizó una interceptación local que reproduce el salto del proxy HTTPS al HTTP interno del contenedor. No se desactivó TLS en descargas ni se verificó un certificado de Render. Los problemas encontrados en el banco de pruebas —Fetch de Node sustituyendo Host, puerto Docker aleatorio cambiado al reiniciar y finalización del propio inyector de fallo— se corrigieron sin debilitar el acceso de la aplicación.

Evidencia: [informe JSON](render-evidence/container-validation.json), [partitura desde Docker](render-evidence/score-docker-1366.png), [cascada desde Docker](render-evidence/cascade-docker-1366.png).

## Recursos medidos

Contenedor limitado a **2 CPU y 4 GiB, sin swap adicional**. Memoria de todo el cgroup (`memory.current`), muestreada cada 500 ms; CPU acumulada de todos sus procesos (`cpu.stat usage_usec`). Incluye web, Python, motores y caché del sistema de archivos. No incluye Chromium, ejecutado en el equipo de pruebas.

| Carga | Tiempo transcurrido | CPU acumulada | Máximo de memoria muestreado |
|---|---:|---:|---:|
| Audio Do–Re–Mi de 4 s | 35,34 s | 37,02 s | 689,1 MiB |
| PDF original de 1 página | 29,39 s | 35,61 s | 665,8 MiB |
| Audio y PDF simultáneos, cachés ya utilizadas | 23,50 s | 36,37 s | 828,0 MiB |

Durante el trabajo simultáneo, la peor respuesta de salud medida fue **121 ms**. Estos resultados corresponden a muestras pequeñas; no prueban todas las transcripciones de tres minutos ni todos los PDFs admitidos. La medición por muestreo puede omitir picos entre muestras.

El Blueprint propone **2 CPU/4 GB** como configuración conservadora para mantener el heap Java permitido de 2 GB, una inferencia y la web con margen. Los ejemplos medidos utilizaron menos de 1 GB; no se afirma haber validado el plan 1 CPU/2 GB ni que 4 GB sea un mínimo universal. Antes de reducir recursos, debe repetirse esta prueba y una muestra representativa del usuario con el límite menor. Precio consultado: **85 USD/mes + 1,25 USD/mes por 5 GB**, en workspace Hobby, antes de impuestos y excedentes. [Fuente oficial](https://render.com/pricing).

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
