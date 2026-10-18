# Validación MIDI con el NUX NPK-10

## Estado

**Fase 1 validada con hardware real el 24 de agosto de 2026 para USB, ALSA, emisión MIDI y descubrimiento Web MIDI.**

La validación se realizó en Linux con un NUX NPK-10 físico y Chrome 151. Posteriormente, durante Fase 2, se descubrió que la aplicación publicaba «Piano conectado / Escuchando» sin comprobar que `MIDIInput.connection` fuera realmente `open`. Por tanto, la evidencia física anterior **no certifica el lifecycle operativo de la aplicación corregida**.

- **Phase 1 physical validation: PASS.**
- **Phase 2 physical validation after `open()` fix: PASS.**
- **Fases 3 y 4 core: physical/visual PASS.**
- **Hotfix visual de Fase 4: physical revalidation pending.**
- **Fase 5: automated PASS; physical validation pending.**

## Evidencia física registrada

| Capa | Evidencia observada |
| --- | --- |
| USB / Linux | El dispositivo fue detectado como `DREAM S.A.S. Digital Piano`. |
| ALSA | La entrada apareció como `Digital Piano`. |
| MIDI nativo | `aseqdump -p 20:0` recibió Note On, Note Off y velocity reales desde el piano. |
| Web MIDI | Chrome 151 concedió acceso al dispositivo. |
| Aplicación anterior | La lista mostró `Digital Piano` y permitió seleccionarlo, pero el estado «Piano conectado» era un falso positivo: el puerto seguía `closed`. |
| Apertura manual en Chrome | `await input.open()` cambió el puerto de `connected / closed` a `connected / open`; el listener manual recibió mensajes reales. |
| Aplicación corregida | El usuario confirmó con el NUX real `connected / open`, listener activo, Note On/Off, velocity, acordes, sustain, teclado virtual y desconexión/reconexión. |

Resultado: **Fase 1 y Fase 2 APROBADAS con hardware real.**

## Corrección del falso estado operativo

La causa estaba en el controlador: sí esperaba `input.open()`, pero después fabricaba `connection: "open"` en su snapshot sin leer y validar el descriptor nativo. Además, el doble de pruebas siempre terminaba la apertura con éxito y entregaba mensajes incluso cuando el puerto estaba cerrado, por lo que no reproducía la condición física.

El contrato corregido es:

```text
seleccionar entrada actual
→ mostrar Abriendo entrada MIDI…
→ await input.open()
→ confirmar state=connected y connection=open
→ instalar un único listener
→ publicar Piano conectado / Escuchando
```

Si cualquiera de esas condiciones falla, el panel conserva `Listener: inactivo`, muestra error y permite **Reintentar apertura**. Un objeto `MIDIInput` viejo no se reutiliza tras hot-plug aunque Chrome conserve el mismo ID.

## Identidad real del dispositivo

El nombre comercial no es una identidad técnica garantizada. En este equipo el NUX no expone `NUX NPK-10`, sino:

- nombre de entrada: `Digital Piano`;
- fabricante: `DREAM S.A.S.`;
- descripción USB: `DREAM S.A.S. Digital Piano`.

La aplicación permite seleccionar cualquier entrada MIDI y persiste la combinación normalizada de nombre y fabricante. La etiqueta opcional «NUX NPK-10 identificado» es solo una ayuda cuando el dispositivo sí anuncia el nombre comercial; **no es un requisito para conectar ni escuchar el piano**. Tampoco se clasifica todo dispositivo llamado `Digital Piano` como NUX, porque eso introduciría falsos positivos.

Si el identificador asignado por el navegador cambia, la selección se restaura solo cuando existe una única coincidencia de nombre y fabricante. Si hay dos entradas idénticas, se pide selección manual en vez de adivinar.

## Alcance de la evidencia automatizada

La regresión usa implementaciones deterministas de Web MIDI que comienzan en el estado físico observado `connected / closed`. Cubre tanto el alias comercial `NUX NPK-10` como la identidad real genérica `Digital Piano` / `DREAM S.A.S.`, e incluye apertura pendiente, confirmación `open`, fallo y reintento, listener único, mensajes, sustain, carreras asíncronas, desconexión, nueva instancia al reconectar y persistencia de extremo a extremo dentro del navegador.

