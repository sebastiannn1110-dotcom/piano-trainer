# Validación de micrófono en vivo y giro de Piano Trainer

Informe del 27 de noviembre de 2026, sobre la copia activa `piano-trainer` y la rama `review/practice-100-20261126`. La aplicación conserva su controlador MIDI, la sesión musical, OSMD y las tres cascadas. El micrófono aporta ataques acústicos estimados al evaluador existente; el giro de 180° cambia la presentación de toda la aplicación sin crear otra sesión. La guía de uso está en [LIVE-MICROPHONE.md](LIVE-MICROPHONE.md), el motor en [LIVE-PITCH-ENGINE.md](LIVE-PITCH-ENGINE.md) y la geometría en [ORIENTATION-180.md](ORIENTATION-180.md).

**Estado de las comprobaciones.** Las cantidades siguientes corresponden a ejecuciones concretas y no se suman como si fueran pruebas distintas cuando incluyen repeticiones.

| Comprobación | Resultado y alcance |
|---|---|
| Regresión amplia de navegador | 84 casos aprobados. Cuatro casos móviles detectaron falta de espacio en concentración; se corrigieron los controles y se repitieron sin rebajar aserciones. |
| Giro y corrección móvil en producción final | **20/20**: 16 casos de orientación más los cuatro casos móviles originales. Los cuatro son la repetición de las regresiones corregidas, no cuatro funcionalidades adicionales. |
| Captura acústica en navegador, producción final | **2/2 aprobados** para notas y acordes sobre la producción final: 34,8 s y 27,2 s. Una tercera prueba focal de acompañamiento real también pasó: pausa de intentos, cancelación del sintetizador y nuevo ataque válido al continuar. Se confirmó salida correcta y se regeneraron los JSON y capturas. |
| Motor DSP incremental | **9/9** pruebas Node contra el motor de producción. Benchmark y comparación de detectores ejecutados, con resultados completos enlazados abajo. |
| Evaluador y tratamiento de voces tardías | **65/65** pruebas focalizadas: 14 de práctica acústica más evaluador y controlador. Incluyen entrega tardía, extras históricos y conservación de parciales. |
| Captura, enrutamiento y AudioWorklet | **35 pruebas focalizadas aprobadas**, con permisos tardíos, colas, cierre, reactivación y filtrado de fuente. |
| Desarrollo con Strict Mode | 14 casos de orientación sin captura activa y **2/2 regresiones originales** de OSMD, MIDI, reloj de ritmo y metrónomo aprobados; el pipeline acústico también se ejecutó en desarrollo con Worklet/Worker reales. No equivale a una prueba física. |
| PDF local | **1/1 aprobado**: un PDF real del ejercicio original incluido se convirtió con Audiveris y produjo notación y objetivo Do4. El caso optativo omitido en la suite amplia se ejecutó después explícitamente. |
| Regresión unitaria global final, lint y tipos | **920/920 pruebas en 72 archivos**, lint y TypeScript aprobados. Después se ampliaron y aprobaron dos casos focales de cambio de fuente en Ritmo: silencio del metrónomo y ausencia de ticks durante pausa, sin cambiar código de ejecución. Lint y tipos también aprobaron esos últimos cambios. |
| Compilación de producción | Aprobada con directorio aislado `.next-live-validation`; la geometría final se comprobó sobre el servidor de producción local en `127.0.0.1:3100`. |
| Imagen Docker web y smoke final de acceso privado | Build aprobado y **11/11 comprobaciones** sobre la imagen final: sesión y CSRF, 100 canciones, importación XML/MXL, rechazo de motores pesados, Worker/AudioWorklet autenticados, recursos limitados y reinicio. [Informe](live-input-evidence/web-free-container.json). |
| Identidad de entrega | Rama `review/practice-100-20261126`; el SHA se obtiene con `git rev-parse HEAD` y se contrasta con `git ls-remote origin refs/heads/review/practice-100-20261126` después del push. El resultado exacto se entrega en la conversación y en el recibo local privado. |
| Despliegue en Render | No realizado en este encargo. No se han creado recursos ni cambiado facturación. |



**Lo que se verificó funcionalmente.** Cambiar Partitura/Cascada o girar conserva canción, mano, posición, pausa, resultados y acorde parcial. Cambiar de fuente conserva los resultados confirmados y pausa la práctica; limpia un parcial sin penalizarlo y no cierra el puerto MIDI. La preferencia de micrófono se restaura sin solicitar permiso ni activar captura. Detenerlo termina tracks, nodos y Worker. Una interrupción o pérdida de bloques exige reactivación; no se reconstruyen notas del tramo perdido.

