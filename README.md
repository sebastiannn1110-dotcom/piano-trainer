# Piano Trainer

Aplicación personal para practicar piano con Web MIDI, partitura interactiva y tres vistas de notas en cascada. Incluye **100 piezas progresivas**, biblioteca local, revisión de manos y creación de borradores musicales desde audio/vídeo o PDF.

## Arrancar la aplicación completa

Desde la carpeta del proyecto, con Node 20.9 o superior y Python 3.12 con `venv` para el servicio de audio:

```bash
npm ci
npm run setup:audio
npm run setup:omr
npm run piano
```

Abre **http://127.0.0.1:3000**. `piano` inicia la web y el servicio Python local; no abras otro servidor en el mismo puerto. Los instaladores de audio/OMR sólo hacen falta la primera vez o cuando se actualizan sus dependencias. Las canciones incluidas no necesitan descargas durante la práctica.

## Practicar

- **Aprender:** 100 piezas en diez bloques, búsqueda por título/técnica, filtros de nivel/mano/progreso/favoritas, pasos por fragmentos y una rutina ajustable. 20 tarjetas por página; todos los títulos están disponibles sin puntuaciones obligatorias.
- **Biblioteca:** repertorio incluido, importaciones, favoritas, progreso y objetivos personales. Los ejercicios técnicos antiguos se mantienen aparte.
- **Crear partitura:** importación musical, audio/vídeo/enlaces y OMR de PDF/imágenes con revisión.
- **Ajustes:** conexión MIDI, preferencias y diagnóstico.

En práctica, **Partitura/Cascada** cambia la representación de la misma sesión. El teclado permanece debajo. **Mostrar ajustes** abre un panel con Práctica, Vista, Teclado y Avanzado; **Ocultar ajustes** recupera su espacio. **Concentración** funciona también sin pantalla completa.

En **Vista** elige **Clásica**, **Perspectiva** o **Manos separadas**, nombres **Do–Re–Mi/C–D–E**, octava, anticipación y tamaño de partitura. **Teclado** ofrece registro automático/88 teclas, tamaño, presets y reparto de altura; el separador también admite teclado. **Restablecer vista** afecta sólo a presentación.

Los cambios de vista conservan posición, acordes parciales, manos, pausa y resultados. Si un panel cubre la música, la práctica se pausa; al cerrarlo debes continuar explícitamente. Cambiar sólo la presentación en escritorio no reinicia ni pausa. Ocultar la pestaña pausa la práctica y no reanuda automáticamente.

La partitura permite explorar con arrastre o scroll y recuperar el seguimiento con **Seguir práctica**. Explorar no cambia el evento musical. En **Práctica** están velocidad, ejemplo sonoro, fragmento y repetición. Espera evalúa ataques y espera el acorde completo; Ritmo sigue su reloj y diferencia altura, momento y duración. La repetición de fragmentos corresponde a Espera; Ritmo evalúa la pieza completa.

El teclado recibe las 88 teclas aunque su registro visible sea menor. Es una guía visual del piano físico, no un teclado táctil que simule una conexión USB. MIDI y evaluación se ejecutan en el navegador; no se envía una petición al servidor por nota. El permiso se solicita explícitamente, sin SysEx. La compatibilidad de MIDI y pantalla completa depende del navegador y dispositivo; cambiar de navegador en iPad no garantiza conexión al NUX.

## Las 100 piezas

[Lista completa, objetivos, niveles y fuentes](docs/catalog100-repertoire.md) · [Validación musical y límites de la revisión](docs/catalog100-validation.md).

El manifiesto está en `src/features/learning/domain/learning-catalog.json`; los MusicXML en `public/scores/learning/`. Se conservaron los IDs y archivos de las diez piezas anteriores. Orden del recorrido, composición y versión del arreglo son datos separados. Los niveles pertenecen a esta aplicación, no son grados editoriales oficiales.

Cada pieza indica su composición, adaptación, procedencia y licencia. Las obligaciones CC BY-SA se conservan donde corresponde; no se atribuye CC0 a todo el repertorio. Las composiciones propias se identifican como tales. La validación automática no sustituye una revisión experta ni una escucha humana.

**Mia & Sebastian’s Theme** conserva su ficha personal. Sin una partitura aportada y revisada, muestra «Pendiente de importar tu partitura» y no cuenta entre las 100 piezas.

## Crear y revisar partituras

Sube audio/vídeo, pega una URL directa pública o un enlace de plataforma admitida. FFprobe inspecciona el contenido real, no sólo la extensión. Puedes elegir pista y fragmento antes de transcribir en CPU. La aplicación distingue metadatos obtenidos, audio preparado, transcripción y revisión.

Límites: 100 MB por fuente, hasta 2 horas de duración inspeccionada y 3 minutos por transcripción. Fuentes largas o con varias pistas requieren selección explícita; no se decodifica silenciosamente toda la obra. Una plataforma puede pedir autenticación o rechazar la descarga. Los manifiestos remotos no admitidos se rechazan conservando las protecciones de red.

