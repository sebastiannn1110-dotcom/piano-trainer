# Validación MIDI con el NUX NPK-10

## Alcance de la evidencia

La regresión automatizada sustituye la API Web MIDI del navegador por un dispositivo determinista que se anuncia como `NUX NPK-10`. Verifica permiso, selección, mensajes, sustain, desconexión, reconexión y persistencia de extremo a extremo dentro del navegador.

Eso demuestra que la aplicación procesa correctamente el contrato Web MIDI. No puede certificar el cable USB, el driver de Windows, el nombre que exponga ese equipo concreto ni la latencia física del NUX. Esos puntos requieren esta prueba manual.

## Preparación en Windows

1. Conecta el NUX NPK-10 directamente por USB y enciéndelo antes de abrir la aplicación.
2. Cierra temporalmente DAWs o utilidades MIDI que puedan retener el puerto.
3. Ejecuta `npm install` y `npm run dev`.
4. Abre `http://localhost:3000` en Chrome o Edge. No uses una dirección HTTP remota.
5. Pulsa **Permitir acceso MIDI** y concede el permiso solicitado por el navegador.

## Lista de comprobación física

| Prueba | Acción | Resultado esperado |
| --- | --- | --- |
| Detección | Conectar el NUX | Aparece una entrada y, si su identidad lo permite, la etiqueta «NUX NPK-10 identificado» |
| Selección | Elegir la entrada | Estado «Piano conectado» y puerto abierto |
| Nota central | Tocar Do central | `C4`, número MIDI `60`, canal y velocity reales |
| Note Off | Soltar la tecla | Evento «Liberada C4» y cero notas pulsadas |
| Velocity | Tocar suave y fuerte | El valor aumenta de forma coherente entre 1 y 127 |
| Acorde | Mantener al menos tres teclas | Todas aparecen como pulsadas y sonando sin notas perdidas |
| Sustain | Presionar CC64, soltar notas, liberar pedal | Las notas dejan de estar pulsadas pero siguen sonando hasta liberar el pedal |
| Canales | Cambiar el canal de transmisión si procede | El canal mostrado coincide; se aceptan los 16 canales |
| Hot-plug | Desconectar el cable con una lectura visible | «Piano desconectado» y lectura marcada como histórica |
| Reconexión | Volver a conectar | Reconexión automática solo cuando la identidad guardada es inequívoca |
| Persistencia | Recargar el navegador | La entrada guardada vuelve a abrirse si el permiso sigue concedido |
| Olvidar | Pulsar «Desconectar y olvidar» | El puerto se cierra y no se reabre, incluso tras recargar, hasta elegirlo manualmente |
| Carga | Tocar escalas/acordes rápidos durante 30 s | Conteo continuo, interfaz fluida y sin errores en consola |

Registra para la validación: navegador y versión, versión de Windows, nombre/fabricante/ID mostrados, conexión USB usada y cualquier software MIDI abierto.

## Interpretación de latencia

- **Entrega a la app**: diferencia estimada entre el timestamp Web MIDI y la ejecución del callback JavaScript.
- **Respuesta visual**: diferencia hasta el frame que publica el diagnóstico.
- Ninguna de las dos incluye el recorrido físico de la tecla, la síntesis de audio del piano, parlantes ni percepción humana.

## Si no aparece el piano

- Confirma que el sitio tiene permiso MIDI desde el icono de permisos de la barra de direcciones.
- Desconecta y vuelve a conectar el USB; prueba otro cable de datos o puerto sin hub.
- Cierra DAWs/utilidades MIDI y pulsa **Buscar dispositivos**.
- Comprueba que estás en Chrome/Edge y en `localhost` o HTTPS.
- Si hay varias entradas con el mismo nombre, elige manualmente; la aplicación evita adivinar una identidad ambigua.
- Si el permiso quedó bloqueado, restablécelo en la configuración del sitio y vuelve a intentarlo.

El fabricante documenta que el NPK-10 dispone de USB MIDI en la [página oficial del producto](https://nuxaudio.com/product/npk10/). Web MIDI requiere un contexto seguro y permiso explícito, según [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API).
