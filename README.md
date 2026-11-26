# Piano Trainer

Aplicación local de aprendizaje de piano optimizada para un NUX NPK-10 por USB MIDI. Incluye Web MIDI, teclado virtual, MusicXML interactivo, Aprendizaje y Ritmo, importación de partituras impresas y creación de borradores desde audio con biblioteca local y revisión de notas/manos. No incluye Modo Interpretación ni profesor IA.

[Resultados actuales, capturas y alcance de las pruebas](docs/CASCADE-DEPLOY-VALIDATION.md).

## Practicar con partitura o cascada

Desde **Aprender**, abre cualquiera de las diez canciones incluidas. En práctica,
**Vista → Partitura / Cascada** cambia la representación de la misma sesión.
**Nombres → Do–Re–Mi / C–D–E** y **Mostrar octava** controlan las etiquetas del
teclado, los objetivos y la cascada; estas preferencias también viajan en la copia
de biblioteca. La cascada comparte geometría con las teclas blancas/negras y sigue
el reloj existente en Ritmo. En Espera, se detiene en el objetivo pendiente.

Cambiar de vista conserva posición, manos, fragmento, resultados y acordes
parciales dentro de su ventana de evaluación existente. Al ocultar la pestaña,
la práctica se pausa y requiere reanudación explícita. **Seguir práctica** recupera
el seguimiento del pentagrama después de explorarlo manualmente.

La biblioteca y el progreso viven en este navegador. Antes de cambiar de dominio,
exporta una copia desde Biblioteca y restáurala en el destino. Comprueba cualquier
aviso de audio no incluido. No existe sincronización automática entre dispositivos.
[Guía de nombres y traslado](docs/notation-and-transfer.md).

## Producción personal y Render

La aplicación completa se prepara como **Web Service Docker**, con Next.js público
y Python por loopback, acceso personal y disco persistente. No es un sitio estático.
La configuración está preparada para revisión y aplicación posterior; no se crea
ningún recurso de Render automáticamente. [Guía de despliegue y costes](docs/RENDER.md).

```bash
docker build -t piano-trainer:local .
node scripts/container-smoke.mjs piano-trainer:local
```

El segundo comando utiliza datos sintéticos y contenedores de prueba, sin tocar
la biblioteca personal. Para uso real, configura las variables privadas y el
proxy HTTPS indicados en la guía.

## Crear partitura desde una canción

```bash
npm run audio:setup
npm run audio:doctor
npm run piano
```

Abre `http://127.0.0.1:3000` → **Crear partitura**. Sube audio/vídeo o usa una URL
directa pública o un enlace de YouTube compatible, elige un fragmento y transcribe
localmente en CPU. El borrador se
guarda en **Mi biblioteca**; revisa notas y manos y pulsa **Practicar** sin descargar
ni reimportar archivos. MusicXML/MIDI y copia de seguridad son opciones adicionales.

**YouTube integrado con yt-dlp, Deno/EJS, FFmpeg y ffprobe locales**. Se importa un
solo vídeo; listas/radio no se descargan. Las fuentes restringidas devuelven un
error específico. No hay separación instrumental ni adaptación. La calidad requiere
revisión; las pruebas sintéticas no garantizan precisión en cualquier grabación.
[Validación de YouTube y comandos](docs/YOUTUBE-VALIDATION.md).

[Instalación, uso y límites](docs/AUDIO-TO-SCORE-SETUP.md) ·
[Arquitectura y criterios](docs/AUDIO-TO-SCORE-PLAN.md) ·
[Evidencia y pendientes](docs/AUDIO-TO-SCORE-VALIDATION.md).

## Qué funciona