La simulación verifica el contrato de software y la ejecución posterior del usuario certifica el recorrido completo dentro de la aplicación corregida. La métrica visual de latencia sigue siendo una estimación del navegador, no una medición acústica tecla-a-sonido.

## Lista de comprobación física reutilizable

Esta lista queda como regresión manual general. Para comprobar iluminación, acordes y sustain visual de la Fase 2, usa además la [secuencia física exacta](./PHASE-2-VALIDATION.md).

| Prueba | Acción | Resultado esperado |
| --- | --- | --- |
| Detección | Conectar el NUX | Aparece una entrada MIDI, aunque su nombre sea genérico como `Digital Piano` |
| Selección | Elegir la entrada | Primero «Abriendo entrada MIDI…»; después `Estado físico: connected`, `Puerto: open`, `Listener: activo` y solo entonces «Piano conectado / Escuchando» |
| Nota central | Tocar Do central | `C4`, número MIDI `60`, canal y velocity reales |
| Note Off | Soltar la tecla | Evento «Liberada C4» y cero notas pulsadas |
| Velocity | Tocar suave y fuerte | El valor aumenta de forma coherente entre 1 y 127 |
| Acorde | Mantener al menos tres teclas | Todas aparecen como pulsadas y sonando sin notas perdidas |
| Sustain | Presionar CC64, soltar notas, liberar pedal | Las notas dejan de estar pulsadas pero siguen sonando hasta liberar el pedal |
| Canales | Cambiar el canal de transmisión si procede | El canal mostrado coincide; se aceptan los 16 canales |
| Hot-plug | Desconectar el cable con una lectura visible | «Piano desconectado» y estado musical limpio |
| Reconexión | Volver a conectar | Nueva resolución y apertura real; `Puerto: open`, un listener activo y reconexión automática solo cuando la identidad guardada es inequívoca |
| Persistencia | Recargar el navegador | La entrada guardada vuelve a abrirse si el permiso sigue concedido |
| Olvidar | Pulsar «Desconectar y olvidar» | El puerto se cierra y no se reabre, incluso tras recargar, hasta elegirlo manualmente |
| Carga | Tocar escalas/acordes rápidos durante 30 s | Conteo continuo, interfaz fluida y sin errores en consola |

Al repetirla, registra sistema operativo, navegador y versión, nombre/fabricante/ID mostrados, conexión USB usada y cualquier software MIDI abierto.

## Interpretación de latencia

- **Entrega a la app**: diferencia estimada entre el timestamp Web MIDI y la ejecución del callback JavaScript.
- **Respuesta visual**: diferencia hasta el frame que publica el diagnóstico.
- Ninguna incluye el recorrido físico de la tecla, la síntesis de audio del piano, parlantes ni percepción humana.

## Si no aparece el piano

- Confirma que el sitio tiene permiso MIDI desde el icono de permisos de la barra de direcciones.
- Desconecta y vuelve a conectar el USB; prueba otro cable de datos o puerto sin hub.
- Cierra DAWs/utilidades MIDI y pulsa **Buscar dispositivos**.
- Comprueba que estás en Chrome o Edge y en `localhost` o HTTPS.
- Busca también nombres genéricos como `Digital Piano`; no esperes necesariamente `NUX NPK-10`.
- Si hay varias entradas con el mismo nombre, elige manualmente; la aplicación evita adivinar una identidad ambigua.
- Si el permiso quedó bloqueado, restablécelo en la configuración del sitio y vuelve a intentarlo.

El fabricante documenta que el NPK-10 dispone de USB MIDI en la [página oficial del producto](https://nuxaudio.com/product/npk10/). Web MIDI requiere un contexto seguro y permiso explícito, según [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API).

La secuencia nueva de hotfix y Ritmo con metrónomo está en [PHASE-5-VALIDATION.md](./PHASE-5-VALIDATION.md). Ese documento no atribuye aprobación física a Fase 5 hasta recibir la confirmación del usuario con su NUX real.
