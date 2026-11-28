# Feedback de piano a petición

La práctica y el historial se calculan localmente. OpenAI sólo se consulta al pulsar **Pedir feedback IA**, después del aviso «Se enviará un resumen de este intento a OpenAI. Puede consumir saldo de API». Leer un feedback guardado no crea otra consulta. **Generar otro feedback** y reintentar un error requieren otro clic; no hay llamadas al terminar una lección, cambiar vista, activar colores, girar, conectar MIDI/micrófono ni abrir el historial.

## Configuración privada

No hace falta clave para compilar, iniciar, consultar salud, practicar o usar colores. Sin ella se muestra **IA sin configurar**. Nunca pegues la clave en un chat, archivo público o variable `NEXT_PUBLIC_*`.

En la copia local, abre o crea **`.env.local` en la raíz del proyecto** desde tu editor; conserva las variables que ya tenga. Añade `OPENAI_API_KEY` con tu clave privada. Es un archivo excluido de Git y Docker; limita sus permisos a tu usuario, por ejemplo `chmod 600 .env.local`. No copies `.env.example` entero sobre un archivo existente ni copies aquí los secretos de acceso de Render. El modelo puede omitirse: el valor predeterminado es `gpt-6-luna`.

`npm run dev` / `npm run piano` cargan el entorno de desarrollo de Next. El lanzador local `npm run start` / `npm run piano -- --production` carga el entorno de producción desde la raíz antes de iniciar el standalone. La precedencia de Next es: variables ya heredadas del proceso, `.env.production.local` o `.env.development.local`, `.env.local`, `.env.production` o `.env.development`, `.env`. Por eso una variable heredada puede prevalecer sobre la edición de `.env.local`. Reinicia el proceso después de cambiarla; no se necesita poner la clave durante el build. Arrancar directamente `node .next/standalone/server.js` no equivale al lanzador del proyecto: hereda el entorno y usa su propio directorio.

En el **servicio existente de Render**, abre **Environment** y añade `OPENAI_API_KEY` como valor privado. Puedes añadir `OPENAI_FEEDBACK_MODEL` si deseas uno de los modelos permitidos. No copies secretos a `render.yaml`, no los uses como argumentos de build y no añadas discos o servicios. Esta función usa el servidor Next del perfil gratuito `Dockerfile.web` / `PIANO_SERVER_PROFILE=web-only`; Python y OMR no participan. La API de OpenAI puede consumir saldo aunque el alojamiento sea gratuito. No se ha aplicado un despliegue ni contratado recursos en este encargo.

## Modelo, SDK y límites

