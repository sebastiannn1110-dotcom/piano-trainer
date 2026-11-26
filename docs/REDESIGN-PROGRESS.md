# Rediseño Piano Trainer — avance

25 noviembre 2026. Se preserva el árbol de trabajo previo (audio/transcripción, importación y controladores ya modificados). Servidor habitual detectado: http://127.0.0.1:3000, proceso npm run piano del usuario; no detener ni duplicar. Pruebas aisladas usan 3100 producción y 3200 desarrollo como antes.

Plan: auditoría y captura inicial; navegación Aprender/Biblioteca/Crear/Ajustes con propietario MIDI único; práctica limitada al viewport y OSMD horizontal; teclado compacto; diez MusicXML y catálogo; progreso aditivo y objetivo personal; pruebas navegador, regresión y documentación.

Responsabilidades: root navegación/persistencia/integración; score_follow adaptador OSMD/vista/seguimiento; keyboard_feedback teclado/feedback; curriculum partituras/catálogo/revisión musical.

Decisiones: conservar MusicXML originales; opciones de presentación OSMD 2.1.2; biblioteca de audio v2 intacta; catálogo incluido como assets (no insertar copias). Datos nuevos en registros independientes de settings, sin borrar IndexedDB. No publicar. Audio ejemplo solo salida Web Audio, nunca eventos del usuario.

Pendiente: implementación y validación. La La Land: no hay MusicXML de la obra en src/public; sí informes de intentos de adquisición previos (no equivalen a partitura aportada). Revisar biblioteca al abrir, ficha pendiente cuando falten notas validadas.

## Integración verificada

- Navegación y práctica integradas. Geometría inicial de navegador sin solapamiento en1366×768,1280×720,834×1112,390×844, ambos temas. Evidencia en `docs/redesign-evidence`.
- 14/14 pruebas nuevas navegador producción pasan: render diez XML sin red externa; objetivos/scroll largo; zoom/resize/manual; manos/rojo/pedal/ejemplo; repetición/persistencia; objetivo/importación/revisión con fixture sintética (no obra protegida).
- Diez XML pasan parser y XSD MusicXML4 oficial. Revisión musical documentada en LEARNING-REPERTOIRE.md.
- Se encontró `.local/audio-quality/youtube-practicable.musicxml`, transcripción automática anterior de un tutorial titulado LA LA LAND. No acredita origen autorizado ni revisión musical; se conserva y no se presenta como partitura aportada lista. La ficha personal busca también coincidencias en biblioteca previa sin asumir derechos.
- Nueva importación almacena XML convertido sin reemplazar fuente ni datos previos; al reabrir usa extensión MusicXML (aunque el original fuera PDF/MXL). La revisión de audio conserva editor y comparación; su área OSMD tiene altura propia.
- Pendiente regresión legacy desarrollo/producción completa y entrega. No detener servidor habitual usuario3000.

## Última revisión de integridad

- Guardado de progreso captura el estado en cada notificación, agrupa por mano/pasada y descarga pendientes al salir. No consulta un estado ya reiniciado al vencer el debounce. Se usa clave de documento cerrada en el efecto para no asociar otra canción.
- Aperturas asíncronas revalidan generación y documento tras leer IndexedDB. XML convertido se reabre como MusicXML, conservando nombre original en metadatos.
- Ejemplo sintetizado resuelve ligaduras por parte/pentagrama/voz/altura y requiere cadena abierta; unísonos en otras voces no se unen.4 tests específicos pasan.
- Control de acompañamiento contrario recuperado en opciones, salida libre sin inyectar MIDI; ejemplo pausa evaluación. No hay segundo reloj de práctica.
- Copias nuevas incluyen settings learning.v1; copia legacy se etiqueta transcripciones. Restauración valida todo y nunca reemplaza datos presentes.
- Regresión unitaria intermedia544/544; legacy navegador15 activos y2 StrictMode pasan. OMR real es una prueba opcional existente, no ejecutada todavía. Audio8 casos fixture en curso.

## Auditoría de cambios rápidos y reapertura

- Prueba nueva con MIDI simulado y cambio de mano en la misma tarea del navegador confirmó que se conserva la pasada derecha antes de los 180 ms del guardado. Detectó además un defecto real: en «Paseo de cinco notas», cambiar a izquierda durante su primer compás de silencio dejaba un cursor sin objetivo (`eventIndex = -1`). El guardado lo rechazaba y mostraba un error de almacenamiento engañoso.
- Corregido en ScoreSession: al cambiar de mano sin ataque en el compás actual, se elige el siguiente ataque de esa mano dentro del fragmento; si no queda uno posterior, se usa el último anterior del mismo fragmento. Una mano totalmente silenciosa conserva cero objetivos. Explorar un compás sin ataques ya no intenta guardar un índice negativo. Dos pruebas unitarias cubren el MusicXML real de la primera canción y los límites del fragmento; 20/20 pruebas de ScoreSession pasan y TypeScript comprueba sin errores.
- Las nuevas pruebas de reapertura pasan para metadatos originales PDF y MXL: utilizan el MusicXML que ya estaba convertido, recuperan mano derecha, Re5 y velocidad 75%, y comprueban que no se llama a OMR ni se modifica el nombre original. Son fixtures de datos guardados, no pruebas de reconocimiento óptico.
- `e2e/redesign.spec.ts` contiene ahora 17 casos. La nueva prueba de reinicio inmediato conserva sus exigencias de historial por mano y de ausencia de objetivos vacíos; queda pendiente repetirla sobre el siguiente build con la corrección y ejecutar la regresión final a cargo de root. No se rebajaron umbrales ni se desactivaron casos.

## Entrega completada

Regresión final del script real `npm run test:regression` aprobada: lint, TypeScript,555/555 unitarias, build,32/32 navegador producción y2/2 Strict Mode. La prueba OMR opcional se habilitó después y pasó1/1 con PDF real y Audiveris instalado. Audio final8/8 pasó. Los10 XML volvieron a validar contra XSD. Capturas finales de Aprender/objetivo obtenidas en3000 sin errores JS. Servidores de pruebas cerrados; se conserva servidor habitual del usuario3000. No hay trabajo de implementación pendiente; quedan la validación física NUX y escucha humana explícitamente descritas. Ver REDESIGN-VALIDATION.md para evidencia y límites finales.
