# Revisión del catálogo de 100 piezas

Estado de este documento: validación del contenido musical y del modelo local. Las pruebas de navegador, transporte, cascada y publicación se informan por separado en [EXPANSION-100-VALIDATION.md](EXPANSION-100-VALIDATION.md). No se atribuye a esta revisión una escucha humana ni una prueba física con el NUX.

## Qué se incorporó

Hay exactamente 100 piezas distintas, 100 IDs y 100 archivos MusicXML: diez anteriores conservados sin cambio y noventa adiciones. Se incluyen 21 composiciones originales y 79 melodías históricas o fragmentos adaptados. No se cuentan dos transposiciones de una melodía como obras distintas. Los temas extensos están etiquetados como fragmentos o reducciones; una fantasía original no se presenta como obra de un compositor histórico.

Los datos musicales son explícitos en `scripts/catalog100-data.mjs`: alturas, duraciones, compases, frases, retornos y armonía. El generador aplica acompañamientos sencillos a esos planes armónicos o utiliza una izquierda expresamente escrita. Esa reutilización del patrón de acompañamiento no se usa para fabricar una melodía ni para contar variantes como canciones nuevas. No hay aleatoriedad ni descarga en ejecución.

Las melodías y sus decisiones editoriales finales están consolidadas en un solo archivo. Los borradores corregidos no se distribuyen como fuentes alternativas. Las piezas conservan un motivo, respuestas, un desarrollo proporcionado y un cierre. No se han añadido digitaciones sin revisión pianística.

## Resultados ejecutados

- `npx vitest run src/features/learning/domain/learning-songs.test.ts --reporter=dot`: **105/105 pruebas aprobadas**, 10,29 s en la ejecución focalizada final del catálogo.
- `python3 scripts/validate-learning-xsd.py /tmp/piano-musicxml-schema`: **100/100 archivos válidos** contra el esquema oficial MusicXML 4.0 de W3C. El esquema se obtiene de https://github.com/w3c/musicxml/tree/v4.0/schema; se utiliza `lxml` con red y entidades externas desactivadas. La carpeta del esquema contiene `musicxml.xsd`, `xml.xsd` y `xlink.xsd` y no es un requisito de la práctica.
- Comparación binaria mediante `git show HEAD:public/scores/learning/<id>.musicxml`: los **10 archivos anteriores son idénticos** al estado previo de esta ampliación.
- ESLint focalizado de `learning-songs.ts`, su prueba, el generador y los datos: aprobado, sin salida de errores ni advertencias.
- Los análisis de variedad encontraron **100 secuencias rítmicas completas distintas** y **100 secuencias de intervalos distintas**. La prueba normaliza la transposición y la inversión y compara el ritmo completo. Es una detección de duplicados exactos de patrón; no es una prueba matemática de originalidad artística ni un detector general de plagio.

La prueba de cada partitura usa el parser real de la aplicación, `buildExpectedTimeline`, el filtro existente por manos y `scoreToPreview`. Compara IDs, MIDI, ataque, duración y mano entre la notación, el timeline y la previsualización. Comprueba silencios, continuidad de voces, anacrusas, compases finales complementarios, ligaduras con continuación entre varias medidas, acordes, armaduras, límites de teclado, SHA-256 del manifiesto y duración calculada. Los pasos iniciales de derecha/izquierda contienen ataques de la mano elegida; la introducción de cuatro compases de Gymnopédie no crea un ejercicio vacío de derecha.

La existencia de notación compatible y alturas correctas no demuestra por sí sola que una pieza esté bien fraseada o sea idónea para cualquier estudiante. Se conserva ese límite de forma expresa en `validation.reviewScope`.

## Progresión y límites de registro

Los diez bloques describen habilidades acumuladas. La dificultad no es estrictamente creciente en todas las variables de una pieza a la siguiente: una melodía extensa puede resultar más fácil rítmicamente que un fragmento breve con ligaduras. Las piezas permanecen accesibles y la posición en la ruta no se utiliza como un bloqueo.

| Bloque | Medidas por pieza | Mayor salto melódico D/I, semitonos | Mayor extensión simultánea, semitonos |
|---|---|---|---|
| 1 | 8–16 | 7 / 9 | 0 |
| 2 | 8–16 | 7 / 14 | 0 |
| 3 | 8–24 | 12 / 14 | 0 |
| 4 | 8–17 | 7 / 14 | 0 |
| 5 | 13–24 | 12 / 14 | 5 |
| 6 | 16–33 | 15 / 14 | 0 |
| 7 | 8–33 | 12 / 14 | 7 |
| 8 | 12–32 | 16 / 19 | 4 |
| 9 | 14–24 | 17 / 14 | 7 |
| 10 | 17–48 | 19 / 24 | 12 |

