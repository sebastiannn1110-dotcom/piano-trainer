# Piano Trainer: práctica y ruta de aprendizaje

## Uso local

Desde `/ruta/a/piano-trainer`:

```bash
npm run piano
```

Abre **http://127.0.0.1:3000**. Es el origen habitual detectado durante este trabajo. Si `npm run piano` ya está ejecutándose, reutiliza esa ventana; no arranques otro servidor. Cambiar a `localhost` o a otro puerto cambia la biblioteca del navegador. No se ha borrado IndexedDB.

Para servir una compilación optimizada, detén primero el servidor de desarrollo en su terminal:

```bash
npm run build
npm run piano -- --production
```

El script conserva el servicio local de audio si está instalado. Las diez piezas incluidas se sirven desde `public/scores/learning` y no necesitan audio, YouTube ni conexión externa. No se ha cambiado proveedor ni motor de transcripción.

## Recorrido

- **Aprender:** diez canciones abiertas desde el inicio, objetivos, pasos con mano/fragmento/velocidad, duración de sesión ajustable, última práctica y recomendación orientativa. Los niveles pertenecen a estos arreglos, no a una clasificación editorial.
- **Biblioteca:** ruta, partituras importadas, favoritas, en progreso y objetivos personales. Las transcripciones anteriores mantienen editor, audio, versiones, correcciones y exportaciones. Los ejercicios técnicos antiguos permanecen en su sección.
- **Crear partitura:** importador existente MusicXML/XML/MXL y reconocimiento local de PDF/imagen cuando esté disponible; audio/enlaces conservan adquisición, errores y diagnóstico. Guardar y revisar no marca automáticamente las notas como fiables.
- **Ajustes:** conexión MIDI, identificación del NUX, estado real de puerto/listener, pedal, eventos y teclado de diagnóstico. «Volver a la práctica» conserva la posición.

## Práctica

La pantalla ocupa la altura del navegador, con partitura y teclado en filas propias. Biblioteca y las demás áreas conservan desplazamiento normal. OSMD 2.1.2 muestra un sistema horizontal con ambos pentagramas; los saltos XML se tratan como presentación sin modificar el archivo original. La vista «Por sistemas» sigue disponible.

El cursor usa el objetivo del controlador existente; en Ritmo usa su posición temporal, incluidos silencios. No se crea otro reloj para el desplazamiento. Al explorar manualmente aparece «Seguir práctica». Zoom, resize, tema y reconstrucción restauran posición y notas. La preferencia de movimiento reducido se respeta.

El selector de manos filtra objetivos, notas esperadas y teclado. Conserva el ataque actual cuando corresponde; si la nueva mano está en silencio busca el siguiente ataque disponible del fragmento. Limpia parciales y temporizadores. Ambas claves permanecen visibles.

«Fragmento y opciones» permite escoger un tramo recomendado o sus límites por compás y repetirlo en Espera. **Ritmo evalúa la pieza completa**; el selector de fragmento se desactiva de forma explícita en ese modo. La velocidad afecta al reloj rítmico y a los ejemplos, y nunca introduce un plazo artificial en Espera.

El ejemplo utiliza el sintetizador de salida existente y pausa la evaluación. «Escuchar la otra mano» conserva acompañamiento libre desde la posición actual; no espera al intérprete y no inyecta eventos MIDI. Cambiar mano o velocidad detiene el sonido anterior. La síntesis es orientativa, no una grabación de piano acústico.

Los88 números MIDI siguen procesándose y las 88 teclas conservan su identidad. En pantallas pequeñas el registro se puede ajustar o recorrer. Se separan esperado, pulsado, sostenido, correcto e incorrecto; el error persiste al soltar la tecla. Las etiquetas principales usan solfeo y las esperadas respetan la escritura de la partitura.

## Datos y recuperación

Se conserva la base `piano-trainer`, versión 2, sin migración ni borrados. Los assets incluidos no se insertan en la biblioteca: IDs fijos y catálogo separado impiden duplicados o sobrescritura de ediciones personales.

