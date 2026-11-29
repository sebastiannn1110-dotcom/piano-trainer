# Práctica, silencios, progreso y profesor — 28 de noviembre de 2026

Implementación local sobre `review/practice-100-20261126`, base `1565156`. No se ha publicado en GitHub ni desplegado en Render. Las pruebas usan bases IndexedDB aisladas, MIDI simulado y respuestas de IA controladas. No se han usado credenciales ni consultas de OpenAI de pago.

## Diagnóstico y seguimiento

La regresión `e2e/practice-follow-regression.spec.ts` reproduce 44 avances MIDI sobre 32 compases dibujados por OSMD real. Antes de la corrección, un clic en la partitura desactivaba el seguimiento desde `pointerdown`, incluso sin arrastrar: el objetivo avanzaba y `scrollLeft` quedaba en cero. La misma prueba pasó después de exigir un desplazamiento de más de 5 px para considerar exploración manual. Comprueba tanto el desplazamiento superior a 300 px como el rectángulo del cursor dentro del contenedor.

OSMD 2.1.2 conserva `followCursor: false`: el seguidor de la aplicación es el único responsable del scroll. Recibe la posición musical del transporte, trabaja en coordenadas del contenedor, respeta el giro, zoom y movimiento reducido, y no calcula tiempo desde píxeles. Un gesto manual suspende el seguimiento; «Seguir práctica» y Reanudar lo recuperan. «Recuperar seguimiento al siguiente avance» es opcional. Volver desde una cascada utiliza la posición vigente.

## Reglas musicales y ciclo de intento

- Los silencios proceden de MusicXML, con identidad, tiempo racional, duración, parte, voz, pentagrama y compás. Un hueco entre ataques o una nota larga no se convierte en silencio. Se conserva el alcance del parser existente.
- Se evalúan silencios **totales escritos de las partes seleccionadas**, usando teclas MIDI físicas. Los silencios parciales de voces/manos siguen siendo guía; no se deduce la mano física de una altura MIDI ni se bloquea la voz que toca. Los intervalos demasiado cortos para su margen quedan sin evaluar.
- La política `rests-v1` usa 80 ms de tolerancia por extremo, configurable entre 0 y 250 ms. El núcleo es semiabierto: incluye su inicio y excluye su final. Una tecla mantenida produce un evento de duración; los frames no multiplican infracciones. Los timestamps de captura ordenan las pulsaciones y liberaciones.
- En Espera se respeta primero la duración escrita de la nota anterior. El tiempo local recorre después el silencio. Una interrupción exige soltar las teclas y completar de nuevo el intervalo; el fallo original permanece registrado. Un ataque anticipado no se reserva para el siguiente objetivo.
- En Ritmo el reloj continúa y la infracción queda registrada sin desplazar la pieza. Pausar congela el tiempo musical y reconcilia las teclas al reanudar. La guía incluye silencios iniciales, consecutivos, completos y finales; una partitura solo de silencios puede recorrer su duración.
- Sustain no equivale a tecla pulsada. Sin indicación inequívoca, la resonancia del pedal no se penaliza como incumplimiento del silencio. El micrófono conserva la guía, pero no acredita silencio acústico, liberación ni pedal. «Respetar silencios» desactivado produce datos no evaluados, nunca un 100 % ficticio.
- La preparación predeterminada es de 3 **segundos**, con 0, 3, 5, 10 o 1–60 personalizados. Se puede cancelar; doble clic, cambios de configuración, desconexión, pestaña oculta y desmontaje invalidan el inicio pendiente. Las teclas reaccionan antes de empezar sin puntuar ni guardar ataques para después.
- Empezar crea un intento después de la preparación. Pausar y Reanudar conservan su identidad; Finalizar guarda una pasada parcial; reiniciar conserva la anterior. «Práctica activa» incluye esperas y silencios y excluye preparación, pausas y pestaña oculta. No mide tiempo de contacto físico con las teclas.
- Contador visual y metrónomo son independientes. El metrónomo usa el transporte musical existente; en Espera acompaña los tramos temporales, sin imponer un tiempo límite para tocar el siguiente ataque. Con micrófono se deshabilitan los clics y se ofrece la guía visual para evitar contaminación acústica.

La entrega ordinaria de silencios se asienta durante 120 ms. En Espera se conserva además un archivo acotado de cuatro intervalos recientes durante 1,5 s para corregir por timestamp las entregas tardías del mismo recorrido. Las revisiones sustituyen el resultado anterior. Reiniciar o cambiar la pieza invalida ese transporte: un evento anterior nunca puntúa en la nueva pieza. Los informes de IA conservan su instantánea inmutable. No se infieren mediciones pendientes al abandonar o recargar.

## Historial, Progreso y chat

Los resúmenes históricos y los informes guardados ya no se recortan a 100. Solo se compacta el detalle antiguo. Las escrituras se agrupan y usan identificadores/revisiones estables. La importación se valida antes de escribir y conserva los datos previos. La copia incluye preparación, política de silencios, resúmenes, feedback y estados de lectura. Los errores de almacenamiento se muestran y se ofrece exportar desde Ajustes; no se borra información para resolverlos.

