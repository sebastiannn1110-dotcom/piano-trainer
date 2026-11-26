# Presentación de notas y traslado de la biblioteca

La preferencia de presentación contiene solamente `view`, `names` y `showOctave`.
Se guarda en el registro `learning.v1.presentation` del IndexedDB existente,
sin migrar ni reescribir partituras. Sus valores iniciales son Partitura,
Do–Re–Mi y octavas visibles. Restaurarla no ejecuta MIDI ni transporte.

`useNotationPreferences()` y `notationPreferencesStore` comparten un único
snapshot, también para Canvas. El primer acceso a IndexedDB se deduplica
durante el montaje y durante Strict Mode. El renderer no tiene una sesión
musical propia. Los nombres escritos se formatean con `step`, `alter` y
`octave`; Re♭4 y Do♯4 conservan etiquetas diferentes. Un MIDI aislado usa
sostenidos, con Do central = MIDI 60. Cambiar etiquetas no transpone notas.

La partitura conserva OSMD 2.1.2 y su opción
`renderSingleHorizontalStaffline`, aplicada antes de `load`, como exige la
declaración de la versión instalada. Se conservan ambos pentagramas. El
contexto de claves, armadura y compás aparece fuera del SVG y permanece visible
sin cubrir notas. Durante un desplazamiento suave, los siguientes ataques se
comparan con su destino para evitar reiniciar la misma animación en cada tick.
Rueda, arrastre y teclas de navegación detienen el seguimiento; «Seguir
práctica» recupera la posición real. El zoom invalida las referencias gráficas
y reconstruye el cursor del adaptador. El scroll nunca afecta al documento.

## Cambiar de origen o equipo

El almacenamiento del navegador pertenece al origen (protocolo, dominio y
puerto). Publicar la aplicación no sincroniza automáticamente esa biblioteca.

1. En la instalación anterior, abre **Biblioteca** y descarga **Exportar mis
   partituras y progreso**. Incluye MusicXML personal, versiones, favoritas,
   avances, historial y preferencias de vista y nombres.
2. En la biblioteca de audio, descarga **Copia de transcripciones**. Incluye
   notas originales, correcciones, versiones, manos, progreso y audio.
   Si un fragmento no está guardado en el navegador, la exportación intenta
   recuperarlo del servidor del mismo origen, con petición limitada en tamaño
   y tiempo. No requiere ni envía credenciales a otro dominio.
3. Lee el aviso de exportación. Si indica canciones sin audio, el archivo
   sigue conservando sus notas y revisiones; guarda esos audios por separado
   antes de perder acceso al servidor anterior. El JSON también enumera
   `missingAudio`. La ausencia de audio nunca se presenta como una copia
   completa de los fragmentos.
4. En la nueva aplicación, usa **Restaurar mis partituras y progreso** y
   **Restaurar copia** de la biblioteca de audio. Los registros existentes
   prevalecen; restaurar repetidamente no duplica identidades.
5. Abre una partitura y una transcripción. Revisa tus manos y últimas sesiones,
   y reproduce el audio original antes de retirar la instalación anterior.

La copia de audio elimina rutas de adquisición `localFile`, diagnósticos
transitorios y referencias heredadas a localhost. Conserva las URLs públicas
de procedencia. El audio embebido se reproduce con un Blob del nuevo origen;
el fallback de audio del servidor usa `/api/audio/jobs/:id/audio`, nunca el
localhost del equipo anterior. No se sube ninguna copia personal a Git.

## Verificación

Las pruebas unitarias cubren etiquetas escritas y MIDI (A0, Do4, C8,
alteraciones, octava opcional), hidratación y concurrencia de preferencias,
backup compatible con los registros anteriores, contexto musical y
desplazamientos que no reinician la animación. También cubren recuperación de
audio del mismo origen, ausencia del worker, conservación de revisiones y
eliminación de referencias locales obsoletas.

`e2e/preferences-backup.spec.ts` usa dos orígenes reales del navegador
(`127.0.0.1` y `localhost`, con el mismo servidor de pruebas). Exporta y
restaura mediante la interfaz, compara IndexedDB, hash del audio y progreso,
comprueba el catálogo y la ficha pendiente de La La Land, reproduce tonos
originales de prueba y abre Cascada con C–D–E restaurado. No usa ni borra la
biblioteca personal y no simula una transcripción del servidor.

Ejecutado el 25 de noviembre de 2026 sobre el servidor de desarrollo real
(Next 16.4.6, Strict Mode): **1/1 aprobado**, entre
`http://127.0.0.1:3000` y `http://localhost:3000`. La reproducción se verificó
mediante decodificación y avance del elemento de audio del navegador; no se
afirma haber oído los altavoces ni haber probado un NUX físico.

La evidencia reproducible se escribe en
`docs/notation-evidence/backup-cross-origin.json` y
`docs/notation-evidence/backup-restored-cascade.png`.
Para repetir contra producción, después del build:

```sh
npm run test:e2e:run -- e2e/preferences-backup.spec.ts --workers=1
```

El informe global identifica aparte la regresión completa de producción y
las capturas de distribución; aprobar el caso de desarrollo no la sustituye.