Se fijó el SDK oficial **`openai@6.49.0`**, compatible con el Node 20 local y Node 22 de la imagen. La rama actual del SDK 7 exige Node 22; no se cambió el requisito local del proyecto para esta integración. La [biblioteca oficial](https://github.com/openai/openai-node) documenta reintentos predeterminados: aquí se fija **`maxRetries: 0`** tanto al construir el cliente como al invocar Responses.

La [ficha oficial de GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) consultada el 27 de noviembre de 2026 confirma Responses API, salida estructurada y `reasoning.effort: none`. Su precio estándar publicado es **USD 0,10 por millón de tokens de entrada y USD 0,50 por millón de salida**; revisa [precios vigentes](https://developers.openai.com/api/docs/pricing) antes de usarlo. Es un coste por tokens, no una tarifa fija por intento ni una garantía de precisión pedagógica. No se realizó una consulta real para elegirlo. `OPENAI_FEEDBACK_MODEL` se decide en el servidor y admite `gpt-6-luna` y `gpt-6.1-terra`; el navegador no puede elegir un modelo o una URL. No se admite GPT-6.2 Sol en esta configuración: su ficha rechaza `reasoning: none`; no se fuerza un parámetro incompatible ni se cambia a un modelo más caro automáticamente.

| Variable opcional | Predeterminado | Intervalo permitido |
|---|---:|---:|
| `OPENAI_FEEDBACK_MAX_INPUT_BYTES` | 65.536 bytes | 4.096–131.072 |
| `OPENAI_FEEDBACK_MAX_OUTPUT_TOKENS` | 1.800 | 400–3.000 |
| `OPENAI_FEEDBACK_TIMEOUT_MS` | 30.000 ms | 1.000–45.000 |
| `OPENAI_FEEDBACK_PER_MINUTE` | 4 | 1–10 |
| `OPENAI_FEEDBACK_PER_HOUR` | 20 | 1–60 |
| `OPENAI_FEEDBACK_CONCURRENCY` | 1 | 1–2 |

Los valores fuera de esos intervalos usan el predeterminado. Un nombre de modelo no permitido desactiva la configuración del feedback. La lectura del cuerpo tiene además un límite de cinco segundos. Se admiten hasta tres intentos y hasta 48 evidencias resumidas por intento; nunca toda la biblioteca ni el detalle completo de eventos.

La caché y los límites del servidor están en memoria del proceso, con hasta cien solicitudes/resultados durante una hora. Se reinician al reiniciar Render y no equivalen a un presupuesto global persistente de gasto. La caché del navegador permite volver a leer respuestas guardadas. Una petición se identifica por `requestId`; otro contenido con el mismo identificador se rechaza. Las solicitudes concurrentes de la misma instantánea/configuración comparten un trabajo; las repeticiones exitosas lo reutilizan, salvo regeneración manual explícita. El fingerprint de servidor usa SHA-256 de contenido canónico, modelo, límite de salida y versión de instrucciones. Se excluyen del hash los identificadores/horas de creación de la instantánea que no cambian sus datos musicales.

Cancelar la espera o cerrar el panel no garantiza que OpenAI no haya procesado o facturado la petición. No se reintenta automáticamente tras timeout, cuota, autenticación, rechazo o respuesta inválida. En un reinicio del servidor se pierde la caché temporal; conserva el feedback local que ya recibiste.

## Datos y validez del informe

La petición envía sólo el resumen seleccionado: identidad y revisión del intento, canción/versiones, mano, modo, fuente, tempo configurado, pausas, métricas locales y referencias de evidencia. No envía audio, vídeo, grabaciones, MusicXML completo, el resto de la biblioteca ni la clave en el cuerpo. La clave se usa sólo en el servidor. Los títulos importados se colocan como datos JSON, nunca como instrucciones.

Se usa Responses API con salida JSON estructurada, `store:false`, sin herramientas, sin conversación previa y con URL oficial fija. [Las salidas estructuradas](https://developers.openai.com/api/docs/guides/structured-outputs) restringen la forma, pero no garantizan conclusiones musicales correctas. La aplicación valida IDs, capacidades, comparabilidad y referencias de fragmentos; no permite que el texto del modelo aporte porcentajes ni cifras de ejecución. Las estadísticas, notas con octava y compases visibles se toman de los datos locales. El número de minutos del ejercicio es una sugerencia acotada, no una medición. No se renderiza HTML ni se ejecutan enlaces o acciones del modelo.

Las observaciones requieren evidencias reales. Una comparación necesita intentos con la misma versión de partitura, mano, modo, fuente, tempo y fragmento. Se distinguen observaciones de sugerencias; las fortalezas apuntan a eventos completados. Las propuestas de fragmento usan únicamente IDs de evidencia con compás y necesitan pulsación posterior del usuario. Un resultado tardío sigue asociado a la instantánea original y no modifica la práctica actual.

En Espera no hay puntuación de ritmo ni de duración física. En Ritmo, la precisión local incluye omisiones en el denominador; `keyDuration` describe la duración **sonora MIDI efectiva**, incluido sustain, y no permite atribuir liberaciones físicas de teclas ni uso correcto del pedal. El micrófono es experimental: una omisión puede ser del detector. Las limitaciones pertinentes se agregan determinísticamente aunque el modelo no las incluya. Las comparaciones requieren pasadas completas y la misma política versionada de evaluación, incluida la tolerancia de Ritmo; los registros anteriores sin esa política siguen consultables, pero no se comparan automáticamente. La validación no demuestra por sí sola que toda frase de una respuesta real sea pedagógicamente correcta; la primera consulta real requiere revisión del usuario.

`store:false` evita el almacenamiento de la respuesta como estado de aplicación solicitado; **no garantiza retención cero en todos los sistemas del proveedor**. Consulta los [controles de datos oficiales](https://developers.openai.com/api/docs/guides/your-data) para registros de abuso, caché y opciones de cuenta. No se habilitó telemetría de interpretación en el proyecto.

## Seguridad y pruebas sin consumo

`GET /api/feedback` comprueba acceso y devuelve únicamente disponibilidad/modelo/límites; no construye el cliente OpenAI. `POST` exige la sesión personal existente, mismo origen, cabecera `X-Piano-Feedback: 1`, JSON limitado y esquema válido. Se rechazan campos adicionales, datos insuficientes y resultados pendientes antes de procesar. No se acepta una clave, modelo o URL en el cuerpo. El SDK se importa y construye sólo dentro de la acción autenticada. Los logs del SDK están desactivados y los errores públicos nunca reproducen mensajes del proveedor o claves.

```sh
npx vitest run src/features/feedback src/app/api/feedback --maxWorkers=1
```

Estas pruebas utilizan datos musicales sintéticos, una clave ficticia y `fetch` sustituido por respuestas controladas; ejercitan el SDK oficial sin tráfico real. Cubren respuestas válidas, datos/evidencias inventados, clave ausente, errores de autenticación y cuota, rechazo, respuesta incompleta, deduplicación, límites y timeout. Las pruebas de interfaz verifican por separado que sólo el botón genera la petición y que leer resultados guardados no la repite.

**Pendiente explícito:** después de configurar tu clave, pulsa tú el botón en un intento sencillo y revisa la calidad del feedback real. No se afirma que OpenAI haya analizado una interpretación durante la implementación.