Las voces de un mismo inicio acústico conservan `onsetGroupId` aunque se confirmen en distintos frames. El grupo queda vinculado a un solo objetivo. Una voz adicional tardía se registra una vez contra el objetivo original y muestra **«Nota adicional detectada en el ataque anterior»** con tecla roja, sin alterar el parcial actual ni dibujar una nota inexistente. Tras pausa, cambio de fuente, navegación manual o nueva pasada, esos extras históricos se descartan. Los eventos acústicos no inventan velocity, canal, pedal, Note Off ni duración física.

La prueba que reproduce Do seguido de Mi–Sol detectó un problema real: las notas se capturaban con 609 ms de separación, pero la confirmación del Worker podía llegar después de limpiar el acorde. La corrección añade hasta 1.000 ms de margen de **entrega** al temporizador. La ventana musical sigue siendo de 800 ms según los tiempos capturados: una voz capturada a 609 ms y entregada a 810 ms completa el acorde; una capturada a 801 ms no lo completa. Los tests cubren ambos casos. La reproducción de ejemplos pausa la evaluación acústica y su cola queda filtrada. La prueba de [acompañamiento real](live-input-evidence/browser-accompaniment.json) detecta las notas de la mano izquierda mediante PCM controlado mientras el sintetizador nativo las reproduce, sin registrar intentos; verifica cancelación de nodos y programación, descarte de la cola y un único acierto al tocar después Do4. No es una medición física de retorno entre altavoz y micrófono.

**Geometría y capturas.** La [evidencia de producción](orientation-evidence/production-validation.json) registra 144 configuraciones geométricas, con error máximo entre barra y centro de tecla de 0,2734375 píxeles CSS. Se comprobaron 1366×768, 1280×720, 820×1180 y 390×844; temas claro/oscuro, posiciones normal/girada y las cuatro representaciones. Se ejercitaron exploración manual, seguimiento OSMD, divisor, concentración, pantalla completa, scroll y controles. Los menús y permisos del sistema operativo quedan fuera del DOM y no se giran.

Las cuatro regresiones móviles pasan en la producción reconstruida: en 390×844, controles de 92 px y música visible del 81,61% en partitura / 84,81% en cascadas; en 844×390, controles de 44 px y 72,52% / 79,44%. Las medidas están en [compact-controls-production.json](orientation-evidence/compact-controls-production.json). Se acortaron etiquetas visibles conservando nombres accesibles y áreas de 44 px; no se redujeron umbrales para obtener un resultado favorable.

Estas capturas seleccionadas muestran la aplicación real; el resto de imágenes redundantes no es necesario para la entrega:

| Situación | Evidencia |
|---|---|
| Partitura, portátil 1366×768 | [Normal](orientation-evidence/Partitura-1366x768-light-0.png) · [Girada](orientation-evidence/Partitura-1366x768-light-180.png) |
| Cascada clásica, portátil 1280×720, oscuro | [Normal](orientation-evidence/Clásica-1280x720-dark-0.png) · [Girada](orientation-evidence/Clásica-1280x720-dark-180.png) |
| Perspectiva en tablet | [820×1180, girada](orientation-evidence/Perspectiva-820x1180-light-180.png) |
| Manos separadas en móvil | [390×844, normal](<orientation-evidence/Manos separadas-390x844-light-0.png>) · [Girada](<orientation-evidence/Manos separadas-390x844-light-180.png>) |
| Micrófono activo en partitura | [1280×720, oscuro, girada](orientation-evidence/microphone-Partitura-1280x720-dark-180.png) |

El pipeline acústico conserva además [error con micrófono y partitura](live-input-evidence/microphone-score-1366x768.png), [micrófono y cascada girada](live-input-evidence/microphone-cascade-180-1366x768.png) y [tríada en cascada oscura](live-input-evidence/microphone-triad-cascade-180-dark-1280x720.png), vinculadas a sus verificaciones de captura.

**Mediciones del reconocimiento.** El [benchmark DSP](live-input-evidence/pitch-engine-metrics.json) ejecuta el motor real con bloques PCM, sin partitura como entrada. Entorno: Node 20.19.0, Linux, Intel Core i3-1115G4. Las 32 grabaciones de piano de University of Iowa tienen permiso verificable, hashes y [procedencia documentada](../test-fixtures/live-piano/README.md). Veinticuatro se utilizaron para desarrollo/diagnóstico y ocho se reservaron para evaluación final. Las mezclas de acordes son sumas de notas reales alineadas, no grabaciones de un pianista tocando un acorde en una habitación.

