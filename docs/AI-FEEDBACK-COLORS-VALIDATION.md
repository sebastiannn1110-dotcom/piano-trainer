# Feedback a petición y colores por nota · validación

Trabajo del 27 de noviembre de 2026 en `review/practice-100-20261126`, copia activa `/home/sebastian/Escritorio/piano-trainer`, sobre `62a354d8e033bb773d3a0087285b5c0ce5c24138`. No se modificó la copia privada original ni se leyeron sus secretos. Las instrucciones de uso/configuración están en [AI-FEEDBACK.md](AI-FEEDBACK.md) y [NOTE-COLORS.md](NOTE-COLORS.md).

## Estado final

Implementados el historial local, instantáneas inmutables, consulta explícita de OpenAI y paleta opcional compartida. La práctica funciona sin clave y los informes se conservan en la copia compatible de biblioteca. Ninguna prueba de este encargo llamó al proveedor real. No se crearon servicios ni se aplicaron cambios en Render.

La revisión corrigió atribución de eventos anteriores al cambiar de canción, duración pendiente al cerrar un intento, comparaciones entre tolerancias diferentes, advertencias al restaurar informes, errores recibidos con el panel cerrado y asociación visual de ataques rápidos. Las pruebas preservan el evaluador y sus ventanas temporales.

## Arquitectura y datos

El historial observa el controlador compartido y agrega eventos incrementalmente; persiste fuera de la ruta de cada ataque, con debounce de 350 ms. Conserva hasta 100 intentos, 200 eventos de detalle por intento y contadores agregados completos. La selección envía como máximo tres intentos y 48 evidencias por intento; nunca audio ni MusicXML completo. Cada informe conserva su instantánea y revisión, incluso si llega tras cambiar de canción. Los informes y la paleta se incluyen en la copia compatible de biblioteca, sin credenciales.

Espera mide notas, no ritmo ni duración. Ritmo incluye omisiones en su precisión y sólo muestra las medidas reales de su evaluador. La duración sonora MIDI puede incluir sustain: no equivale a liberación física. Las comparaciones requieren pasadas completas con música, versión, mano, entrada, tempo, fragmento y política de tolerancia compatibles. Las copias antiguas sin esa política se pueden consultar, pero no comparar como equivalentes.

La ruta autenticada valida origen, cabecera explícita, esquema, tamaño y tiempo de lectura antes del SDK. Se construye el cliente únicamente al pedir feedback; usa Responses, salida estructurada, `store:false` y cero reintentos automáticos. Los límites y caché del servidor son por proceso y se pierden al reiniciar; no constituyen un presupuesto global de gasto. No hay clave en el cliente ni nuevas bases o servicios.

La paleta añade capas visuales a referencias reales de OSMD y al timeline de las cascadas. Los ataques rápidos usan los IDs existentes del evaluador para conservar su asociación cuando avanzan varios objetivos antes de dibujar un frame. Cambiar paleta o abrir historial no reinicia el controlador, los acordes parciales ni MIDI.

## Comprobación manual pendiente con hardware

Practica Do–Re–Mi sin configurar IA. Pulsa Re cuando se espere Do: la tecla Re puede conservar su relleno verde, pero debe mostrar × y contorno rojo después de soltar. Activa **Colores por nota**, cambia entre partitura y las tres cascadas y comprueba Do–Mi–Sol por partes. Repite con micrófono calibrado; ≈ identifica detección estimada y no un Note Off físico. Gira la pantalla y abre ≡ para revisar los ataques y la pasada.

La primera consulta real queda a tu cargo: añade `OPENAI_API_KEY` en `.env.local` privado de la raíz, reinicia el proceso local, selecciona un intento y pulsa **Pedir feedback IA**. En Render la variable va en Environment del servicio existente. Leer el informe guardado no genera otra petición; **Generar otro feedback** sí es otra acción explícita. No se ha realizado ninguna consulta real en esta implementación ni se ha aplicado un despliegue en Render.


## Registro de comprobaciones finales

| Comprobación | Resultado |
|---|---|
| ESLint global, cero advertencias | Aprobado |
| `npm run typecheck` | Aprobado |
| `npm run test -- --maxWorkers=2` | 83 archivos, **1.017 pruebas aprobadas**; 86,54 s |
| Build de producción aislado, clave explícitamente vacía | Aprobado; endpoint de feedback incluido |
| Salud de esa producción y configuración sin clave | HTTP 200; `configured:false` |
| `npm run test:microphone:engine` | **9/9**, sin micrófono físico |
| `npm run test:audio:service` | **37/37**, fixtures locales |
| Navegador de producción, ejecución amplia | **125/126 aprobados** en 11,1 min. El único fallo midió un frame previo al resize; se corrigió la espera del test conservando el umbral <1 px. La repetición final de feedback y paleta aprobó **18/18** en 50,5 s, incluido ese caso. Son repeticiones de la suite amplia, no dieciocho funciones adicionales. PDF real, cien partituras offline y copia entre dos orígenes aprobados. |
| Contenedor web-only | **13 comprobaciones aprobadas**, 512 MiB y 0,1 CPU, sin swap; pico **106,4 MiB**, arranque 14,12 s. Sin llamada real a OpenAI. |
| Strict Mode final | **23/23** en 3,5 min: feedback, paleta, tres capturas acústicas y ciclo de vida de sesión/reloj/metrónomo. |

