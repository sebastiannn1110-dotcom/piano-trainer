# Práctica con micrófono y MIDI

La misma sesión admite dos fuentes. `Piano MIDI` conserva los mensajes del instrumento, canales, velocidad de ataque, liberaciones y pedal. `Micrófono` estima alturas y ataques de audio en este navegador. No es una transcripción de archivo ni necesita el servicio Python.

## Uso

1. Abre una canción y elige mano y Partitura o una de las cascadas.
2. En **Entrada musical**, elige **Micrófono** y pulsa **Activar micrófono**. El navegador solicita permiso de audio, nunca de cámara. Seleccionar o restaurar la preferencia no inicia captura.
3. Guarda silencio unos dos segundos. Cuando se indique, toca **Do4, Re4 y Mi4**, por separado y mantenidas un momento. Comprueba el nivel; si satura, baja el volumen o aleja el dispositivo.
4. Cierra los ajustes y pulsa **Continuar**. La evaluación acústica utiliza **Espera**. Una detección dudosa queda neutral. Una nota fiable equivocada aparece roja; el objetivo no avanza. El acorde se completa con los ataques reconocidos, no con notas que la partitura sugiera.
5. **Pausar** conserva la captura y permite ver notas estimadas. **Detener micrófono** cierra tracks, nodos y Worker. Al volver a MIDI se cierra la captura sin cerrar el puerto MIDI.
6. **Girar 180°** gira la aplicación completa; **Volver a posición normal** restaura la lectura. Ambas acciones conservan la sesión y los acordes parciales.

El piano tiene que sonar por sus altavoces o ser acústico. Si su sonido sale solo por auriculares, el micrófono del dispositivo no puede oírlo. Para audio de la aplicación, los auriculares ayudan a evitar retorno. Escuchar ejemplos o la otra mano pausa la evaluación acústica; no se promete cancelación perfecta de eco.

## Qué representan los resultados

El marcador **≈** identifica detección acústica. No equivale a tecla físicamente pulsada. No se inventan velocity, pedal ni Note Off. Las voces de un mismo ataque acústico comparten identidad aunque el detector las confirme en frames distintos: nunca completan dos objetivos consecutivos. Una voz extra tardía se registra contra su objetivo anterior, con aviso y tecla roja; no se inventa una nota escrita ni se altera el acorde actual. La precisión de notas incluye estimaciones y se identifica así en el historial; una sesión que mezcle ambas entradas se etiqueta como mixta. Las copias conservan ese origen y siguen admitiendo el progreso antiguo.

Ritmo continúa disponible con MIDI. Si se cambia a micrófono durante Ritmo, el transporte queda pausado en su posición; se ofrece cambiar explícitamente a Espera. No hay puntuación de tiempo, dinámica, pedal ni duración física con micrófono. El acorde mantiene su ventana musical de 800 ms según el ataque estimado. Se da hasta un segundo adicional a la entrega del detector antes de limpiar el objetivo parcial; esa espera no admite ataques capturados fuera de los 800 ms ni añade una puntuación rítmica. El reloj de audio se relaciona con performance.now después de reanudar el contexto para los ataques, pero la latencia física del micrófono sigue siendo desconocida.

El detector admite MIDI48–84 (Do3–Do6), con evidencia concreta y límites por grabación en `LIVE-PITCH-ENGINE.md`; ese intervalo no es una garantía de igual calidad en todas las teclas/dispositivos. Fuera del registro se indica usar MIDI. Acordes muy suaves, octavas simultáneas y voces con volúmenes muy diferentes pueden ser ambiguos. No se presenta como equivalente a la precisión de un cable MIDI.

## Privacidad y ciclo de vida

- AudioWorklet captura PCM mono según frecuencia y bloques reales; Worker procesa buffers acotados. No hay monitorización por altavoces, almacenamiento de audio, subida ni servicios/modelos remotos.
- Los recursos versionados `/audio/*` se sirven desde el mismo origen y pasan el acceso privado existente. `Permissions-Policy` permite micrófono propio, conserva MIDI y bloquea cámara. No se añadió una CSP permisiva ni aislamiento entre orígenes.
- Los permisos requieren gesto explícito y HTTPS válido o localhost. En iPad, una dirección HTTP de la red doméstica no equivale a localhost; usa HTTPS válido. No desactives protecciones del navegador.
- Ocultar pestaña, perder track o interrumpirse AudioContext detiene la captura y pausa la evaluación. Requiere activación explícita al volver. No se reconstruyen intentos de un tramo de audio perdido.
- Cambiar entrada limpia el acorde pendiente sin penalizarlo y conserva resultados confirmados. Cambiar representación o giro conserva incluso el acorde parcial.

## Diagnóstico

En Ajustes de práctica abre los controles del micrófono: calibración, sensibilidad, nivel, procesamiento efectivo aplicado por el navegador y **Ver diagnóstico de captura**. Los tiempos de ventana, Worker y entrega no son la latencia física total. Una interrupción por sobrecarga pide reactivar: no acepta una cola atrasada para producir aciertos después.

La versión gratuita `Dockerfile.web` / `PIANO_SERVER_PROFILE=web-only` usa el mismo procesamiento en el cliente y no necesita Python, FFmpeg, Audiveris ni disco. No se han creado servicios ni cambiado facturación.

## Prueba física pendiente para el usuario

En portátil, Android o iPad real con HTTPS:

1. Activa el micrófono sin MIDI, toca el piano por altavoces y calibra con Do4–Re4–Mi4.
2. Abre **Ejercicio de prueba — Do Re Mi**: cuando espere Do, toca Re; debe marcar error y esperar. Toca Do, después Re y Mi; debe avanzar.
3. Repite Do–Do sin esperar silencio completo. Mantén una nota: la cola no debe generar más intentos.
4. Abre **Ejercicio de prueba — Do Mi Sol**. Toca Do y después Mi–Sol para completar el acorde. Prueba la tríada junta y sus inversiones en ejercicios adecuados.
5. Repite con pedal. Comprueba las colas y que no se represente un pedal MIDI inventado.
6. Escucha el ejemplo: no debe sumar intentos del programa. Detén el ejemplo, espera que se apague su resonancia y continúa.
7. Prueba cada mano, ambas, partitura y las tres cascadas. Gira, abre ajustes, arrastra y desplaza; vuelve a posición normal.
8. Cambia de pestaña y vuelve: debe pedir reactivar captura. Cambia a MIDI y confirma que la canción y resultados siguen presentes.

Los tests de navegador usan PCM autorizado con un dispositivo de captura simulado, AudioWorklet/Worker reales y MIDI simulado. Un viewport móvil no valida Safari de un iPad físico ni los micrófonos, altavoces o acústica del NUX.

## Fuentes de la plataforma

- [Captura y permisos getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
- [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet).
- [Permissions-Policy: microphone](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/microphone).
- [Estados de AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state).

Resultados reproducibles y comandos de esta versión: `LIVE-INPUT-VALIDATION.md`. Giro y geometría: `ORIENTATION-180.md`.
