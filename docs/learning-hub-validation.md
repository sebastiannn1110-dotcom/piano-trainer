# Aprender y Biblioteca: recorrido de 100 piezas

## Implementación

La interfaz utiliza los 100 metadatos del catálogo y presenta veinte tarjetas por página. No carga cien instancias de OSMD ni inserta copias del catálogo en IndexedDB. Los planes detallados sólo se montan al abrirlos. La paginación responde a un problema medido: montar todas las tarjetas y sus planes hizo fallar ocho pruebas por superar su límite de cinco segundos; se redujo el trabajo de renderizado sin aumentar ese límite.

Las dos áreas permiten combinar búsqueda por título, autor, técnica o ID estable; nivel del recorrido; técnica; mano para practicar; avance y favoritas. Buscar ignora acentos. «Restablecer filtros» vuelve a toda la ruta. Las categorías personales, las copias de seguridad y la ficha de Mia & Sebastian’s Theme conservan sus funciones existentes. La interfaz distingue pendiente de importar, pendiente de revisar y notas disponibles; no declara lista una ficha sin partitura revisada.

«Continuar donde iba» usa el último checkpoint, su mano, tempo y posición. «Repasar el fragmento actual» abre el fragmento guardado, o hasta cuatro compases desde la posición actual. «Siguiente pieza sugerida» ofrece una razón pedagógica del catálogo y permanece disponible sin exigir nota de aprobación. Esta sugerencia sólo aparece tras iniciar una pieza, para no repetir la primera canción en una cuenta sin historial. Los errores de la sesión no se atribuyen a un compás concreto si no existe esa evidencia.

El tiempo de sesión es ajustable entre cinco y sesenta minutos y se conserva. Su distribución de escuchar/localizar, practicar por manos y pasada final suma el tiempo elegido; quince–veinte minutos siguen siendo una propuesta. No se promete dominar una canción en una fecha. Una pasada completa de un fragmento se identifica como fragmento y no se contabiliza como pieza completa en los filtros. Las recomendaciones de velocidad distinguen el modo de espera de una evaluación temporal.

## Comprobaciones reales

- **12/12 pruebas unitarias UI**, última ejecución 6,78 s: catálogo accesible por las cinco páginas, filtros combinados, favoritas sin cerrar el plan, mano/fragmento enviados al controlador, progreso parcial honesto, continuidad, siguiente sugerencia, sesión ajustable e importación/revisión del objetivo personal.
- **4/4 pruebas Playwright** contra el servidor de desarrollo real: Aprender y Biblioteca a 1280×720 y 390×844, en claro y oscuro. Cada prueba comprueba las veinte tarjetas iniciales, búsqueda única por ID, geometría de los filtros y Axe WCAG2 A/AA en ambos temas.
- **8/8 combinaciones de captura y geometría**, sin errores de consola/página, sin desbordamiento horizontal ni controles de filtros fuera de la pantalla. Los informes y dieciséis capturas iniciales/de filtros están en [learning-hub-evidence](learning-hub-evidence/geometry-and-accessibility.json).
- Axe detectó inicialmente tres textos secundarios con contraste **4,48:1** en el panel morado claro de Aprender. Se ajustó sólo ese texto; la repetición de las ocho combinaciones terminó **sin infracciones**. Los botones principales mantienen contraste en ambos temas.
- ESLint focalizado aprobado. La ejecución global de producción se documenta en el informe de integración, no se deduce de estas pruebas de desarrollo.

Capturas revisadas visualmente: [Aprender portátil claro](learning-hub-evidence/aprender-1280-light.png), [Aprender portátil oscuro](learning-hub-evidence/aprender-1280-dark.png), [Biblioteca móvil y filtros oscuros](learning-hub-evidence/biblioteca-filtros-390-dark.png).

Para repetir las regresiones con los scripts reales del repositorio:

```bash
npx vitest run src/features/learning/ui/learning-hub.test.tsx --maxWorkers=1
npm run test:e2e:run -- e2e/learning-hub-accessibility.spec.ts --workers=1
```

El segundo comando utiliza la configuración de producción del proyecto y presupone su build según esa configuración. Durante esta tarea se ejecutó el mismo archivo E2E con una configuración temporal que apuntaba al servidor de desarrollo ya activo en el puerto 3000, sin iniciar un servidor duplicado.

La revisión musical y las licencias del contenido se documentan separadamente en `catalog100-repertoire.md`; la accesibilidad de una tarjeta no acredita la corrección musical de su partitura. No se han probado físicamente cien piezas en el NUX ni realizado una revisión humana al oído de toda la colección.