Estas cantidades no se suman con ejecuciones focales anteriores. La prueba del profesor utiliza respuestas simuladas; las solicitudes reales al proveedor durante este trabajo son cero. MIDI usa paquetes simulados; la captura acústica automatizada usa muestras públicas/de prueba por el pipeline real de Chromium.


La [medición de la cascada densa](feedback-evidence/production-dense-render-performance.json) de esta ejecución usó 4.096 barras de dominio y 68 visibles, con mediana de dibujo 1,4 ms y percentil 95 de 2,3 ms en Chromium a 1280 × 720. Es una medición local del renderer de regresión con paleta inicialmente desactivada, no una garantía para todo dispositivo. El [informe del contenedor](feedback-evidence/web-free-verification.json) mide el proceso web, supervisor y caché de páginas; el navegador corre fuera del contenedor. No mide una respuesta real del proveedor ni acredita un despliegue en Render.

## Archivos principales

- `src/features/history`: intentos, evidencia, instantáneas y persistencia local.
- `src/features/feedback` y `src/app/api/feedback`: contrato, SDK de servidor, controles de acceso y panel explícito.
- `src/features/note-colors`: resolvedor compartido, preferencias y controles.
- Adaptadores OSMD, teclado y cascadas: capas de identidad, actividad y resultado.
- `score-practice-workspace.tsx` y `learning-storage.ts`: integración y copias compatibles.
- `src/proxy.ts`, `.env.example`, `scripts/load-local-env.mjs`, `scripts/start-web.mjs` y `scripts/web-container-smoke.mjs`: protección temprana del cuerpo, configuración privada y comprobación del perfil ligero.
- Pruebas `feedback`, `history`, `note-colors`, `coach-backup`, E2E y esta documentación.

## Comandos reproducibles

```sh
npm run lint
npm run typecheck
npm run test -- --maxWorkers=2
npm run test:microphone:engine
npm run test:audio:service
npm run build
PIANO_TEST_OMR=1 npm run test:e2e:run -- --workers=1
npm run test:e2e:dev -- e2e-dev/feedback.spec.ts e2e-dev/note-colors.spec.ts e2e-dev/score-dev-lifecycle.spec.ts e2e-dev/live-microphone.spec.ts
docker build -f Dockerfile.web -t piano-trainer:feedback-web-free .
node scripts/web-container-smoke.mjs piano-trainer:feedback-web-free
```

Los scripts E2E requieren 3100/3200 libres y `PIANO_TEST_OMR=1` requiere Audiveris local instalado. En esta sesión se utilizó `PIANO_E2E_DIST_DIR=.next-live-validation` para compilar y servir producción en 3100, conservando inicialmente localhost:3000; las configuraciones temporales de Playwright reutilizaron explícitamente esos servidores sin iniciar duplicados. OpenAI permaneció desactivado mediante `OPENAI_API_KEY=''` en los servidores de prueba. No se ejecutaron builds ni benchmarks durante las pruebas de captura acústica.


## Capturas finales

Capturas del build real de producción. El texto de IA es una respuesta simulada identificada en el panel; los números se calcularon localmente a partir de ataques MIDI simulados.

- [Partitura coloreada, 1366 × 768 claro](note-color-evidence/Partitura-1366-light-0.png).
- [Cascada coloreada, 1280 × 720 oscuro](note-color-evidence/Clásica-1280-dark-0.png).
- [Re incorrecta tras soltar, tema oscuro](note-color-evidence/green-re-error-dark.png).
- [Historial e informe simulado, portátil](feedback-evidence/feedback-summary-1366.png).
- [Panel en móvil girado](feedback-evidence/feedback-390-dark-180.png).

La geometría medida por navegador está en `note-color-evidence/geometry-*.json`: cuatro vistas en cuatro tamaños, a 0° y 180°, sin solapamientos y con desviación barra/tecla menor de un píxel. Se conservan las capturas históricas originales de entregas anteriores; sus versiones regeneradas en esta regresión están respaldadas localmente en `.local/feedback-validation/regression-evidence`, no se presentan como pruebas de la versión antigua.


## Ejecución local y publicación

El build habitual `.next` también se compiló y el supervisor se reinició en **http://localhost:3000**, desde `/home/sebastian/Escritorio/piano-trainer`. Antes de pararlo se comprobó que no había trabajos activos. Después respondió salud 200 y la comparación de IDs/estados confirmó el mismo trabajo completado. El navegador real abrió la primera canción y mostró los dos controles nuevos. No se borró IndexedDB ni se cambió de origen. Los servidores temporales 3100/3200 se cerraron.

Para otro arranque, con 3000 libre: `npm run piano -- --production` después de `npm run build`; para desarrollo, `npm run piano`. La configuración OpenAI del servidor diario continúa sin clave: el entrenamiento y los colores están disponibles. La primera consulta real y el hardware NUX/micrófono/iPad físico quedan para la comprobación del usuario.

La entrega se conserva en la rama `review/practice-100-20261126` del repositorio autorizado. La verificación de publicación identifica el commit final en la entrega; no se mezcló con el historial privado original ni se cambió `main` o Render. Los nuevos commits usan el noreply de la cuenta de GitHub.