- Detección honesta de compatibilidad, contexto seguro y estado del permiso MIDI.
- Solicitud de acceso iniciada por el usuario y sin solicitar SysEx.
- Enumeración de entradas, identificación conservadora del NUX NPK-10 y selección manual cuando hay ambigüedad.
- Apertura explícita y verificada (`connected / open`), listener único, desconexión, hot-plug, reconexión y restauración de la selección mediante IndexedDB.
- «Desconectar y olvidar» persiste la decisión y evita una reapertura automática hasta que se vuelva a elegir una entrada.
- Lectura en tiempo real de notas, velocidad, canal, sustain, notas pulsadas/sonando, bytes y métricas del navegador.
- Parser normalizado para mensajes de canal y sistema en tiempo real; Note On con velocidad cero se interpreta como Note Off.
- Teclado completo de 88 teclas, A0–C8, con blancas/negras, acordes y nombres de referencia.
- Distinción visual y accesible entre tecla físicamente pulsada y nota sostenida por pedal.
- Actualización por tecla: los eventos se agrupan por frame y solo notifican a las notas cuyo estado cambió.
- Capas independientes para nota esperada, pulsación física, sustain, correcta e incorrecta, con símbolos/bordes además del color.
- Diagnóstico visible de dispositivo, fabricante, estado físico, puerto, listener y contador de eventos.
- Tema claro/oscuro, diseño adaptable y estados de error accionables.
- Parser MusicXML propio con Score/Part/Staff/Measure, notas/silencios, tiempo racional e IDs estables.
- Pentagrama real mediante OSMD, gran pentagrama, cursor esperado, navegación manual/automática por tempo, compases, manos y zoom persistido.
- Timeline `ExpectedEvent[]` renderer-independent que agrupa acordes y alimenta el evaluador sin leer SVG.
- Importación por arrastre o selección de MusicXML/XML, MXL y partituras en PDF, PNG, JPG, TIFF o BMP; detección por contenido y preservación de la partitura anterior ante error.
- `PerformanceEvaluator` puro para ataques MIDI y `PracticeController` protegido por generaciones para feedback, pausa, reinicio y autoavance.
- Notas incorrectas en rojo sin avance; notas correctas en verde con autoavance; acordes de Aprendizaje progresivos y configurables dentro de 800 ms.
- Note Off, velocity cero y sustain no generan intentos; duplicados físicos se ignoran hasta el reataque.
- Contadores en memoria para aciertos, errores, extras, eventos completados y precisión.
- Feedback por cabeza de nota en OSMD sin rerenderizar la partitura y actualización diferencial por tecla en el piano virtual.
- Estrategias aisladas `Aprendizaje | Ritmo`: Aprendizaje espera sin penalizar; Ritmo avanza por un reloj monotónico aunque no se toque.
- Timeline por mapa de tempo MusicXML, velocidad persistente 25–150%, count-in de un compás y cursor/scroll automáticos sin rerender OSMD por beat.
- Metrónomo Web Audio offline con un solo scheduler, acento de compás y volumen persistente.
- Evaluación separada de pitch y timing (`early/onTime/late/missed`), presets Principiante/Normal/Estricto y chord spread propio de Ritmo.
- Duración física y sounding separadas; sustain previo o posterior al ataque prolonga la medición efectiva hasta liberar el pedal.
- Cola final silenciosa para respetar la última ventana/duración y unísonos multivoz resueltos por una sola tecla física.
- Puntajes independientes de Notas, Ritmo y Duración, más feedback y resumen en español.

La aplicación no envía MIDI, no escucha salidas y no usa SysEx.

## Requisitos

- Node.js 20.9 o superior.
- Chrome o Edge reciente en un sistema con Web MIDI disponible.
- `localhost` o HTTPS; Web MIDI no funciona en un contexto HTTP inseguro.
- NUX NPK-10 conectado por USB.

## Desarrollo

```bash
npm ci
npm run piano
```

Abre `http://127.0.0.1:3000`, concede acceso MIDI y elige la entrada del piano. Puede aparecer como `Digital Piano` / `DREAM S.A.S.` en vez de `NUX NPK-10`; la selección se conserva solo en el perfil local del navegador.

## Arrastrar partituras y convertir PDF

