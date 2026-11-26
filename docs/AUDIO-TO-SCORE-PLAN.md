# Audio → partitura: plan y criterio previo

Fecha: 2026-11-24. Repositorio verificado: `/ruta/a/piano-trainer`.
Se conservan los cambios previos (snapshot de diff en `/tmp/piano-before-audio.patch`).

## Auditoría

Next 16.3.2, React 19.2.8, TypeScript 6.0.3, Dexie 4.4.5 y OSMD 2.1.2.
Leídas las guías locales de Route Handlers y componentes cliente/servidor.
Reutilizar ScoreSession, parseMusicXml, buildExpectedTimeline, OsmdScoreView,
PracticeController, RhythmPracticeController y Web MIDI sin reescribirlos.
No existen biblioteca, editor de notas, reproducción sintetizada ni trabajos de audio.
IndexedDB v1 guarda preferencias; no hay sistema previo de backups de canciones.
OMR/Audiveris permanece separado.

## Entregas y arquitectura prevista

1. Baseline completo y prueba CPU real antes de elegir motor.
2. Contrato de eventos en segundos inmutables; notación derivada editable en pulsos.
3. MusicXML compatible con importador/OSMD existentes, MIDI, sugerencia editable de manos.
4. Biblioteca IndexedDB, versiones, audio opcional, backup; práctica existente por manos.
5. Servicio local Python aislado, SQLite para fuentes/trabajos, subprocess para inferencia,
   proxy Next con token, selección de fragmento, cancelación y recuperación.
6. Adaptadores independientes archivo/URL directa/YouTube. Ninguna aceptación de URL
   se considera obtención de audio. YouTube requiere mecanismo permitido verificable;
   Data API, oEmbed y reproductores no cumplen ese contrato.
7. Regresión y documentación de calidad/instalación.

## Protocolo de calidad fijado antes de inferir

Fixtures propias reproducibles: Do–Re–Mi con silencios, Do–Mi–Sol simultáneos,
melodía y bajo, ataques repetidos, nota larga con cola de resonancia sintética,
y mezcla sintética como control negativo. Referencia en JSON junto al audio.
Emparejamiento uno a uno por altura MIDI exacta y ataque a ±100 ms, eligiendo
la menor diferencia temporal disponible. Informar TP, FN, FP, precisión, recall,
F1, error de ataque, tiempo y memoria máxima. No usar offset como criterio de
tecla física. Umbral para conjunto controlado de piano: F1 global ≥0.80 y al
menos un ataque correcto por caso. No ajustar umbral tras ver resultados.
Mezcla no valida piano aislado. Grabación acústica real con permiso comprobado:
pendiente hasta disponer de una; no confundir síntesis ni muestras individuales
con interpretación real. Validación física NUX y Windows: pendientes.

## Fuentes consultadas

- https://github.com/spotify/basic-pitch (código y pesos incluidos, Apache-2.0)
- https://github.com/spotify/basic-pitch-ts (alternativa TensorFlow.js)
- https://github.com/Yujia-Yan/Transkun (MIT, PyTorch, checkpoint y dependencias más grandes)
- https://music21.org/music21docs/ (notación, no detección de audio)
- https://developers.google.com/youtube/terms/developer-policies (III.E.1)

La referencia visual Songscription no fue accesible desde la herramienta web.
No se contrató servicio ni se envió audio a un proveedor.

## Arquitectura implementada

`AudioStudio` vive dentro de `ScorePracticeWorkspace` y mantiene una única sesión
de práctica. La revisión usa el componente OSMD existente. Al practicar se entrega
un `File` MusicXML en memoria a `ScoreSession.importFile`; no hay descarga/reimportación
manual ni otro controlador MIDI. El editor modifica datos y regenera XML/MIDI;
no modifica SVG para simular cambios musicales.

Flujo:

```text
Archivo / URL → Next /api/audio (Host/Origin, límite, token)
  → Python loopback (fuente durable, descarga pública fijada, FFmpeg local)
  → SQLite job (hash de PCM + fragmento + motor/checkpoint + configuración)
  → subprocess BasicPitchEngine (ONNX CPU, contrato TranscriptionEngine)
  → EngineResult: eventos inmutables en segundos y metadatos verificables
  → deriveNotation / assignNotationVoices / toMusicXml / toMidi
  → parseMusicXml + buildExpectedTimeline → biblioteca IndexedDB
  → revisión/versiones → misma ScoreSession / OSMD / práctica MIDI
```

`DetectedNote` mantiene ID, MIDI, inicio/final, velocidad/amplitud estimadas y pista
mono. `TranscribedSong.fragment` aporta el desplazamiento del audio original.
`WrittenNote.sourceIds` enlaza eventos originales con notas editadas; `onset/duration`
están en pulsos y `Notation.musicalStart/bpm` conservan el mapa temporal de cada
versión. Los segmentos ligados de MusicXML usan IDs `nota-t<tics>`; el parser conserva
sus IDs de origen. La cuantización nunca modifica `EngineResult`.

Mano, sugerencia, autor de asignación, pentagrama, voz y pista son campos distintos.
La propuesta usa registro, agrupación de ataques próximos y continuidad de voces.
El exportador asigna voces sin colapsar duraciones de acordes. La extensión MusicXML
estándar `other-notation` conserva `piano-trainer:hand:right|left`; el importador
reconoce esa asignación por nota y el timeline la prioriza sobre la inferencia por
pentagrama. OSMD mantiene visible un pentagrama con notas de la mano elegida aunque
se trate de un cruce. No se reescribió el evaluador ni Web MIDI.

Los trabajos se crean solo por acciones explícitas, nunca por efectos React. Los
efectos consultan estado/capturan resultados con transacción única por ID. SQLite
conserva resultados al cerrar el navegador; IndexedDB agrega el borrador al volver
a abrir el módulo. El token local no se entrega al navegador. No hay porcentajes
fabricados: preparación e inferencia muestran etapas reales.

No se añadió la capa de adaptación: no se necesita para transcripción y sería una
transformación deliberada diferente. En el cierre original, YouTube y separación quedaron bloqueos/pendientes
explícitos según la evidencia, sin botones que afirmen conversión exitosa.


Actualización 2026-11-25: YouTube tiene proveedor local implementado. El estado
actual de pruebas y disponibilidad externa se registra en [YOUTUBE-VALIDATION.md](./YOUTUBE-VALIDATION.md).