[Formatos comprobados, proveedores y pruebas multimedia](docs/media-expansion-validation.md). YouTube/Vimeo/SoundCloud dependen del acceso permitido por cada fuente; no se usan cookies privadas ni se eluden restricciones. La revisión de alturas, cuantización, tempo y manos sigue siendo necesaria, especialmente en mezclas de varios instrumentos.

En una partitura MusicXML personal, **Avanzado → Corregir asignación de manos** permite reasignar un pentagrama o notas individuales sin cambiar sus alturas. Guarda la versión anterior y separa sus resultados de los de la corrección. PDF e imágenes usan el flujo OMR independiente y conservan revisión pendiente.

## Datos y privacidad

Biblioteca, favoritos, ajustes y progreso se guardan en IndexedDB del navegador. El servicio Python conserva fuentes y trabajos en `.local/audio`. Ninguno de esos datos se publica en Git. No existe sincronización automática entre dispositivos.

Antes de cambiar de origen o de navegador, exporta desde Biblioteca **Mis partituras y progreso** y **Copia de transcripciones**. Restáuralas en el destino y revisa los avisos de audio. Las copias incluyen las nuevas preferencias y audio embebido cuando está disponible; no dependen de referencias a localhost. [Traslado y nomenclatura](docs/notation-and-transfer.md).

La versión de producción exige acceso personal del servidor, cookie protegida y validación de origen para las operaciones privadas. No pongas contraseñas ni tokens en el código. La transcripción es local al servicio configurado y no usa APIs de pago.

## Docker y preparación de Render

```bash
docker build -t piano-trainer:local .
node scripts/container-smoke.mjs piano-trainer:local --cpus=1 --memory-gib=2
```

Web Service Docker con Next.js público, Python interno por loopback, procesos supervisados y disco persistente; no es un Static Site. [Guía, variables, copias y costes](docs/RENDER.md). La configuración no crea recursos por sí sola: **Render sigue sin desplegar** en este encargo.

## Verificación

Para las pruebas de navegador, instala primero Chromium de Playwright con `npx playwright install chromium`.

```bash
npm run lint
npm run typecheck
npm test -- --maxWorkers=1
npm run build
npm run test:e2e:run -- --workers=1
npm run test:e2e:dev
npm run test:audio:service
npm run test:e2e:audio
```

[Resultados de esta ampliación y capturas reales](docs/EXPANSION-100-VALIDATION.md). Las pruebas MIDI automatizadas son simuladas. Los informes de fases anteriores documentan sus propias revisiones y no prueban el hardware de esta versión; la comprobación física con NUX e iPad queda al usuario.

Historial técnico: [MIDI](docs/MIDI-VALIDATION.md), [Ritmo](docs/PHASE-5-VALIDATION.md), [rediseño inicial](docs/REDESIGN-VALIDATION.md), [cascada inicial y producción](docs/CASCADE-DEPLOY-VALIDATION.md).

## Micrófono en vivo y giro de pantalla

En la barra de práctica, **Entrada musical** permite elegir **Piano MIDI** o **Micrófono**. El micrófono se activa mediante permiso explícito y calibración con Do4–Re4–Mi4; el reconocimiento local experimental utiliza Espera y conserva canciones, manos, progreso y las vistas existentes. **Girar 180°** gira todo el contenido de la aplicación sin reiniciar la sesión.

- [Uso, privacidad, diagnóstico y comprobación física](docs/LIVE-MICROPHONE.md).
- [Motor, muestras autorizadas, mediciones y límites de acordes](docs/LIVE-PITCH-ENGINE.md).
- [Giro, geometría y controles](docs/ORIENTATION-180.md).
- [Validación de la versión integrada](docs/LIVE-INPUT-VALIDATION.md).

El micrófono se procesa en el navegador y funciona con el perfil `web-only`; no activa transcripción Python ni OMR en Render Free. Las pruebas automatizadas no acreditan el micrófono del NUX ni Safari en un iPad físico.

## Profesor a petición y colores por nota

**Historial y feedback** (≡ en la barra) reúne las pasadas locales con sus ataques, errores, fragmento, mano y fuente. Selecciona hasta tres intentos y pulsa **Pedir feedback IA** únicamente si deseas enviar ese resumen a OpenAI. Terminar la pieza, abrir el panel o leer un informe guardado no invoca la API. La práctica funciona sin clave.

**Colores por nota** activa la paleta opcional en el teclado, OSMD y las tres cascadas. En **Mostrar ajustes → Vista** puedes elegir notas coloreadas, actividad o ambas, cambiar los siete colores y restaurarlos. El relleno identifica la nota; ✓, ×, contornos y sustain siguen indicando resultados y actividad por separado.

- [Configuración privada de OpenAI, límites y alcance del análisis](docs/AI-FEEDBACK.md).
- [Paleta, alteraciones y estados visuales](docs/NOTE-COLORS.md).
- [Pruebas, capturas y estado de esta entrega](docs/AI-FEEDBACK-COLORS-VALIDATION.md).

Las copias **Mis partituras y progreso** incluyen los intentos, informes guardados y colores. No incluyen credenciales. La IA es opcional y su consumo es independiente del alojamiento Render Free; no se añadieron servicios ni bases de pago.