Son máximos entre ataques sucesivos, incluso al cambiar de frase; un salto de registro no implica mantener ambas notas con una mano. En bloques iniciales los apoyos largos permiten preparar el siguiente bajo; las primeras tres piezas no contienen corcheas ni acordes. Las extensiones simultáneas grandes se reservan al final. Los valores por pieza están en [catalog100-metrics.json](catalog100-metrics.json), junto con el registro y los ataques; sirven para una revisión pianística posterior, no para imponer una técnica de mano.

## Procedencia y revisión musical

La lista completa, edición, autor, objetivo, licencia, rango y enlaces está en [catalog100-repertoire.md](catalog100-repertoire.md). [catalog100-sources.json](catalog100-sources.json) conserva una ficha verificable por ID, alcance de contraste, URLs y SHA-256 del XML. Las licencias se explican además en `public/scores/learning/LICENSE.txt` y dentro de cada archivo.

Se hizo contraste directo de líneas melódicas y fragmentos concretos con notación disponible, incluidos Minuetos Anh.114/115, Sarabande HWV437, Canon, Haydn, Mozart K.545/K.331, Foster, Dvořák, Satie, Chopin, Schumann y Bach BWV846. Se corrigieron alturas y ritmos que el borrador no representaba correctamente. En otros temas tradicionales la fuente consultada acredita identidad/origen y el arreglo mantiene el motivo reconocido; no se certifica una edición crítica completa nota por nota. Cada ficha distingue esos alcances. La revisión independiente de otro agente cubrió especialmente los puestos 72–74, 76, 81–85, 89 y 96–98; las reducciones explícitas no heredan una supuesta revisión de interpretación física.

Entre las decisiones relevantes:

- *Scarborough Fair* utiliza la variante publicada por Cecil J. Sharp en 1916, no el arreglo de Simon & Garfunkel.
- Los Minuetos se atribuyen a Christian Petzold; no se fabricó el menor bajando las terceras del mayor.
- *Melodía* de Schumann se contrastó con Mutopia 647 y conserva CC BY-SA 2.5 y atribución a Philippe Hézaine. Las derivaciones de Mozart K.545, Foster y Dvořák conservan CC BY-SA 3.0; Strauss y las transcripciones colaborativas utilizadas conservan CC BY-SA 4.0.
- *Gymnopédie* contiene los cuatro compases iniciales de acompañamiento y la primera sección de 39 compases. Las ligaduras con `stop` y `start` en la misma nota intermedia no crean ataques adicionales en el evaluador.
- *Preludio en La* conserva la anacrusa y los ritmos con puntillo/semi-corchea del tema; izquierda reducida y ornamento omitido declarados.
- *Largo del Nuevo Mundo* adapta el primer solo de corno inglés, ampliando sus duraciones y trasladando la tonalidad. No se presenta como la sinfonía completa.
- *Lago de los cisnes* usa los primeros 25 compases de la melodía de oboe y añade una cadencia propia de siete compases, claramente declarada.
- *Sarabande* mantiene la voz superior de Händel, contrastada con una transcripción pública, y bajos nuevos. La primera edición de Walsh ca.1732 está identificada en IMSLP; su facsímil no se pudo descargar automáticamente. No se reutiliza el arreglo moderno de cuerdas.
- Al no poder contrastar adecuadamente algunos borradores o acceder legítimamente a su notación completa, se reemplazaron por piezas originales honestamente identificadas: *Canción de la tarde*, *Paseo del tranvía*, *La casa junto al camino*, *Brisa del amanecer*, *Vals de los faroles* e *Invención del arroyo*, entre otras indicadas en las fichas. No se les atribuye a Händel, Foster, Grieg, Verdi o Bach.

No se eludieron controles de acceso. Algunas bibliotecas devolvieron 403/503 o verificaciones humanas; esos fallos no acreditan una melodía ni un permiso de reutilización. No se copian arreglos comerciales modernos, letras, grabaciones ni facsímiles.

## Reproducción y mantenimiento

```sh
node scripts/generate-learning-catalog.mjs
npx vitest run src/features/learning/domain/learning-songs.test.ts
python3 scripts/validate-learning-xsd.py /ruta/al/esquema/musicxml-4.0
```

El generador sólo escribe las noventa adiciones y el manifiesto. `scripts/generate-learning-scores.mjs` queda como generador histórico de las diez iniciales; no es necesario ejecutarlo para esta ampliación. Los IDs de esas diez y sus archivos no dependen del nuevo orden.

La aplicación no introduce un parser adicional en ejecución: los MusicXML siguen entrando por el parser y adaptador OSMD existentes. Los textos de progresión se derivan de los metadatos; favoritos, importaciones, revisiones, audio y progreso pertenecen al almacenamiento existente y no son sobrescritos al abrir Aprender.

Pendiente de alcance humano: escuchar todas las piezas con un instrumento o altavoces, revisar digitación y comodidad con un profesor, y validación física del NUX. Los resultados de MIDI automatizado son simulados. La previsualización ha sido contrastada como eventos/alturas/duraciones; eso no equivale a haber escuchado su salida de audio.
