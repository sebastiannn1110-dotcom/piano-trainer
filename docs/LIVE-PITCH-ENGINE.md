# Motor acústico incremental: alcance y evidencia

El micrófono usa `public/audio/live-pitch-engine.mjs`, un detector polifónico original de JavaScript ejecutado en un Worker local. No consulta la partitura, no envía audio al servidor y no descarga un modelo. Devuelve alturas estimadas y ataques identificados; nunca inventa velocity, Note Off, pedal ni duración física MIDI. Es una entrada **experimental para Espera**, no una sustitución de la precisión MIDI.

## Decisión técnica

Se comparó una autocorrelación normalizada monofónica con la combinación de análisis espectral y evidencia de varios armónicos que se implementa. El [YIN de aubio](https://github.com/aubio/aubio/blob/master/src/pitch/pitchyin.c) ilustra la familia de métodos de una frecuencia fundamental; no se incorporó su código. La [documentación primaria de MultiPitchKlapuri de Essentia](https://essentia.upf.edu/reference/std_MultiPitchKlapuri.html) describe suma armónica y selección de varias fuentes: orienta la comparación, pero este motor no afirma reproducir esa implementación ni copia su código.

La prueba `scripts/compare-live-detectors.mjs` mide ventanas estables: autocorrelación acierta 25/25 notas aisladas y 0/11 notas de cuatro acordes; el DSP devuelve 23/25 y 11/11 respectivamente. Esto permite elegir polifonía sin presentar un afinador como detector de acordes. Es una comparación de alturas en ventanas, **no** una clasificación equivalente de latencia o precisión de ataques. Sus columnas de tiempo transcurrido (*wall time*) tienen ámbitos diferentes y no permiten afirmar que un motor es cierto número de veces más rápido.

También se comprobó la [API oficial de Basic Pitch TypeScript](https://github.com/spotify/basic-pitch-ts/blob/main/src/inference.ts): trabaja a 22.050 Hz con bloques nominales de dos segundos, 43.844 muestras y solapamiento de 7.680 muestras. `evaluateModel` procesa un `AudioBuffer` o arreglo completo y comunica resultados por bloques; ese callback no es una API de captura incremental de baja latencia. No se añadió TF.js ni se atribuye rendimiento móvil sin medirlo. La transcripción Basic Pitch del servidor conserva su función independiente.

## Procesamiento

- Audio PCM mono a la frecuencia real de `AudioContext`; sin un segundo reloj musical ni segundo parser de partituras.
- Anillo acotado, ventana Hann y FFT radix-2. Ventana de 4.096 muestras a 32/32,768 kHz; 8.192 a 44,1/48 kHz: 128/125/185,76/170,67 ms. Salto aproximado de 21 ms.
- Picos interpolados y candidatos de fundamental; se suman evidencias de hasta ocho armónicos, se comprueba tonalidad y se eliminan hasta 18 parciales explicados antes de buscar otra fuente. No se toma simplemente el pico más alto como nota.
- Se muestran hasta tres alturas simultáneas. La selección usa el audio completo del rango, nunca las notas esperadas.
- Confirmación de cuatro frames y asentamiento de la ventana para evitar interpretar ruido del martillo como ataques. Una repetición requiere nueva energía acústica y crecimiento persistente de su fundamental respecto de la energía previa al ataque: una resonancia mantenida no basta.
- Los IDs de ataque y de grupo `onsetGroupId` son crecientes incluso después de `reset`. Las voces de un mismo inicio acústico estimado conservan su grupo aunque una fundamental débil se reconozca en otro frame, más de 250 ms después. El evaluador puede así vincular ese grupo a un único objetivo, sin usar la partitura para detectar alturas. La captura añade generación/época; resultados de sesiones anteriores se descartan fuera del motor. El controlador de captura limita las colas y gestiona interrupciones.
- Una discontinuidad reinicia el análisis: sus frames posteriores no acreditan continuidad musical. La captura debe interrumpir la evaluación cuando pierde bloques, en lugar de aceptar automáticamente una nota sostenida como otro ataque.

Contrato: `createPitchEngine({sampleRate, noiseFloor}).process(Float32Array, startAudioTime)` devuelve cero o más frames con `pitches`, `attacks`, `rms`, `peak`, `audioTime`, `captureEndTime`, `uncertain`, `windowMs` y `range`. Cada ataque contiene `midi`, `confidence`, `attackId`, `onsetGroupId` y `audioTime`. La confianza es una heurística de evidencia, no una probabilidad estadística calibrada. `audioTime` estima el inicio acústico; no se corrige artificialmente para aprobar tolerancias del evaluador.

## Conjunto y metodología

Las 32 grabaciones de piano provienen de **Lawrence Fritts / University of Iowa MIS**, con permiso público para usarlas en cualquier proyecto. [Procedencia, transformaciones, hashes y divisiones](../test-fixtures/live-piano/README.md). No son grabaciones del usuario ni del NUX. Se conservan ruido previo, ataques y primeros tres segundos, sin normalizar los archivos individuales.

Dieciséis clips sirvieron para desarrollo. Un primer grupo de ocho reservados reveló falsos armónicos y pasó a formar parte del diagnóstico/ajuste; no se contabiliza como evaluación final independiente. Ocho grabaciones distintas quedaron reservadas hasta terminar ese ajuste. Proceden del mismo piano y sala: son una muestra pequeña, no una prueba entre instrumentos o dispositivos.

Los acordes se forman sumando notas de esas grabaciones, alineadas por inicio acústico aproximado y con picos normalizados. **No son grabaciones de un pianista tocando acordes en una sala.** Las secuencias reales derivadas añaden un segundo ataque sin eliminar la cola anterior. Los sintéticos usan armónicos y envolventes deterministas, además de silencios y ruido.

La anotación real de ataque es aproximada: RMS de 5 ms, dos ventanas sobre el 12% del pico RMS del clip, con mínimo 0,0005. Las latencias terminan al entregar el frame DSP y excluyen micrófono físico, controlador del dispositivo, planificación Worker, pantalla y audio de salida. Los percentiles usan *nearest rank*. Un ataque corresponde si tiene la altura correcta dentro de 650 ms de la anotación; uno posterior se registra tardío/falso y deja una omisión. La latencia resume los ataques emparejados, no oculta esas omisiones: se informan aparte.

## Resultado reproducible local

Medición del 27 de noviembre de 2026: Node 20.19.0, Linux, Intel Core i3-1115G4. El archivo [pitch-engine-metrics.json](live-input-evidence/pitch-engine-metrics.json) contiene todos los casos, ataques, latencias y tiempos; [detector-comparison.json](live-input-evidence/detector-comparison.json) contiene la comparación monofónica.

| Grupo | Aciertos / esperados | Falsos | Precisión / recall | Latencia mediana / p95 |
|---|---:|---:|---:|---:|
| Sintéticos, cuatro frecuencias de captura | 98 / 98 | 0 | 100% / 100% | 161 / 173 ms |
| Piano real de desarrollo y diagnóstico | 24 / 24 | 0 | 100% / 100% | 186 / 333 ms |
| Piano real reservado final | 8 / 8 | 0 | 100% / 100% | 184 / 202 ms |
| Siete acordes de notas reales sumadas | 18 / 20 | 3 | 85,7% / 90% | 173 / 236 ms |
| Repetición de Do4 y cambio Do4–Re4 derivados de piano real | 4 / 4 | 0 | 100% / 100% | 173 / 187 ms |

Se completan **cinco de siete acordes**: Do4–Mi4; Do4–Mi4–Sol4; Mi4–Sol4–Do5; Sol4–Do5–Mi5; Re4–Fa4–La4. Fallan las mezclas suaves Mi4–Sol4–Si4 (falta Si4) y Re5–Fa5–La5 (La5 llega tarde y aparecen dos falsas alturas durante la cola). Hay un error de octava en ese último caso. No se afirma reconocimiento fiable de todas las tríadas.

Un minuto de silencio más uno de ruido blanco calibrado producen cero falsos ataques: 0 por minuto **en esos dos perfiles**. Una tríada sintética continua durante 60 segundos produce exactamente tres ataques, sin repeticiones. Esto no prueba rechazo general de conversación, televisión, otros instrumentos, reverberación ni altavoces de la aplicación.

La prueba sostenida informa por separado `wallProcessingMs` (tiempo transcurrido con `performance.now`) y `cpuProcessingMs` (CPU real de proceso, diferencia de usuario+sistema mediante `process.cpuUsage`). Ambos incluyen el procesamiento y la instrumentación del ensayo. `processWallP95Ms` mide tiempo transcurrido por bloque de 1.024 muestras, no CPU. La última ejecución de 60 s de audio requirió 5.238,61 ms transcurridos y 4.650,87 ms de CPU, con p95 transcurrido por bloque de 3,337 ms, en un portátil compartido con otras verificaciones. Los valores están en el JSON; no se interpreta una demora de planificación como consumo de CPU. Hay 294.912 bytes (288 KiB) de arrays DSP a 48 kHz, más objetos transitorios/Worker/captura; no es una medición de toda la memoria del navegador. El módulo ocupa aproximadamente 11 kB sin comprimir y los modelos ocupan cero bytes. No se ha medido consumo o fluidez en el iPad físico.

## Límites visibles y uso recomendado

El rango **configurado** es MIDI 48–84 (Do3–Do6). Los clips cubren 20 alturas seleccionadas dentro de ese rango; no validan los 37 semitonos ni las 88 teclas. Fuera del rango no se generan notas. Los acordes de octavas exactas, fundamentales débiles, registro agudo suave, más de tres notas, repeticiones muy rápidas y salas reverberantes siguen siendo límites. La supresión armónica deliberadamente puede omitir una octava real simultánea para evitar inventarla a partir de un parcial.

Se cumple el objetivo inicial de 350 ms en los ataques emparejados de acordes medidos, pero no su éxito universal. El objetivo de 200 ms p95 en notas aisladas **no se cumple** en toda la muestra: p95 333 ms en desarrollo y 202 ms en la pequeña reserva; máximo 374 ms. Por esto el micrófono ofrece Espera y no adjudica puntuación de ritmo/duración. MIDI conserva sus reglas temporales.

Calibra el ruido con la habitación tranquila y después toca Do4, Re4 y Mi4 con claridad. Usa una sola fuente sonora cercana, volumen moderado y escucha ejemplos sin evaluar simultáneamente esa reproducción. Si una tríada suave no se reconoce, practica cada mano o notas aisladas, o vuelve a MIDI. Quedan por validar micrófono real del portátil, NUX acústico, iPad/Safari, latencia física, acordes grabados en una sala y ruido cotidiano.

## Comandos

```sh
node --test scripts/live-pitch-engine.test.mjs
node scripts/live-pitch-benchmark.mjs
node scripts/compare-live-detectors.mjs
python3 scripts/fetch-live-piano-fixtures.py
```

Las nueve pruebas del motor verifican alturas, sostenidos, inversiones, frecuencias de captura, ataques repetidos sin silencio, colas, Do→Re, cambio de octava, acordes incompletos como hechos acústicos, ruido, rango, resets/IDs, partición de bloques, grupo estable de voces tardías, grabaciones reales y hashes. Se ejecutan contra el motor de producción, sin detector fingido. El instalador de fixtures se ejecutó y reconstruyó las 32 muestras con sus hashes exactos. Estas comprobaciones complementan, pero no sustituyen, las pruebas de integración MIDI/evaluador/captura y navegador.