Los registros nuevos usan `settings` bajo `learning.v1.*`: cada canción/mano tiene su checkpoint; cada pasada tiene identidad y un historial breve. Se guardan eventos y errores reales, precisión de ataques, velocidad, posición y rango. Los logros completos por mano se conservan aparte. Cambiar de mano o reiniciar antes del debounce no elimina la pasada anterior. Navegar manualmente no suma aciertos. Un porcentaje de fragmento se identifica como fragmento.

«Exportar mis partituras y progreso» y su restauración cubren estos registros; se valida XML, versiones y métricas antes de escribir. La restauración no reemplaza registros presentes. «Copia de transcripciones» sigue respaldando la tabla histórica de canciones y audio. Para trasladar todo, guarda ambas copias.

No se interpreta completar Espera como haber mantenido ritmo o duración. La recomendación de dos pasadas precisas antes de subir velocidad es orientativa y no bloquea canciones.

## Mia & Sebastian’s Theme

Ficha estable: `personal-mia-sebastian`, título **Mia & Sebastian’s Theme — Justin Hurwitz — La La Land**. Estado por defecto: **Pendiente de importar tu partitura**. La acción abre el importador existente y guarda el resultado en esa misma identidad; conserva versiones anteriores. El XML convertido se reabre como MusicXML aunque el archivo original fuera PDF o MXL. Antes de practicar como revisada se exige la acción explícita de revisión.

Se encontró una transcripción automática previa en `.local/audio-quality/youtube-practicable.musicxml`, procedente de un tutorial de YouTube. No demuestra procedencia adecuada ni revisión musical; se conserva sin convertirla en una edición fiable de la obra. La interfaz busca coincidencias en las transcripciones de cada navegador y permite revisarlas, sin atribuirles derechos ni equivalencia musical.

La [referencia editorial de Hal Leonard](https://www.halleonard.com/search/composer/223447/justin-hurwitz) distingue ediciones impresas y digitales. No se verificó una descarga MusicXML autorizada de la obra y no se compró ni descargó ninguna edición comercial. Completar la ruta inicial prepara habilidades generales, no garantiza dominar cualquier arreglo de esta pieza.

## Repertorio y alcance de la revisión

Consulta [LEARNING-REPERTOIRE.md](LEARNING-REPERTOIRE.md) para las diez canciones, fuentes, licencia de cada material, compases, posiciones, anacrusas, decisiones de arreglo y validación MusicXML.

Se validaron duraciones, manos, alturas, alteraciones, silencios y correspondencia de objetivos MIDI; todos los archivos se renderizan con OSMD real sin red externa. La previsualización y su separación de la evaluación se comprobaron por automatización. No hubo escucha humana ni interpretación física en el NUX durante esta sesión.

## Prueba breve con el NUX

1. En Ajustes, conecta el NUX NPK-10. Debe aparecer Digital Piano / DREAM S.A.S., puerto abierto y listener activo.
2. En Aprender, abre Paseo de cinco notas y elige Derecha. La primera nota es **Do4**.
3. Toca **Fa4** y suelta: debe quedar rojo brevemente y no avanzar. Toca **Do4**, **Re4**, **Mi4** siguiendo lo escrito.
4. Selecciona Izquierda: debe señalar su siguiente entrada. Prueba el pedal y suéltalo sin tocar: no debe avanzar.
5. Abre Fragmento y opciones, elige compases 1–2 y Repetir fragmento. Escucha el ejemplo y continúa la evaluación.
6. Regresa a Aprender, recarga y pulsa Continuar donde iba. Comprueba mano, compás y velocidad.

## Evidencia

Capturas y geometría reales: `docs/redesign-evidence/`. `before-1366.png` documenta la distribución inicial en estado sin selección de partitura; el teclado estaba por debajo de 1200px. Las capturas `practice-1366x768-*` y `practice-1280x720-*` corresponden a partituras reales en la nueva pantalla.

Los resultados definitivos y comandos de regresión se registran al terminar en `REDESIGN-VALIDATION.md`. Pruebas de navegador usan perfiles aislados, MIDI simulado y puertos de prueba 3100/3200/3300; no alteran la biblioteca del perfil personal en 3000.
