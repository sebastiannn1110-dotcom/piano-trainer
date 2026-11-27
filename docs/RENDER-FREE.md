# Render Free: entrenamiento web con acceso privado

## Micrófono y giro: verificación posterior

La ampliación del 27 de noviembre mantiene este perfil sin motores pesados. Su imagen y sus 11 comprobaciones locales, incluido AudioWorklet/Worker con sesión, están en [LIVE-INPUT-VALIDATION.md](LIVE-INPUT-VALIDATION.md). Las mediciones históricas de esta guía corresponden a la revisión anterior. No se ha aplicado un despliegue ni modificado el servicio para esta ampliación.

## Diagnóstico del arranque

El despliegue comunicado utilizó `main`, que conserva la versión anterior y el contenedor completo. Añadir variables resuelve la condición de acceso cuando son correctas, pero **no convierte el conjunto Python/ONNX/FFmpeg/Audiveris en un servicio validado para 512 MB**. Para esta configuración gratuita hace falta el código publicado en `review/practice-100-20261126` y seleccionar `Dockerfile.web`.

`scripts/production-start.mjs` y `src/core/security/personal-access.ts` exigen:

- `PIANO_ACCESS_PASSWORD_HASH`: `scrypt:` + sal hexadecimal de 32 caracteres + `:` + resultado hexadecimal de 128 caracteres. El generador usa 16 bytes aleatorios de sal y `scrypt(password, salt, 64)` con las mismas opciones que el verificador. No se admite la contraseña en claro ni un hash de otro formato.
- `PIANO_SESSION_SECRET`: al menos 32 caracteres; el generador crea 48 bytes aleatorios codificados en base64url.
- `PIANO_PUBLIC_ORIGIN`: origen HTTPS real, sin usuario/contraseña, ruta distinta de `/`, parámetros ni fragmento. La cookie y la validación de origen/Host dependen de esta dirección.

La versión anterior mostraba un único error para las tres condiciones; ese mensaje por sí solo no permite afirmar cuál falta en Render. El arranque actualizado enumera únicamente los nombres ausentes o inválidos, sin sus valores. `PIANO_LOCAL_ONLY=1` está prohibido en Render y no es una solución.

## Preparar las tres variables sin mostrarlas

Desde el checkout actual, sustituyendo la URL por la del servicio existente:

```bash
node scripts/create-access-secret.mjs --origin https://TU-SERVICIO.onrender.com
```

El comando pide y confirma la contraseña con entrada oculta. No la acepta como argumento ni la guarda. No imprime hashes ni secretos. Escribe `.local/render/access.env` con permisos `0600` en una carpeta privada; Git y Docker excluyen `.local`. El archivo no es un `.env` de raíz y no modifica accidentalmente el acceso de localhost. Si ya existe, se conserva intacto; usa `--output .local/render/access-nuevo.env` sólo si deseas generar otra configuración conscientemente.

Abre el archivo **en tu editor local**, por ejemplo:

```bash
code .local/render/access.env
```

Si no usas ese editor, ábrelo desde tu gestor de archivos. Copia cada valor únicamente al campo privado correspondiente de Render. También puedes usar **Environment → Add variable → Import from .env**. No uses `cat`, no pegues su contenido en un chat y no lo subas al repositorio. Cambiar el secreto de sesión invalida las sesiones anteriores.

## Ajustar exclusivamente el servicio existente

No crees otro servicio, Blueprint, disco, base de datos ni grupo de entorno. `render-free.yaml` es una referencia de configuración; **no hace falta aplicarlo ni crear un Blueprint** para corregir este Web Service Docker existente. La configuración del Dashboard es la fuente de verdad para este cambio manual.

En **Settings** del servicio Piano Trainer:

| Opción | Valor |
|---|---|
| Repositorio | `https://github.com/sebastiannn1110-dotcom/piano-trainer` |
| Branch | `review/practice-100-20261126` |
| Runtime existente | Docker |
| Root Directory | raíz del repositorio (vacío) |
| Dockerfile Path | `./Dockerfile.web` |
| Docker Build Context | `.` |
| Docker Command | vacío; usar el CMD de la imagen |
| Health Check Path | `/api/health` |
| Instance Type | **Free** (0,1 CPU / 512 MB) |
| Auto-Deploy | **Off**, para aplicar esta corrección de forma controlada |
| Discos, bases de datos, workers | ninguno |

Conserva el resto de ajustes y las otras aplicaciones. Si el servicio tiene un disco o no es Docker, no lo borres ni lo sustituyas automáticamente: esa situación necesita una revisión específica. No uses `render.yaml` del perfil completo, que contiene recursos de pago.

En **Environment**, añade las tres variables del archivo privado y `PIANO_SERVER_PROFILE=web-only`. No cambies variables ajenas a esta configuración. Comprueba que no exista `PIANO_LOCAL_ONLY=1`. La imagen ya configura `NODE_ENV=production` y un límite de heap de 256 MiB; no añadas flags que desactiven las verificaciones. `PORT` utiliza el puerto proporcionado por Render y Next escucha en `0.0.0.0`.

