# Decisiones de implementación

- 2026-10-18: continuar la arquitectura por features y evaluadores puros; conservar versiones/lockfile y Strict Mode. La misión vigente sustituye límites históricos de fase.
- Regresiones automatizadas aisladas en puertos 3100/3200 y perfiles desechables de Playwright; nunca usar datos personales como fixture.
- El feedback visual no puede bloquear procesamiento musical. Cambiar las expectativas antiguas de avance diferido exige tests de ataques rápidos y deduplicación, manteniendo duración visible del verde.
- El estado inicial de esta misión se compara con `128478f`. Las cifras históricas se etiquetan como históricas hasta repetir pruebas.
- OMR se implementará con motor local real; no reemplazar reconocimiento con fixture. Audiveris/Java no aparecen en PATH en la inspección inicial.
