# Piano Trainer: producción personal en Docker y preparación de Render

Estado: preparación local. **Este trabajo no crea servicios ni despliega en Render.** La validación del YAML y del contenedor no prueba el acceso de YouTube desde la red de Render.

## Arquitectura

Un Web Service Docker, una instancia y un disco. Next.js (`output: standalone`) recibe HTTP en `0.0.0.0:$PORT`; Python escucha exclusivamente en `127.0.0.1:8766` dentro del mismo contenedor. El navegador utiliza `/api/...` en el dominio de la aplicación. MIDI, evaluación, OSMD y cascada se ejecutan en el navegador: no hay peticiones de red por cada nota.

`tini` recoge procesos huérfanos. `scripts/production-start.mjs` comprueba la configuración de acceso, espera la disponibilidad de Python y supervisa ambos procesos. Una salida inesperada termina el servicio con código distinto de cero. SIGTERM se propaga como SIGTERM a Next y SIGINT a Python para cerrar sus ejecutores y procesos hijos; hay un límite de 20 segundos antes de SIGKILL. Los trabajos incompletos quedan como **interrumpidos**, sin inferencia automática al reiniciar.

La imagen usa UID/GID 10001 (`piano`), Node 22.23.5 y Python 3.12.16 con versión y digest fijados, `npm ci`, los dos lockfiles Python existentes y ONNX CPU. El instalador verifica SHA-256 de FFmpeg/ffprobe, Deno, Audiveris y el modelo Basic Pitch. Audiveris incluye su Java; GTK y las fuentes se instalan para su inicialización en modo headless. EJS y yt-dlp se importan desde el mismo `/opt/audio-venv/bin/python` que atiende los trabajos. No se utiliza `.tools` del equipo ni TensorFlow.

Las bibliotecas Debian se obtienen del repositorio de seguridad de Bookworm: se permiten sus revisiones de seguridad, por lo que no se promete una imagen idéntica byte por byte. Los motores, versiones y checksums de artefactos sí están fijados en el repositorio. El build comprueba las dependencias y el arranque de Audiveris, y falla si faltan.

## Ejecutar localmente

El origen habitual se conserva:

```bash
npm ci
npm run setup:audio
npm run setup:omr
npm run piano
```

Abre `http://127.0.0.1:3000`. Las herramientas se instalan dentro del proyecto; los dos pasos de setup no son necesarios para abrir las canciones incluidas si ya estaban instalados.

## Contenedor

```bash
docker build -t piano-trainer:local .
node scripts/container-smoke.mjs piano-trainer:local
```

La comprobación crea solamente contenedores y un volumen de pruebas con nombres únicos. Genera credenciales aleatorias en un archivo temporal privado, las retira al arrancar y no las imprime. Usa audio sintético Do–Re–Mi y un PDF del ejercicio original renderizado por OSMD. Verifica acceso, trabajos reales, cancelación, reinicio, backup/restauración y fallo de Python. Mide CPU y memoria de todo el contenedor con cgroup v2. El informe se guarda en `.local/container-validation/report.json`.

Para utilizar la imagen con datos propios detrás de un proxy HTTPS:

1. Ejecuta `node scripts/create-access-secret.mjs` en una terminal. Introduce una contraseña de al menos 12 caracteres. Guarda los dos valores generados en un archivo privado `.env.production` (ignorado por Git), junto a `PIANO_PUBLIC_ORIGIN=https://tu-dominio`.
2. Crea un volumen local y arranca la imagen:

```bash
docker volume create piano-data
docker run --detach --name piano-trainer --restart unless-stopped \
  --cpus 2 --memory 4g --memory-swap 4g \
  --env-file .env.production --publish 127.0.0.1:10000:10000 \
  --mount type=volume,src=piano-data,dst=/appdata piano-trainer:local
```

El proxy HTTPS debe conservar el Host del dominio configurado. El puerto interno Python no se publica. No uses `PIANO_LOCAL_ONLY=1` en Render o Internet; existe únicamente para la regresión local de producción y exige Host de loopback. La comprobación automatizada utiliza el flujo real de acceso con Host/Origin de prueba, equivalente a la terminación TLS del proveedor; no desactiva la validación TLS de descargas.

