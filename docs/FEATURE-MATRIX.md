# Matriz de funcionalidades

Estados: NOT_STARTED, IN_PROGRESS, IMPLEMENTED_UNVERIFIED, AUTOMATED_PASS, MANUAL_PENDING, MANUAL_PASS, BLOCKED. La evidencia histórica se conserva en PHASE-*.md pero no sustituye la ejecución actual. Una fila amplia no se aprueba mientras tenga aceptación pendiente.

| ID | Requisito y aceptación observable | Implementación / prueba | Estado |
|---|---|---|---|
| H0.1 | Apertura MIDI explícita, listener único, operaciones obsoletas, reconexión, olvidar y ambigüedad | midi-controller, web-midi-gateway; tests unidad/e2e existentes | IMPLEMENTED_UNVERIFIED |
| H0.2 | Strict Mode setup-cleanup-setup, vacío, cancelación y selección reciente | score-session, score-load-lifecycle, e2e-dev | IMPLEMENTED_UNVERIFIED |
| H0.3 | Re incorrecta roja tras soltar, mensaje, sin avance; Do verde; negras/temas/vistas/timers | practice-controller, teclado, CSS; ampliar navegador y evidencia visual | IN_PROGRESS |
| H0.4 | Ataques rápidos, repetidos y canales no se pierden durante verde | practice-controller bloquea 180 ms en baseline; nueva regresión pendiente | IN_PROGRESS |
| H0.5 | Auditar Ritmo, duración, metrónomo y velocidad existentes | rhythm-controller/evaluator/timeline/clock; tests existentes | IMPLEMENTED_UNVERIFIED |
| H1.1 | Tiempo racional, altura escrita/MIDI, duración individual, voces/staves/origen | dominio score y parser; falta versión/ocurrencia explícita | IN_PROGRESS |
| H1.2 | MusicXML: silencios, acordes, alteraciones, armadura, compás/tempo, anacrusa, puntillos, ties/slurs, tresillos | parser y fixtures; ampliar casos reales | IN_PROGRESS |
| H1.3 | Repeticiones/finales deterministas; bloquear construcciones no interpretables | baseline advierte pero no expande repeats | NOT_STARTED |
| H1.4 | MXL: contenedor declarado, límites ZIP y rutas | importador y tests por crear | NOT_STARTED |
| H1.5 | MIDI: pistas/canales/ataques/off/velocity/pedal/tempo originales | importador por crear | NOT_STARTED |
| H1.6 | MIDI: selección pistas, manos, cuantización, conversión editable y original conservado | revisión por crear | NOT_STARTED |
| H2.1 | Aprendizaje espera, errores sin avance, identidad de ataque por dispositivo/canal/nota | evaluador existente; ampliar identidad | IN_PROGRESS |
| H2.2 | Acordes Progresivo/Juntas, ventana editable, sin notas soltadas ni pedal antiguo | baseline sólo ventana de 800 ms | NOT_STARTED |
| H2.3 | Ritmo e Interpretación con ayudas reducidas y análisis final | Ritmo existente; Interpretación pendiente | IN_PROGRESS |
| H2.4 | Reloj monotónico, Web Audio sincronizado, volumen/acento/entrada/velocidad/pulso compuesto | base existente; auditar compuesto y transformaciones | IN_PROGRESS |
| H2.5 | Asociación determinista, tolerancia separada, omisión única, repetidas/acordes/fronteras | rhythm-evaluator y pruebas | IMPLEMENTED_UNVERIFIED |
| H2.6 | Duración física/sostenida inferida, políticas de pedal, ties, final acotado | tracker existente; política de pedal configurable pendiente | IN_PROGRESS |
| H2.7 | Velocity registrada; dinámica opcional con referencia/calibración o No evaluada | captura existe; objetivo/calibración pendientes | NOT_STARTED |
| H2.8 | Sección inclusiva, guardado, vueltas finitas/infinitas/objetivo y tentativa única | por crear | NOT_STARTED |
| H2.9 | Adaptación configurable por precisión, vueltas y aumento | por crear | NOT_STARTED |
| H2.10 | Pausa/desconexión/foco/suspensión/audio no generan errores artificiales | pausa/desconexión existen; completar interrupciones | IN_PROGRESS |
| H3.1 | Tres vistas; notas cayendo alineadas y temporizadas desde dominio | dos vistas existentes | IN_PROGRESS |
| H3.2 | Zoom, compás, pantalla completa, scroll selectivo, foco manos sin recargar por ataque | base existente; pantalla completa pendiente | IN_PROGRESS |
| H3.3 | Español, octava, Do central, texto/símbolos, reducción movimiento y accesibilidad | base existente; auditar todas las vistas | IN_PROGRESS |
| H4.1 | Inicio Buscar canciones, importar/escanear/recientes/continuar | por crear | NOT_STARTED |
| H4.2 | Biblioteca local: búsqueda y categorías Todas/Aprendiendo/Dominadas/Favoritas/Recientes | por crear | NOT_STARTED |
| H4.3 | Metadatos, formato/versiones, dificultad, últimas/mejores prácticas y secciones | por crear | NOT_STARTED |
| H4.4 | Búsqueda externa honesta; recursos originales/licencias/procedencia | ejercicios originales existen; completar catálogo y referencias | IN_PROGRESS |
| H4.5 | Repositorios para originales/versiones/sesiones/errores/ajustes/digitaciones/grabaciones | IndexedDB sólo ajustes en baseline | IN_PROGRESS |
| H4.6 | Migraciones/cuota/persistencia solicitada y resultado observado | ajustes existentes; ampliar tests | IN_PROGRESS |
| H4.7 | Backup completo, manifiesto/schema/integridad/conflictos; corrupción no borra datos | por crear | NOT_STARTED |
| H4.8 | Métricas/versiones/fórmulas, no evaluado, cobertura vs final, evolución/rachas/logros locales | métricas en memoria; resto pendiente | IN_PROGRESS |
| H5.1 | PDF/JPG/JPEG/PNG multipágina, ordenar/rotar/previsualizar | por crear | NOT_STARTED |
| H5.2 | Audiveris verificado, OMR real, instalación reproducible si falta motor | command -v no encuentra audiveris ni java; investigar instalación local | BLOCKED |
| H5.3 | Cola fuera de UI, progreso/cancelación/límites/errores | por crear | NOT_STARTED |
| H5.4 | Revisión lado a lado; editar altura/alteración/duración/silencio/voz/staff/mano/dedo | por crear | NOT_STARTED |
| H5.5 | Insertar/eliminar/deshacer/rehacer, versión, validación y sincronización dominio/timeline/OSMD | por crear | NOT_STARTED |
| H6.1 | Referencia/acompañamiento/grabación, pistas/mute/volumen | por crear | NOT_STARTED |
| H6.2 | Sonido PC local licenciado, salida MIDI o Ambos explícito; sin eco/atascos | sólo metrónomo en baseline | NOT_STARTED |
| H6.3 | Grabar/exportar/reproducir/comparar MIDI completo asociado a sesión | por crear | NOT_STARTED |
| H6.4 | Captura audio: permiso, entrada, nivel, formato soportado, asociación | por crear; entrada física MANUAL_PENDING | NOT_STARTED |
| H7.1 | Escalas/acordes/arpegios/técnica, dificultad/tonalidad/rango/manos | ejercicios estáticos; generadores pendientes | NOT_STARTED |
| H7.2 | Lectura nueva, memoria gradual, exámenes personales | por crear | NOT_STARTED |
| H7.3 | Digitación original/editable y sugerida distinguida; no detectar dedo por MIDI | por crear | NOT_STARTED |
| H7.4 | Reconocer acordes ambiguos, teoría local y recomendaciones transparentes | por crear | NOT_STARTED |
| H7.5 | Aprender/borrar controles MIDI, comandos exclusivos y atajos seguros | por crear | NOT_STARTED |
| H8.1 | Validación contenido/tamaño/XML/ZIP/rutas/corrupción; sin concatenación de comandos OMR | XML existente; ampliar otros formatos y endpoints | IN_PROGRESS |
| H8.2 | Loopback, origen/host, privacidad, práctica offline y puerto estable | tests loopback; lanzador pendiente | IN_PROGRESS |
| H8.3 | Arranque diario compilado Ubuntu/Windows, dependencias/puerto/procesos propios | por crear; ejecución Windows no disponible | NOT_STARTED |
| H8.4 | Rendimiento pieza larga/carga MIDI, sesiones largas sin fugas, regresión dev/prod | base tests existente; perf/soak pendiente | IN_PROGRESS |
| H8.5 | Recorrido completo, backup en almacenamiento de prueba y OMR real | pendiente de integración | NOT_STARTED |
| H8.6 | Validación física NUX, audio real y Windows | historial fases 1–4 preservado; nuevo alcance no validado físicamente | MANUAL_PENDING |

Auditoría viva: actualizar fila, evidencia y estado tras cada aceptación. Ninguna fila pendiente se elimina para declarar completado el producto.