Progreso está junto a Biblioteca. Permite canción, mano, entrada, modo y periodos de 7/30/90 días, todo el historial o fechas inclusivas. Agrupa días en la zona horaria local. Notas, ritmo y duración usan sus numeradores/denominadores y excluyen muestras desconocidas; las métricas antiguas siguen visibles sin inventar denominadores. Las comparaciones directas exigen pasadas completas de la misma versión, mano, fuente, modo, tempo, fragmento y política. La tabla ofrece la alternativa textual de la gráfica.

El profesor tiene un botón circular con estado accesible de mensajes no leídos. Cada resumen local y respuesta real tiene identidad propia. El punto se retira al mostrar el contenido correspondiente; importar mensajes antiguos no los vuelve a anunciar. Abrir el panel conserva la práctica. «Resumen local» identifica el texto determinista.

Las preguntas rápidas solo rellenan la pregunta. **Enviar al profesor IA** es la única autorización para consultar. La aplicación no consulta al terminar, abrir el chat, cambiar colores, conectar MIDI o visitar Progreso. Se reutiliza el SDK de servidor con autenticación, límites, validación estricta, deduplicación y sin reintentos automáticos. El contexto incluye hasta tres intentos, evidencias seleccionadas y agregados de la misma canción con periodo/cobertura; nunca audio, vídeo ni MusicXML completo. La clave permanece en servidor. Sin clave siguen funcionando práctica, Progreso, colores y resúmenes locales.

## Evidencia visual

| Vista | Portátil 1366 × 768 | iPad vertical 768 × 1024 | iPad horizontal 1024 × 768, oscuro, 180° |
| --- | --- | --- | --- |
| Práctica | [Captura](practice-evidence/laptop-practice.png) | [Captura](practice-evidence/ipad-portrait-practice.png) | [Captura](practice-evidence/ipad-landscape-practice.png) |
| Progreso | [Captura](practice-evidence/laptop-progress.png) | [Captura](practice-evidence/ipad-portrait-progress.png) | [Captura](practice-evidence/ipad-landscape-progress.png) |
| Chat | [Captura](practice-evidence/laptop-chat.png) | [Captura](practice-evidence/ipad-portrait-chat.png) | [Captura](practice-evidence/ipad-landscape-chat.png) |

También se guardan 1280 × 720 oscuro, móvil 390 × 844 y la [regresión de partitura larga](practice-evidence/follow-laptop.png). Son navegadores simulados, no dispositivos físicos.

## Prueba física pendiente

1. Conecta el NUX NPK-10 encendido por USB de datos. Autoriza MIDI y selecciona `Digital Piano / DREAM S.A.S.`. Deja el micrófono apagado. Antes de Empezar comprueba que las teclas se iluminan sin sumar resultados.
2. Abre Do–Re–Mi. Empieza con 3 segundos; toca durante la preparación y mantén una tecla hasta «¡Ya!»: no debe convertirse en un ataque nuevo. Suelta y vuelve a pulsar Do–Re–Mi en el registro mostrado. Prueba cancelar y empezar otra vez.
3. Abre el ejercicio con silencios o Do–Mi–Sol, que termina con un silencio escrito. Suelta las teclas antes de ese silencio: debe completar su duración. Repite manteniéndolas: debe señalar el fallo y esperar una recuperación completa en Espera.
4. Repite con sustain: pulsa el pedal, toca y libera la tecla antes del silencio. La resonancia no debe contar como tecla física mantenida; una nueva pulsación durante el silencio sí es una infracción. En Ritmo el transporte debe continuar pese al fallo.
5. Usa una canción larga hasta superar varios anchos de pantalla. Comprueba que el teclado permanece fijo y el objetivo visible. Arrastra para explorar, pulsa Seguir práctica y cambia entre partitura, las tres cascadas y giro de 180°. Pausa, suelta teclas y reanuda.
6. Finaliza una pasada parcial y revisa el resumen local, el punto rojo y Progreso. Repite y comprueba que aumentó un intento. Exporta una copia, impórtala y verifica que no duplica acumulados ni genera consultas IA.
7. Prueba por separado el micrófono experimental con Do–Re–Mi, poco ruido y sin metrónomo. Verifica guía y ausencia de falsas métricas de silencios/liberación. Una consulta real al profesor queda pendiente y debe realizarse solo con el envío explícito y una clave configurada por el usuario.

## Verificación reproducible

No se debe interpretar una ejecución focal como la suite completa de navegador. Comandos y resultados observados:

