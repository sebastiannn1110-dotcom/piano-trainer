# Repertorio de aprendizaje de Piano Trainer

Colección: **Canciones de prueba · Ruta de 10 canciones**. Revisión: 2026-11-25.

Los niveles son una propuesta pedagógica para estos arreglos concretos. No equivalen a grados oficiales, ni completar esta ruta garantiza dominar una edición de *Mia & Sebastian’s Theme*. Todas las piezas siguen accesibles; el progreso orienta, no bloquea.

Los diez MusicXML están en `public/scores/learning/`. El catálogo tipado está en `src/features/learning/domain/learning-songs.ts`. Los IDs son estables y los archivos son recursos locales: no necesitan Internet, transcripción ni descargas externas durante la práctica. El generador determinista `scripts/generate-learning-scores.mjs` contiene las frases escritas a mano; no genera alturas aleatorias ni descarga arreglos.

## Piezas y decisiones de arreglo

Todos los tempos de esta tabla usan **negra por minuto**. La duración se calcula al tempo inicial, sin repeticiones adicionales, pausas ni cuenta previa. El modo de espera puede durar tanto como necesite el intérprete.

| Nivel | Pieza, origen y versión | Compás / tonalidad | Inicio → objetivo | Duración | Objetivo y revisión musical |
|---|---|---|---|---|---|
| 1 | **Paseo de cinco notas** · original de Piano Trainer · 8 compases | 4/4 · Do mayor | 60 → 80 | 32 s | Preguntas y respuestas de dos compases, Do–Re–Mi–Fa–Sol; negras y blancas. Derecha Do4–Sol4, izquierda Do3–Sol3. Primero alternan y al final coinciden. Motivo ascendente, respuesta descendente y cierre en Do. |
| 2 | **Oda a la alegría** · Beethoven · tema principal adaptado, 16 compases | 4/4 · Do mayor | 60 → 88 | 64 s | Melodía Mi–Mi–Fa–Sol en posición de cinco notas, bajos de redonda. Dos pasadas del tema de ocho compases escritas explícitamente. Se regulariza el ritmo de cierre para reservar las corcheas a la cuarta pieza; no se incluye el puente ni se presenta como versión completa del movimiento sinfónico. |
| 3 | **Estrellita** · tradicional francesa, *Ah! vous dirai-je, maman* · arreglo propio, 12 compases | 4/4 · Do mayor | 66 → 92 | 44 s | Forma A–B–A, notas repetidas y extensión Do4–La4. Izquierda monódica de blancas y redondas; no requiere abarcar la extensión completa simultáneamente. |
| 4 | **Frère Jacques / Hermano Jacobo** · tradicional francesa · arreglo sin canon, 16 compases | 4/4 · Do mayor | 64 → 88 | 60 s | Primera aparición de corcheas en «las campanas»; melodía completa repetida por escrito, con bajos largos. No exige entrada en canon. La derecha baja a Sol3 al final de cada frase: la asignación sigue siendo derecha, independientemente de Do central. |
| 5 | **Vals del jardín** · original de Piano Trainer · 16 compases | 3/4 · Do mayor | 60 → 90 | 48 s | Forma A–A’ con antecedente sobre dominante y respuesta que cierra en tónica. Bajo y acordes de dos notas, máximo intervalo simultáneo de cuarta. Las melodías terminan con blanca y negra, sin introducir aún ritmos con puntillo. |
| 6 | **El río pequeño** · original de Piano Trainer · 16 compases | 4/4 · La menor natural | 60 → 84 | 64 s | Motivo ondulante La–Si–Do–Si y respuestas descendentes; corcheas regulares sobre blancas/redondas. Frases de cuatro compases; reposo final en La. Sin cromatismo para concentrarse en duraciones diferentes entre manos. |
| 7 | **Jingle Bells / Cascabeles** · James Lord Pierpont · estribillo adaptado, 16 compases | 4/4 · Sol mayor | 72 → 104 | 53 s | Estribillo reconocible con ataques regulares, respiraciones escritas como silencios y final claro. Primera armadura de un sostenido; Fa sostenido aparece realmente en la izquierda sobre la dominante Re. Se simplifican subdivisiones y prolongaciones; no incluye estrofas. |
| 8 | **Amazing Grace** · melodía tradicional *New Britain* · arreglo propio | 3/4 · Do mayor; anacrusa de una negra | 60 → 78 | 48 s | Anacrusa Sol4, frases largas, blancas con puntillo y una figura negra con puntillo–corchea hacia el cierre. 17 casillas de MusicXML: anacrusa 0, compases 1–15 y final 16 de dos negras. La tónica final está ligada al cierre abreviado; no debe repetirse el ataque. La prolongación de cierre y el puntillo de aproximación son decisiones de este arreglo. |
| 9 | **Pequeño nocturno** · original de Piano Trainer · 24 compases | 4/4 · Do mayor | 54 → 76 | 107 s | Forma A–B–A: melodía amplia sobre acordes partidos de negras. Desplazamientos sucesivos de hasta octava, sin exigir estirarla simultáneamente. La izquierda recorre Do, Sol, La y Fa; cierre con tríada de Do en posición cerrada. |
| 10 | **Para Elisa — inicio adaptado** · Beethoven · fragmento simplificado, 12 compases | 3/4 · La menor | 54 → 76 | 40 s | Conserva el motivo Mi–Re sostenido–Mi–Re sostenido–Mi–Si–Re–Do–La. Reagrupa la apertura en compases de 3/4, usa corcheas y un bajo reducido, incluye Sol sostenido en dominante y añade cierre en La. No representa los compases originales literalmente, no conserva toda su textura y omite las secciones rápidas. |