Guarda las variables con **Save only** mientras terminas de revisar los ajustes. Después usa **Manual Deploy → Deploy latest commit** para construir la rama con `Dockerfile.web`. Hace falta un **nuevo build**: “Save and deploy” sólo reutiliza el build anterior, que contiene Python y OMR. La disponibilidad de estas opciones está documentada en [variables de Render](https://render.com/docs/configure-environment-variables) y [despliegues](https://render.com/docs/deploys).

## Funciones y datos

La imagen web contiene exclusivamente Next/Node y los recursos de práctica. El entrenamiento, OSMD, cascadas, MIDI y evaluación ocurren en tu navegador. Las 100 canciones incluidas y la importación MusicXML/MXL siguen disponibles. Crear explica que audio, enlaces multimedia y PDF/imágenes se procesan en la aplicación local; sus endpoints remotos requieren autenticación y responden 503 antes de leer cargas o ejecutar motores.

La biblioteca, favoritos, correcciones y progreso permanecen en IndexedDB del navegador. El dominio Render tiene un origen diferente de localhost: exporta tu biblioteca/progreso en local e importa esa copia en Render. No se promete sincronización entre dispositivos. No subas bases, audios ni copias personales a GitHub. El perfil completo y sus herramientas locales permanecen disponibles con `npm run piano`; no dependen del servicio gratuito.

La sesión mantiene cookies HttpOnly/Secure/SameSite, validación de origen y límites de intentos. El health check es mínimo y no revela configuración ni necesita ejecutar Python.

## Límites gratuitos y comprobación

El plan Free proporciona 0,1 CPU y 512 MB, se suspende tras 15 minutos sin tráfico y no permite disco persistente. Los archivos del servidor son efímeros; este perfil no los usa para guardar tu biblioteca. Hay 750 horas gratuitas compartidas por workspace y límites de transferencia/minutos de build. El servicio puede suspenderse al agotarlos. No se ha modificado facturación ni contratado nada. Si ya hay un método de pago, Render puede cobrar excesos de transferencia o build según los límites de esa cuenta; esta configuración no cambia esos límites. [Planes](https://render.com/docs/compute-plans), [condiciones Free](https://render.com/docs/free).

Comandos de comprobación local:

```bash
node --test scripts/create-access-secret.test.mjs
npm run typecheck
npm run lint
npm test
docker build -f Dockerfile.web -t piano-trainer:web-free .
node scripts/web-container-smoke.mjs piano-trainer:web-free
```

La prueba Docker utiliza credenciales sintéticas, HTTPS local, 512 MiB de memoria sin swap, 0,1 CPU y ningún volumen. El informe privado se guarda en `.local/web-free-validation/report.json`. Los resultados medidos se documentan en el cierre de esta tarea; un build o un esquema válido no equivalen a despliegue remoto exitoso.

Después del despliegue, comprueba **Live**, `https://TU-SERVICIO.onrender.com/api/health` con estado `ok`, formulario de acceso, entrada con tu contraseña, primera canción, partitura/cascada y aviso local de audio/PDF. Si falta alguna variable, el nuevo log indicará su nombre. No compartas valores privados al informar del error.


## Cierre de validación local · 26 de noviembre de 2026

- `npm run typecheck`, `npm run lint`, `git diff --check` y build Docker aprobados.
- Regresión completa: 837/837 pruebas en 65 archivos con un trabajador. La primera ejecución concurrente con el build agotó el tiempo de dos pruebas; se mantuvieron sus límites de 5 segundos y todas las aserciones. La repetición controlada pasó completa.
- Matcher definitivo: 19 pruebas adicionales, más las de los dos handlers (38/38 en la ejecución focal). Se preservan autenticación, origen y límites del perfil completo.
- Generador: 6/6 pruebas, incluida terminal real simulada con pegado rápido, entrada sin eco, ausencia de valores sensibles en salida, permisos 0600 y prohibición de sobrescritura.
- Contenedor real: **10/10 comprobaciones con 0,1 CPU, 512 MiB y sin swap**. Arranque 17,44 s; pico de memoria de todo el contenedor 97,5 MiB. Diez health checks y dos logins simultáneos: 4,8 s totales, máximo de respuesta de salud 1.086,5 ms. Chromium se ejecuta fuera del contenedor, como el navegador del usuario.
- Navegador real: 100 archivos disponibles, catálogo paginado, primera pieza con OSMD/cascada, 88 teclas, importación MusicXML/MXL y revisión; PDF rechazado antes de subirlo; cero errores JavaScript. MIDI físico no se validó en esta tarea.
- Reinicio, ausencia de motores y usuario no privilegiado comprobados. Solicitudes con cuerpo sin enviar reciben 401 sin sesión, 403 con origen inválido y 503 con sesión válida en ambos endpoints pesados.

La prueba detectó que Next 16 espera el cuerpo clonado al terminar Proxy, incluso si el filtro devuelve un error. Se excluyeron únicamente las rutas de audio y OMR de ese matcher; sus handlers ya verifican sesión y origen antes de leer cualquier cuerpo. El caso real quedó aprobado. También se corrigieron dos suposiciones erróneas del nuevo fixture de navegador: conservar la vista elegida e incluir el paso obligatorio de guardar/revisar una importación. No se redujeron las aserciones.

[Informe medido de la imagen final](render-evidence/web-free-512mb.json). La imagen es `sha256:74c60c9b5b89cf982d73a0475efbdb874c3e254cb29194cd7935eaaa84590be2`. Son mediciones locales representativas, no una garantía para cualquier carga ni un despliegue remoto exitoso. El YAML también pasó el esquema oficial; Render CLI no se ejecutó. No se crearon recursos ni se modificó facturación. La consulta pública de salud del servicio indicado agotó el tiempo de espera antes de aplicar esta configuración; **el arranque en Render queda pendiente**.