Arrastra un archivo a la caja de partituras o púlsala para seleccionarlo. MusicXML y MXL se abren en el navegador. Los PDF e imágenes de partituras impresas se convierten a MusicXML con [Audiveris](https://audiveris.github.io/audiveris/_pages/guides/advanced/cli/) en el servidor local de Next.js, sin subirlos a servicios externos.

Para instalar el motor en Ubuntu 22.04/24.04 x86_64:

```bash
npm run setup:omr
```

El instalador descarga la versión oficial 5.11.0 (~78 MB), verifica SHA-256 y la extrae con su Java incluido en `.tools/audiveris`, sin `sudo`. Si ya está instalada, no vuelve a descargarla. En otros sistemas, [instala Audiveris](https://audiveris.github.io/audiveris/_pages/tutorials/install/binaries/) y configura `AUDIVERIS_BIN` en `.env.local` con la ruta al ejecutable. También se detecta `/opt/audiveris/bin/Audiveris` o `audiveris` en el PATH.

- Un archivo por importación; hasta 20 MB de entrada y 5 MB de MusicXML descomprimido.
- La conversión tarda hasta tres minutos y procesa una partitura a la vez. Elegir otra partitura cancela la carga anterior.
- La precisión depende de la calidad del documento: revisa las notas reconocidas antes de practicar. Usa pentagramas completos, nítidos y derechos.
- No convierte audio, MIDI, Word ni documentos sin notación musical. Si el PDF contiene varias obras independientes, divídelo antes de importarlo.
- Si algo falla, se conserva la partitura anterior y se muestra el motivo con opción de reintentar.

La conversión requiere ejecutar Next.js con Node.js y Audiveris local; no funciona en una exportación estática. Para comprobar el recorrido real PDF → MusicXML → pentagrama:

```bash
npm run build
npm run test:e2e:omr
```

## Arquitectura

```text
src/app                              Página y shell de Next.js
src/features/midi/domain             Parser y estado musical puros
src/features/midi/infrastructure     Adaptador Web MIDI y doble de pruebas
src/features/midi/application        Controlador de conexión y diagnóstico
src/features/midi/ui                 Interfaz de conexión y diagnóstico
src/features/keyboard/domain         Rango, geometría y capas visuales
src/features/keyboard/application    Store MIDI incremental por tecla
src/features/keyboard/ui             Teclado React responsive y accesible
src/features/score/domain            Modelo musical, tiempo, timeline y navegación
src/features/score/infrastructure    Parser/validador y adaptador OSMD aislado
src/features/score/application       Sesión de práctica, catálogo y preferencias
src/features/score/ui                Pentagrama, controles e integración expected
src/features/practice/domain         Pitch, timing, duración, timeline y políticas
src/features/practice/application    Modos, PracticeClock, orquestación y métricas
src/features/practice/infrastructure Metrónomo Web Audio local
src/features/practice/ui             Controles, transporte y feedback accesible
src/core/storage                     Repositorio y schema de IndexedDB
public/scores                        Fixtures y ejercicios MusicXML originales
e2e                                 Flujos completos de navegador
```

El callback MIDI publica eventos de dominio de forma síncrona. El teclado reutiliza el mismo reducer de performance, consolida ráfagas con `requestAnimationFrame` y mantiene una suscripción por nota; un acorde de tres notas no vuelve a renderizar las otras 85 teclas.

## Comprobaciones

```bash
npm run lint
npm run typecheck
npm run test
npm run test:coverage
npm run build
npm run test:e2e:run
npm run test:e2e:dev
```

La regresión completa se ejecuta con `npm run test:regression`.

Las pruebas de navegador usan una implementación Web MIDI inyectada que comienza en el estado real `connected / closed` y sólo entrega eventos después de `open()`. Con el NUX físico quedaron validadas las Fases 1–3: USB, ALSA, descubrimiento Web MIDI, apertura real, listener, eventos, acordes, sustain, teclado virtual, reconexión y pentagrama. La evidencia MIDI está en [docs/MIDI-VALIDATION.md](./docs/MIDI-VALIDATION.md).

Estado de Fase 5: la regresión automatizada completa está documentada en [PHASE-5-VALIDATION.md](./docs/PHASE-5-VALIDATION.md). Fases 1–3 tienen validación física/visual PASS; el núcleo de Fase 4 tiene validación física PASS; su hotfix visual incorrecto tiene revalidación física pendiente; Fase 5 tiene validación automatizada PASS y validación física pendiente.

Resultado final de Fase 5: lint/typecheck/build PASS; 448/448 pruebas Vitest, 10/10 Playwright de producción y 2/2 Playwright `next dev`/Strict Mode PASS. Cobertura V8 global: 88.86% statements, 79.94% branches, 93.25% functions y 88.99% lines.

Para verificar la Fase 2 con el piano físico, sigue [la secuencia exacta de validación](./docs/PHASE-2-VALIDATION.md). La evidencia de Fase 3 está en [PHASE-3-VALIDATION.md](./docs/PHASE-3-VALIDATION.md). Para el hotfix y Aprendizaje usa [PHASE-4-VALIDATION.md](./docs/PHASE-4-VALIDATION.md); para Ritmo al 50% con metrónomo usa [PHASE-5-VALIDATION.md](./docs/PHASE-5-VALIDATION.md).

## Privacidad

No hay login, backend remoto ni telemetría. Las preferencias y las canciones creadas
desde audio se guardan en IndexedDB. Los XML importados manualmente mantienen su
comportamiento previo en memoria. El servicio de audio conserva fuentes y trabajos
en `.local/audio` para recuperarlos; consulta las opciones de conservación y respaldo
en la guía de audio. Las canciones no se envían a proveedores de transcripción.
El conversor OMR recibe PDF/imágenes en `/api/scores/convert` y elimina sus temporales.
La actividad MIDI visible conserva como máximo 24 filas; la biblioteca de audio
guarda un resumen de progreso, no todos los eventos MIDI de la sesión.

Consulta [AUDIT.md](./AUDIT.md) para las decisiones, limitaciones y hallazgos iniciales.

## Ruta de aprendizaje y práctica enfocada

La aplicación abre en **Aprender**, con diez MusicXML locales progresivos y pasos por mano/fragmento. **Biblioteca**, **Crear partitura** y **Ajustes** separan la práctica de las herramientas de importación y diagnóstico. La partitura horizontal OSMD y las 88 teclas comparten el viewport; el seguimiento se puede suspender al explorar y recuperar con «Seguir práctica».

La guía de uso, persistencia, copias y prueba manual está en [PIANO-TRAINER-REDESIGN.md](docs/PIANO-TRAINER-REDESIGN.md). El repertorio, revisión musical y fuentes están en [LEARNING-REPERTOIRE.md](docs/LEARNING-REPERTOIRE.md). Las comprobaciones y capturas están en [REDESIGN-VALIDATION.md](docs/REDESIGN-VALIDATION.md) y `docs/redesign-evidence/`.

Se conservan los datos anteriores de IndexedDB. Exporta tanto «Mis partituras y progreso» como «Copia de transcripciones» para disponer de una copia de ambas colecciones. El objetivo **Mia & Sebastian’s Theme** permanece pendiente hasta que importes y revises tu partitura; no forma parte de las diez canciones iniciales.