No se añade digitación: no ha habido una revisión presencial de postura, tamaño de mano o comodidad individual. Los saltos se preparan entre ataques y la ejecución no requiere pedal. Los silencios y las notas largas se conservan en la notación; completar una pieza en espera acredita objetivos de notas, no duración ni ritmo.

## Asignación de manos, notación e identidad

Cada archivo usa una parte de piano, dos pentagramas alineados, claves de Sol y Fa y voces 1/2. Además, **cada nota** lleva la asignación explícita compatible con el parser existente:

```xml
<notations>
  <other-notation type="single" print-object="no">piano-trainer:hand:right</other-notation>
</notations>
```

La mano no se deduce de un corte de altura. Los IDs de notas contienen pieza, compás, pentagrama, evento y miembro del acorde; las repeticiones están expandidas. Alteraciones cromáticas se codifican con `<alter>` y `<accidental>`; las notas Fa sostenido de Cascabeles tienen altura MIDI 54, y el Re sostenido de Para Elisa tiene altura 75. Se conserva el MusicXML como fuente musical, sin saltos de sistema forzados. `other-notation` y `print-object` forman parte de [MusicXML 4.0](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/other-notation/).

Los fragmentos son índices de compás base cero, inclusivos. Para Amazing Grace el primer fragmento incluye anacrusa y compases 1–4; los siguientes agrupan 5–8, 9–12 y 13–16. El cierre ligado no se ofrece como fragmento aislado sin ataque.

## Procedencia y derechos

Se utiliza la melodía histórica, con nuevos acompañamientos y codificación propios del proyecto. No se han descargado ni copiado arreglos comerciales, grabaciones, textos de canciones ni facsímiles para distribuirlos en la aplicación. Las fuentes siguientes permiten identificar las melodías y sus antecedentes; enlazarlas no convierte una edición moderna o una grabación en material libre.