## Configuración de Render preparada

`render.yaml` contiene:

| Campo | Valor |
|---|---|
| Servicio / runtime | Web Service / Docker |
| Repositorio / rama | `sebastiannn1110-dotcom/piano-trainer` / `main` |
| Dockerfile / contexto | `./Dockerfile` / `.` |
| Región | Virginia |
| Puerto / salud | `10000` / `/api/health` |
| Instancias | 1, sin autoescalado |
| Disco | 5 GB montado en `/appdata` |
| Despliegue automático | Desactivado: `autoDeployTrigger: off` |
| Cierre | 30 segundos de margen en Render |

Variables privadas obligatorias:

- `PIANO_ACCESS_PASSWORD_HASH`: salida `scrypt:...` del generador; nunca la contraseña en claro.
- `PIANO_SESSION_SECRET`: secreto aleatorio de al menos 32 caracteres. El Blueprint lo genera mediante `generateValue: true`.
- `PIANO_PUBLIC_ORIGIN`: origen HTTPS exacto, sin ruta, del dominio que se usará. Especifica el dominio real asignado por Render al preparar el servicio.

La imagen fija las rutas de Python, motores, datos y temporales. `PORT` y `PIANO_AUDIO_DATA` también aparecen en el Blueprint para hacer explícita la configuración. No hay secretos en argumentos de build, `NEXT_PUBLIC_*` ni archivos públicos. La sesión personal utiliza cookie HttpOnly, Secure, SameSite=Strict y caduca a las 12 horas; los endpoints validan autorización y origen, con límites para operaciones costosas. `/api/health` solo comunica `ok` o `unavailable`, consulta `/ready` por loopback y no inicia inferencias.

El esquema oficial `https://render.com/schema/render.yaml.json` se ha utilizado para validar la estructura. Render CLI no está instalado en este equipo: no se afirma haber ejecutado `render blueprints validate render.yaml`. Si se instala posteriormente, ejecuta ese comando antes de aplicar. La aplicación del Blueprint, contratación y primer despliegue requieren una autorización posterior.

## Recursos y límites

La propuesta inicial es **`2c-4g`: 2 CPU, 4 GB RAM**. La conversión PDF permite un proceso Audiveris con heap máximo 2 GB; puede coexistir con un trabajo ONNX y la web. El contenedor conserva una adquisición y una inferencia simultáneas como máximo, y la API permite una conversión PDF a la vez.

