# Catálogo de 100 piezas: punto de recuperación

Copia activa: `piano-trainer`, historial saneado. El repositorio privado histórico `nux piano` no se modifica.

Estado del contenido: consolidado y listo para integración. Exactamente 100 IDs, 100 MusicXML y diez bloques de diez. Las diez partituras anteriores mantienen IDs y bytes; el orden pedagógico se almacena aparte. Se añadieron 90, con 21 composiciones originales y 79 melodías históricas/adaptaciones en el catálogo total.

Archivos principales:
- `scripts/catalog100-data.mjs`: noventa adiciones finales, melodías explícitas y fuentes; no depende de borradores de revisión.
- `scripts/catalog100-legacy.json`: metadatos conservados de las diez anteriores.
- `scripts/generate-learning-catalog.mjs`: genera adiciones y manifiesto sin escribir las diez antiguas.
- `src/features/learning/domain/learning-catalog.json`: fuente estática para la aplicación.
- `src/features/learning/domain/learning-songs.ts`: contrato, fragmentos y pasos; `order`, `block`, `level`, `techniques`, `newTechnique`, `hands`, `prerequisites` humanos y `progressionReason`.
- `docs/catalog100-repertoire.md`, `catalog100-sources.json`, `catalog100-metrics.json` y `catalog100-validation.md`: fichas, evidencia y alcance.

Verificación de esta iteración: 105/105 pruebas focalizadas, 100/100 esquemas MusicXML 4.0, diez originales idénticos a HEAD, ESLint focalizado aprobado. Todos los scores pasan comparación parser/timeline/preview por IDs, alturas, ataques, duraciones y manos, incluyendo ligaduras. Cien patrones rítmicos y cien de intervalos distintos; prueba de duplicados exactos normalizada por transposición e inversión. No se ha realizado escucha humana ni prueba física NUX.

El agente principal integra las pruebas OSMD/cascada en navegador, regresión, build, Docker y publicación. Sus resultados pertenecen a `docs/EXPANSION-100-VALIDATION.md`; este punto de recuperación no los presupone.