| Grupo DSP | Aciertos / esperados | Falsos / omisiones | Mediana / p95 de entrega |
|---|---:|---:|---:|
| Sintéticos, cuatro frecuencias de captura | 98 / 98 | 0 / 0 | 161 / 173 ms |
| Piano real usado en desarrollo | 24 / 24 | 0 / 0 | 186 / 333 ms |
| Piano real reservado | 8 / 8 | 0 / 0 | 184 / 202 ms |
| Siete mezclas de acordes | 18 / 20 | 3 / 2 | 173 / 236 ms |
| Secuencias reales derivadas: Do repetido y Do–Re | 4 / 4 | 0 / 0 | 173 / 187 ms |

Se completaron cinco de siete acordes: Do4–Mi4, Do4–Mi4–Sol4, Mi4–Sol4–Do5, Sol4–Do5–Mi5 y Re4–Fa4–La4. La mezcla suave Mi4–Sol4–Si4 omitió Si; Re5–Fa5–La5 reconoció La tarde y produjo dos falsas alturas durante la cola. La precisión de ataques en mezclas es 85,71% y el recall 90%; hay un error de octava, un ataque tardío y cero duplicados. No se esconde el fallo detrás de la latencia: los percentiles corresponden a ataques emparejados y las omisiones se muestran aparte.

Un minuto de silencio y otro de ruido blanco calibrado produjeron cero falsos ataques; una tríada sintética sostenida 60 segundos produjo exactamente tres ataques. El ensayo sostenido separa tiempo transcurrido (`wallProcessingMs`, medido con `performance.now`) de CPU real del proceso (`cpuProcessingMs`, usuario+sistema mediante `process.cpuUsage`). En la última ejecución, 60 s de audio requirieron **5,23861 s transcurridos y 4,65087 s de CPU**; el p95 transcurrido por bloque fue 3,337 ms. Los tiempos por bloque son tiempo transcurrido, no CPU; el JSON registra ambos ámbitos e incluye la instrumentación del ensayo. Son medidas de un portátil compartido con otras verificaciones, no una reserva de CPU aislada. El módulo ocupa 10.948 bytes; los arrays DSP a 48 kHz, 294.912 bytes; no hay modelo que descargar. Estas cifras no representan toda la memoria del navegador ni rendimiento garantizado de un móvil.

La [comparación reproducible](live-input-evidence/detector-comparison.json) separa una autocorrelación monofónica del detector armónico polifónico. En ventanas estables, la primera reconoce 25/25 notas aisladas y 0/11 notas de cuatro acordes; el DSP, 23/25 y 11/11. Ese ensayo de alturas no se confunde con la evaluación incremental de ataques anterior.

**Pipeline real del navegador con dispositivo simulado.** Los [resultados de notas](live-input-evidence/browser-pipeline.json) y [acordes](live-input-evidence/browser-chords.json) usan Chromium 151.0.7922.34, Linux x64, producción local y audio PCM original proporcionado como dispositivo de captura. `getUserMedia`, AudioWorklet, Worker, el motor y la interfaz son reales; el micrófono físico y los paquetes MIDI de comprobación son simulados.

| Medición | Notas, 1366×768 | Acordes, 1280×720 |
|---|---:|---:|
| Bloques de procesamiento medidos | 1.486 | 1.164 |
| Procesamiento mediana / p95 | 0,1 / 1,9 ms | 0,1 / 1,8 ms |
| Observaciones de interfaz medidas | 3 | 6 |
| Worker → interfaz, mediana / p95 | 4,9 / 9,1 ms | 16,7 / 16,7 ms |
| Captura estimada → interfaz, mediana / p95 | 174,90 / 179,77 ms | 198,03 / 198,03 ms |
| Capturas / Workers / máximo en vuelo | 1 / 1 / 1 | 1 / 1 / 1 |
| Bloques perdidos | 0 | 0 |
| Tracks al finalizar | Cerrados | Cerrados |

El primer informe registra cero peticiones de subida y cero errores de página. La actualización visual medida termina en la mutación DOM, no en la emisión de luz de la pantalla. La muestra de latencia visual es pequeña; no se presenta como latencia acústica física ni como benchmark de Safari. La suite comprueba nota equivocada sin avance, calibración, continuación por Do–Re–Mi, acordes parciales, tríada repetida, ejemplos sin intentos, cambios de fuente y recarga sin capturar automáticamente. La ejecución final completa aprobó ambos casos, además de generar estas mediciones. La prueba separada de acompañamiento no se mezcla con esos percentiles. Su última ejecución pasó en 26,9 s; una muestra de memoria mediante CDP `Runtime.getHeapUsage` a 1 Hz registró 27 valores durante 25,6 s: heap V8 principal de 5.896.680 bytes al inicio, máximo de 20.473.108 y 16.032.788 al finalizar. Incluye observadores de prueba y no fuerza GC; no mide RSS, memoria del Worker ni ausencia general de fugas. Durante la captura se procesaron 1.148 bloques, sin pérdidas y con un máximo de un trabajo simultáneo en Worker. El JSON conserva la serie y el alcance; no se usa la cifra cuantizada de `performance.memory` para concluir estabilidad.