Precios oficiales consultados el **25 de noviembre de 2026**: 2 CPU/4 GB cuestan **85 USD/mes**; el disco cuesta **0,25 USD/GB/mes**. Con 5 GB y workspace Hobby (0 USD de base), la estimación es **86,25 USD/mes**, antes de impuestos y excedentes. La alternativa 1 CPU/2 GB cuesta 25 USD/mes, pero no ofrece margen para el heap PDF y una inferencia simultánea. La opción gratuita no admite este disco. [Precios oficiales](https://render.com/pricing), [planes de cómputo](https://render.com/docs/compute-plans).

Los resultados medidos y el alcance de las muestras se registran en `docs/RENDER-VALIDATION.md`; no representan una garantía para PDFs extensos o mezclas de audio. El límite actual es 100 MB por audio, 10 minutos de fuente y 3 minutos por transcripción; las adquisiciones tienen timeout por etapa y la inferencia 900 segundos. PDF/imágenes: 20 MB, 180 segundos, una conversión a la vez, 512 MB por directorio temporal y al menos 512 MB libres. La guardia de expansión revisa una vez por segundo y termina el proceso si excede el límite. El archivo de audio del servidor rechaza nuevas importaciones al superar 2 GB o quedar menos de 512 MB libres; no elimina grabaciones personales automáticamente.

Los temporales OMR y los logs temporales de subprocesos van a `/tmp/piano-trainer`, separado del disco. Se limpian al terminar, fallar o cancelar; al arrancar solo se eliminan directorios OMR abandonados de esta aplicación. El disco persistente contiene fuentes, fragmentos, resultados, token interno y SQLite. Los despliegues con disco producen una interrupción y no admiten múltiples instancias. [Discos persistentes](https://render.com/docs/disks), [Web Services](https://render.com/docs/web-services), [Docker](https://render.com/docs/docker), [Blueprint](https://render.com/docs/blueprint-spec).

## Copia y restauración del servidor

No copies `jobs.sqlite3` a mano mientras se escribe. El script usa la API de backup de SQLite, `PRAGMA integrity_check`, SHA-256 por archivo y el mismo lock de proceso que el servicio. Rechaza copiar si hay un servidor activo y rechaza restaurar encima de una carpeta existente. Conserva los datos anteriores hasta comprobar la nueva carpeta.

Ejemplo local con el contenedor detenido:

```bash
docker stop --time 25 piano-trainer
docker run --rm --mount type=volume,src=piano-data,dst=/appdata \
  --entrypoint /opt/audio-venv/bin/python piano-trainer:local \
  scripts/production-backup.py backup /appdata/audio /appdata/backup-fecha
docker start piano-trainer
```

Descarga esa carpeta a un almacenamiento privado fuera del servicio; una copia dentro del mismo disco no protege frente a pérdida del disco. En Render, espera a que terminen los trabajos y utiliza Shell/SSH del servicio activo: `python scripts/production-backup.py online-backup /appdata/audio /appdata/backup-fecha`. Este modo toma una copia coherente de SQLite y copia exclusivamente archivos publicados e inmutables (fuentes listas y trabajos completados), comprobando el hash del audio. No incluye cargas todavía en preparación; marca el trabajo pendiente como interrumpido en la copia. Descarga la copia antes de retirarla. Los builds, pre-deploy y one-off jobs de Render **no tienen acceso a este disco**. El procedimiento en Render queda pendiente de probar después del despliegue autorizado. [Transferencia mediante SCP/SFTP](https://render.com/docs/disks#transferring-files).

Para restaurar, con el servicio detenido:

```bash
docker run --rm --mount type=volume,src=piano-data,dst=/appdata \
  --entrypoint /opt/audio-venv/bin/python piano-trainer:local \
  scripts/production-backup.py restore /appdata/backup-fecha /appdata/audio-restaurado
```

Arranca apuntando `PIANO_AUDIO_DATA=/appdata/audio-restaurado`, comprueba fuentes/trabajos y conserva la carpeta previa como recuperación. No uses la restauración de snapshots del disco como sustituto de una copia coherente de SQLite.

## Trasladar la biblioteca del navegador

La biblioteca, favoritos, correcciones, manos, progreso, audios guardados y preferencias se almacenan en IndexedDB del navegador, por origen. No aparecen automáticamente al abrir un dominio nuevo y no se sincronizan entre dispositivos.

1. En el origen local habitual abre **Ajustes** y exporta la copia de la biblioteca.
2. Conserva el archivo en privado. No lo subas a GitHub ni lo añadas a la imagen Docker.
3. En el nuevo dominio, inicia sesión y restaura la copia desde Ajustes.
4. Comprueba una canción importada, el progreso por mano y las preferencias Partitura/Cascada y Do–Re–Mi/C–D–E.

Los archivos de audio guardados en la biblioteca viajan embebidos en la copia. Los trabajos pendientes y fuentes que solo están en el servidor necesitan el backup del servidor descrito arriba; no se inventan referencias a `localhost` para trasladarlos. Conserva el origen local intacto hasta comprobar la restauración. La ficha de Mia & Sebastian’s Theme conserva su estado real; este despliegue no incorpora una partitura comercial.

## Validaciones posteriores al despliegue autorizado

Comprobar permisos del disco con UID 10001, HTTPS y sesión, salud, importación, un trabajo de audio, cancelación, PDF, recuperación y copia/restauración sobre el servicio real. Verificar una fuente YouTube permitida desde Render: restricciones del proveedor por IP o red siguen siendo una posibilidad externa y la prueba local no acredita acceso desde Render. Confirmar Web MIDI en un navegador compatible y probar físicamente el NUX en el equipo del usuario.
