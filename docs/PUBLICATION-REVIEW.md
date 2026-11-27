# Revisión de publicación

Fecha de la auditoría inicial: **26 de noviembre de 2026, 20:48, America/Bogota** (27 de noviembre, 01:48 UTC). Cierre de publicación: **26 de noviembre de 2026, America/Bogota**.

**La ampliación está publicada y verificada en GitHub; no está desplegada en Render.** La rama [review/practice-100-20261126](https://github.com/sebastiannn1110-dotcom/piano-trainer/tree/review/practice-100-20261126) contiene la versión validada. El envío real terminó correctamente y `git ls-remote --heads origin` confirmó el commit `1bc1b4f1e75c7d6f71e1054413ed0a0755adec9f`. `main` permanece en la base anterior, sin modificaciones.

## Identidad e historial de la auditoría inicial

Repositorio autorizado: [sebastiannn1110-dotcom/piano-trainer](https://github.com/sebastiannn1110-dotcom/piano-trainer).

Rama local y remota: `review/practice-100-20261126`.

| Referencia | SHA completo |
|---|---|
| Base publicada y `main` remoto observado | `035c2f9664446d3194f92e188a934e25e8f80379` |
| Ampliación del recorrido y vistas | `77b447a551405a251215243667db6727914fa705` |
| Corrección del cursor tras reconstruir el SVG; HEAD revisado | `a501ced1cd57bfe01f8a9406cc8d27035a4a1e63` |

Se verificó la cadena de padres: base → ampliación → corrección. No se reescribió el historial. Los dos commits nuevos usan identidades de autor y committer de GitHub noreply; sus mensajes no contienen correos personales ni firmas de credenciales. No contienen firmas Git que deban retirarse o reemplazarse. La configuración local de futuros commits también usa noreply y `origin` apunta al repositorio autorizado.

`git ls-remote --heads --tags origin`, ejecutado durante la auditoría inicial anterior al envío, devolvió exclusivamente `refs/heads/main` en la base indicada. No devolvió etiquetas ni la rama de revisión. Este resultado es una lectura real del remoto; no es un dry-run de publicación.

## Contenido comprobado en la auditoría inicial

Se inspeccionaron **629 archivos rastreados vigentes**, antes de añadir este informe, y los **354 blobs** presentes en el intervalo de los dos commits nuevos respecto a la base. No había archivos nuevos sin rastrear en ese instante. Había 91 cambios pendientes, todos dentro de `docs/`, correspondientes a documentación y evidencia de las comprobaciones finales; también se examinó su contenido actual. Este informe añade otro documento a ese cierre pendiente.

La revisión buscó archivos y rutas de datos privados, credenciales y claves, firmas habituales de tokens, URLs firmadas, correos personales y rutas personales absolutas. No se encontraron coincidencias que requieran retirar contenido de esta versión. Las identidades de ejemplo de los tests y las direcciones noreply no se trataron como secretos. Las URLs sintéticas con credenciales usadas para probar su rechazo permanecen como fixtures, sin credenciales de servicio reales.

No se encontraron audios, vídeos, grabaciones personales, bases de datos, entornos virtuales, descargas, modelos instalados ni archivos `.env` reales entre los candidatos a publicación. Ningún archivo candidato supera 5 MiB. Los **160 archivos binarios son capturas PNG**; no contienen chunks de texto o EXIF. Las evidencias nuevas corresponden a canciones incluidas o muestras sintéticas del proyecto. Esta inspección no sustituye la validación musical ni afirma una revisión humana al oído de todo el repertorio.

Las rutas personales antes detectadas en `AUDIT.md` y `docs/cascade-variants-progress.md` se sustituyeron por referencias relativas sin modificar los resultados descritos.

## Exclusiones de Git y Docker

Se revisaron `.gitignore`, `.dockerignore` y las instrucciones `COPY` del Dockerfile. Se comprobó con Git que quedan excluidos los datos de `.local/`, las herramientas de `.tools/`, `.env.local`, las dependencias de `node_modules/`, el build de `.next/` y las capturas privadas de `docs/audio-evidence/`. Los patrones existentes cubren la base SQLite utilizada y sus archivos WAL/SHM.

El contexto Docker excluye además `.git`, los documentos y capturas de `docs/`, cachés, pruebas generadas, logs, bases de datos, entornos virtuales y directorios locales de credenciales. La imagen conserva los recursos públicos y las partituras incluidas mediante las copias previstas en el Dockerfile. No se añadieron excepciones para introducir secretos o herramientas instaladas manualmente en el contexto.

Los MusicXML de repertorio y fixtures legítimos permanecen en Git. No se aplicó una exclusión indiscriminada a las partituras para ocultar datos personales. Las muestras de audio de las pruebas se generan localmente mediante scripts y no se publican como grabaciones personales.

## Procedencia y licencias del repertorio

Se contrastó el manifiesto con los **100 archivos MusicXML**: títulos y licencias coinciden, todas las partituras tienen declaración de derechos y los **23 derivados CC BY-SA** tienen atribución y procedencia en el manifiesto. `public/scores/learning/LICENSE.txt` ya distingue CC0 de CC BY-SA 2.5, 3.0 y 4.0; no declara toda la carpeta como CC0.

La información individual y el alcance de la revisión están en [catalog100-repertoire.md](catalog100-repertoire.md), [catalog100-sources.json](catalog100-sources.json) y [catalog100-validation.md](catalog100-validation.md). Las diez partituras previas mantienen su licencia; las composiciones originales nuevas se identifican como tales. No se publican facsímiles editoriales, letras ni grabaciones de terceros como parte del repertorio.

## Automatización y publicación externa

No hay workflows o acciones de GitHub, hooks versionados, submódulos ni configuración de Husky/lefthook/pre-commit en el contenido revisado. No existe un `core.hooksPath` configurado ni hooks locales ejecutables distintos de las muestras de Git. `package.json` mantiene `private: true` y no define scripts de ciclo de instalación o publicación que publiquen el paquete.

`render.yaml` apunta a la rama de revisión y mantiene `autoDeployTrigger: 'off'`. Los secretos se solicitan mediante el entorno o se generan al aplicar el Blueprint; no se incluyen valores secretos en el archivo. No se ejecutó una aplicación del Blueprint, ni se crearon servicios, discos o recursos facturables. La existencia de esos archivos no se presenta como un despliegue realizado.

## Estado y siguiente acción

La autenticación de GitHub CLI se completó con la cuenta propietaria del repositorio. Se configuró el acceso de Git únicamente para este checkout; las credenciales permanecen fuera del proyecto y no se incorporaron al historial. El envío real de la rama de revisión fue aceptado por GitHub.

El siguiente paso de alojamiento consiste en revisar y aplicar el Blueprint documentado en [RENDER.md](RENDER.md), únicamente después de la autorización independiente para crear recursos y desplegar. Publicar esta rama no ha modificado `main` ni aplicado el Blueprint.

La auditoría inicial sólo leyó Git, archivos y referencias remotas y añadió este documento. El cierre posterior completó la autenticación, el envío y la verificación del remoto. No repitió builds ni pruebas de navegador, ni ejecutó operaciones de Render. Las pruebas funcionales y de producción se registran por separado en [EXPANSION-100-VALIDATION.md](EXPANSION-100-VALIDATION.md).

## Cierre documental

Después de esta revisión se incorporó la prueba de sincronización del frame del teclado (`cc633e189bb51c12fdd83adbb79cf323ee2621d8`), se corrigió el generador del PDF de prueba y se añadieron resultados/capturas finales. El código de la aplicación no cambió después de `a501ced1cd57bfe01f8a9406cc8d27035a4a1e63`. La copia limpia usada para Docker corresponde a `cc633e189bb51c12fdd83adbb79cf323ee2621d8`; sus datos de imagen y pruebas están en `docs/render-evidence/expansion100-build.json`.

## Intento anterior sin autenticación

Se intentó enviar exclusivamente `HEAD:refs/heads/review/practice-100-20261126`, sin force ni etiquetas, desde el commit `f100d544d23751372525c7c25f8395897d3bcdff`. Git devolvió código128 por falta de autenticación HTTPS (`could not read Username`). La consulta posterior del remoto confirmó únicamente `main` en `035c2f9664446d3194f92e188a934e25e8f80379`: en ese intento no se publicó un SHA nuevo. Este registro histórico no modifica la aplicación.

## Publicación completada y verificada

El envío posterior de `HEAD:refs/heads/review/practice-100-20261126` terminó con código 0. Se envió exclusivamente esa rama, sin force push, mirror ni etiquetas. La consulta posterior confirmó:

| Referencia remota | SHA comprobado |
|---|---|
| `review/practice-100-20261126` | `1bc1b4f1e75c7d6f71e1054413ed0a0755adec9f` |
| `main` | `035c2f9664446d3194f92e188a934e25e8f80379` |

La revisión final de los cinco commits nuevos confirmó identidades noreply y ausencia de nuevos bloqueos de contenido en 401 archivos modificados y 450 blobs históricos. La base permanece como ancestro; no se reescribió la historia. Este cierre documental se añade después del commit de contenido verificado y no anticipa el SHA del commit que lo contendrá.

[Ver la rama publicada](https://github.com/sebastiannn1110-dotcom/piano-trainer/tree/review/practice-100-20261126). Render permanece preparado, **sin recursos creados ni despliegue realizado**.