| Comprobación | Resultado |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build` | Aprobados. Compilación de producción y tipos de las pruebas incluidos. |
| Suite completa Windows, dos workers | 1.038 aprobadas, dos omitidas POSIX y dos timeouts de 5 s en `MidiWorkspace`. Las nueve pruebas del módulo pasaron aisladas, sin cambiar aserciones (43,58 s). |
| Suite completa Linux, dos workers y timeout por prueba de 15 s | **1.043 aprobadas, cero fallidas y cero omitidas**, incluyendo las dos POSIX. Etapa de desarrollo aislada de Dockerfile.web; Python instalado únicamente dentro de ese contenedor temporal para la fixture de Audiveris, nunca en la imagen web. |
| Ciclo, historial y workspace, ejecución focal | 49 aprobadas. |
| Copia nueva idempotente, preparación y metrónomo, ejecución focal posterior | 20 aprobadas. Incluye preparación personalizada y conservación de estados de lectura sin notificaciones importadas. |
| Últimos detalles de evidencia e inicio | 38 pruebas focales de historial y ciclo de práctica aprobadas; build, lint y typecheck repetidos y aprobados. |
| `npm run test:microphone:engine` | 9 aprobadas. |
| Producción: feedback | Las ocho pruebas pasaron tras actualizar la navegación explícita de la interfaz; respuestas simuladas, cero llamadas automáticas y doble envío deduplicado. |
| Producción: regresiones conservadas | Seis aprobadas: tres cascadas, paleta persistida, Re verde con error en ambos temas, sustain, seguidor Ritmo con silencios/180°/resize/exploración y copia entre dos orígenes. |
| Producción: matriz final y opciones independientes | Seis aprobadas: cinco resoluciones y las ocho combinaciones de preparación, contador y metrónomo. |
| `next dev` / Strict Mode | Siete aprobadas inicialmente; el selector antiguo de la nueva prueba Ritmo falló. Tras corregirlo, las dos pruebas focales (Ritmo y ocho combinaciones) pasaron. No se presenta como una ejecución completa de todos los archivos `e2e-dev`. |
| Regresión del fallo original | Falló antes de corregir `pointerdown`; pasa con OSMD real en producción y Strict Mode, comprobando geometría. |
| Dockerfile.web | Imagen construida; smoke final: **13 comprobaciones aprobadas**, 0,1 CPU / 512 MiB, pico 98,7 MiB, 100 partituras, autenticación, XML/MXL, módulos Worker/AudioWorklet y ausencia de API IA. |
| Aplicación local final | `http://localhost:3000` devuelve 200; botón circular de al menos 44 × 44 px en las cinco resoluciones; configuración IA desactivada y cero POST automáticos. |

La imagen del smoke es `sha256:bbf2639afa0660b457b5e6f71b647b5cbcca2d1d4cb23c102591c16111010e3e`. Después se completaron tres detalles de presentación: mínimo táctil del chat de 44 px, aviso «¡Ya!» visible durante el arranque y etiquetas históricas que distinguen ataques indebidos, teclas mantenidas y duración de infracción. Se recompiló y se repitieron las comprobaciones focales pertinentes; no cambian el perfil, servidor ni dependencias. La normalización LF de MusicXML mediante `.gitattributes` evita que el checkout de Windows cambie los hashes musicales del catálogo; no cambió el contenido musical.

**Limitación encontrada en la comprobación acústica nativa de Windows:** la prueba real `getUserMedia → AudioWorklet → Worker` no aprobó todas sus aserciones. Una ejecución detectó dos bloques perdidos; otras interrumpieron la calibración al recibir bloques consecutivos con un salto temporal de 40 ms (sin pérdidas informadas por el worklet). El controlador rechazó el intervalo, como exige su protección, sin fabricar ataques. No se relajaron las aserciones ni se modificó el detector para ocultarlo. La suite del motor sí pasa; esto no acredita el micrófono físico ni una prueba de navegador acústico completamente aprobada.

Los informes detallados de ejecuciones y Docker quedan en `.local/` y en los logs locales ignorados por Git. Se conservaron las capturas regeneradas de regresiones además de la carpeta nueva de evidencia. No se borró IndexedDB del usuario. Las pruebas abren perfiles o bases temporales aislados.

## Estado local y publicación

Se deja un único servidor de uso local en `http://localhost:3000`, con la compilación de producción. Los puertos 3100 y 3200 se utilizan únicamente durante Playwright y se cierran al terminar. No se ha ejecutado `git push`, no hay un nuevo despliegue de Render ni cambios de facturación.

La práctica MIDI, el detector de micrófono del navegador, OSMD, XML/MXL, las cascadas y el historial no requieren motores externos. Esta copia de Windows no instala los motores opcionales de transcripción de audio ni Audiveris: el endpoint de salud del perfil local `full` informa 503 al no encontrar su servicio de audio. La página y las funciones de práctica responden normalmente. La imagen gratuita `web-only` validada informa salud correcta con su configuración autenticada. No se afirma haber validado conversión de audio/PDF local ni hardware físico; se conserva expresamente la limitación acústica descrita arriba.

Referencias contrastadas: [OSMD](https://opensheetmusicdisplay.github.io/classdoc/interfaces/IOSMDOptions.html), [silencios MusicXML](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/rest/), [voces](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/voice/), [duración](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/duration/), [visibilidad](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API). Se revisaron también las guías instaladas de Next.js 16.4.6 y el contrato de Structured Outputs del SDK OpenAI instalado.