- **Oda a la alegría:** [Mutopia, pieza 528](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=528), edición declarada de dominio público. Solo se toma como referencia de la melodía; no se importa su armonización SATB.
- **Estrellita:** [Johns Hopkins, Levy Sheet Music Collection, 108.013](https://levysheetmusic.mse.jhu.edu/collection/108/013), registro del aire francés *Ah, Vous Dirai Je Maman*. Se usa la melodía tradicional, sin las variaciones para arpa de la fuente.
- **Frère Jacques:** [The Morgan Library, La clé du caveau, 1811](https://www.themorgan.org/music-manuscripts-and-printed-music/130800), que identifica la melodía en la página 309, número 726. Se mantiene «tradicional francesa» como atribución prudente.
- **Jingle Bells:** [Library of Congress, The One Horse Open Sleigh, 1857](https://www.loc.gov/item/2023812429/) y [Johns Hopkins, Levy Collection 062.044](https://levysheetmusic.mse.jhu.edu/collection/062/044), publicación de Oliver Ditson. La ficha de Library of Congress no identifica restricciones de copyright estadounidenses para esta colección. Se usa el estribillo histórico, con acompañamiento propio.
- **Amazing Grace:** [Library of Congress, cronología](https://www.loc.gov/collections/amazing-grace/articles-and-essays/timeline/), que documenta la asociación de *New Britain* con el himno en *Southern Harmony* (1835). Se usa la melodía histórica, sin letra ni arreglos posteriores.
- **Para Elisa:** [Beethoven-Haus, bocetos autógrafos WoO 59](https://www.beethoven.de/en/media/view/5010945952710656). Referencia de la obra de Beethoven; no se reproduce una edición comercial moderna.
- **Las cuatro miniaturas originales:** escritas para este proyecto en el generador mencionado, sin una fuente musical externa.

Las melodías históricas son de dominio público. Las composiciones originales, nuevos arreglos y MusicXML de esta colección se ofrecen bajo **CC0 1.0 Universal**, según `public/scores/learning/LICENSE.txt`. Esta declaración no cambia la licencia de la aplicación ni de sus dependencias. [Texto de CC0](https://creativecommons.org/publicdomain/zero/1.0/).

## Secuencia integrada y sesiones

Cada entrada del catálogo incluye pasos ejecutables con canción, mano, fragmento, velocidad y acción «escuchar» o «practicar»: escuchar; localizar notas; derecha; izquierda; ambas por fragmentos; pieza completa; subir un poco el tempo. En la primera pieza, los pasos se formulan como preguntas de derecha y respuestas de izquierda, y los fragmentos tienen dos compases.

Propuesta adaptable de 15–20 minutos: 2 minutos de ejemplo y localización; 4 con derecha; 4 con izquierda; 5 uniendo un fragmento; 2–5 de pasada completa y elección del próximo fragmento. Si una mano ya resulta cómoda, redistribuir el tiempo. No se promete terminar una pieza en un número fijo de días.

La recomendación orientativa es realizar dos pasadas completas cómodas y con buena precisión antes de subir la velocidad. Debe usar contadores reales de intentos, errores y eventos completados. En espera, el tiempo no se juzga y los reintentos no desaparecen al llegar al final. El catálogo no inventa puntuaciones ni impone desbloqueos.

## Validación y alcance

Ejecutado sobre los diez archivos reales:

```bash
node scripts/generate-learning-scores.mjs
npm test -- src/features/learning/domain/learning-songs.test.ts
npx eslint src/features/learning/domain/learning-songs.ts src/features/learning/domain/learning-songs.test.ts scripts/generate-learning-scores.mjs --max-warnings=0
python3 scripts/validate-learning-xsd.py /tmp/piano-musicxml-schema
```

- **14 pruebas automáticas aprobadas**: diez cargas del parser sin advertencias; IDs; ambas claves; duración de cada voz, incluidos silencios y acordes; objetivos por mano; correspondencia de cada objetivo con su nota y altura; anacrusa, cierre y ligadura; duraciones aproximadas; límites de fragmentos; restricciones iniciales y motivos reconocibles.
- **Diez archivos válidos contra XSD oficial MusicXML 4.0**, con `lxml` y los archivos `musicxml.xsd`, `xml.xsd`, `xlink.xsd` de la [etiqueta v4.0 de W3C](https://github.com/w3c/musicxml/tree/v4.0/schema), descargados solo para validación a `/tmp/piano-musicxml-schema`. El validador resuelve las importaciones de esquema localmente y no permite acceso de red ni entidades externas. Para repetirlo después de limpiar `/tmp`, proporcionar una copia local de esos tres esquemas.
- **Revisión musical estructural:** frases, forma, cadencias, extensión, acordes, alteraciones y asignación de manos revisadas contra el contenido escrito, con las simplificaciones descritas arriba. La validez XML por sí sola no acredita la calidad musical.
- **Navegador con OSMD real:** la prueba `all ten local MusicXML files render offline from the internet and remain unique after reload/theme changes` de `e2e/redesign.spec.ts` abre los diez archivos, comprueba SVG y correspondencias visibles, bloquea peticiones externas y verifica diez IDs únicos tras tema y recarga. La ejecución de integración del rediseño pasó; sus capturas y el resto de resultados se documentan en el informe general.
- **Alcance auditivo:** no se afirma una escucha humana ni prueba física en NUX. La previsualización del navegador y las comprobaciones OSMD deben constar en el informe de integración visual del rediseño. La comodidad física final se verifica con el usuario.