**Límites y estado de publicación.** MIDI 48–84 (Do3–Do6) es el rango configurado del detector; las grabaciones cubren 20 alturas seleccionadas y no validan cada semitono ni las 88 teclas. Acordes muy suaves, octavas simultáneas, voces desiguales, registro agudo, pedal, reverberación y ruido cotidiano pueden producir omisiones o errores. La evaluación acústica ofrece Espera: el objetivo de 200 ms p95 no se cumple en toda la muestra real, y no se atribuyen puntuaciones de ritmo o duración. Quedan pendientes el NUX físico por MIDI/altavoces, micrófono real de portátil, Android e iPad/Safari con HTTPS válido, y una muestra mayor de acordes tocados realmente en una sala.

El entrenamiento y la captura local son compatibles por diseño con `Dockerfile.web` / `PIANO_SERVER_PROFILE=web-only`; los motores pesados de transcripción y OMR siguen siendo independientes. La imagen final se construyó desde el proyecto e inició con usuario no privilegiado, 512 MiB, 0,1 CPU y sin swap: arranque de 18,47 s y pico de memoria de contenedor de 99,7 MiB. Chromium corre fuera del contenedor. Los módulos de audio cargaron bajo sesión protegida; el navegador usa un proxy loopback real porque la interceptación HTTPS virtual de Playwright no cubría la carga de AudioWorklet. Se mantuvieron cookies Secure y todas las validaciones de producción; no se desactivó TLS ni se sustituyó el módulo por un fake. Estos números son mediciones locales de esa carga, no garantías de Render. No se han leído archivos privados de acceso para este informe ni se incluyen audio personal, secretos o bases de datos. El destino del código es [piano-trainer en GitHub](https://github.com/sebastiannn1110-dotcom/piano-trainer), en la rama de revisión indicada; el SHA de entrega se verifica contra esa rama remota al publicar y queda indicado en la entrega. Tampoco se afirma despliegue en Render.

**Reproducción local.** Desde una copia de prueba del proyecto con dependencias instaladas, usando los scripts reales:

```sh
npm run lint
npm run typecheck
npm test -- --maxWorkers=2
npm run test:microphone:engine
npm run test:microphone:metrics
npm run build
npm run test:e2e:run -- e2e/orientation.spec.ts e2e/practice-layout.spec.ts e2e/live-microphone.spec.ts --workers=1
npm run test:e2e:dev -- e2e-dev/orientation.spec.ts e2e-dev/live-microphone.spec.ts
```

Playwright inicia sus servidores de prueba en 3100 y 3200; ambos puertos deben estar libres antes de usar esos scripts. Esto no requiere borrar IndexedDB ni cambiar el origen habitual de 3000. La ejecución auditada utilizó inicialmente un directorio aislado para conservar el servidor existente. Al terminar también pasó `npm run build` en `.next` y se reinició ordenadamente el supervisor local en el origen habitual `http://localhost:3000`, tras comprobar que no había trabajos de audio activos. Salud y consulta de trabajos respondieron 200; se conservó el trabajo completado anterior. No se borró IndexedDB, la biblioteca ni archivos personales. No ejecutes benchmarks o builds al mismo tiempo que pruebas de captura: compiten por CPU y alteran la medición.

Para preparar y comprobar la imagen ligera, sin crear servicios externos:

```sh
docker build -f Dockerfile.web -t piano-trainer:web-free .
node scripts/web-container-smoke.mjs piano-trainer:web-free
```

El smoke utiliza credenciales sintéticas y recursos locales aislados. Ejecutarlo no publica ni despliega. El uso diario completo puede iniciarse con `npm run piano -- --production` después de `npm run build` (puerto 3000 libre), o con `npm run piano` para desarrollo; para la prueba física, activa el micrófono, calibra con Do4–Re4–Mi4, toca primero Re cuando espere Do, y comprueba después Do–Mi–Sol por partes, una repetición sin silencio completo y el retorno explícito a MIDI.
