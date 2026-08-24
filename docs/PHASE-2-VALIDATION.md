# Validación física de Fase 2

## Estado

La Fase 2 está completa y validada por regresión automatizada. Esta guía permite confirmar el resultado visual con el NUX NPK-10 físico que en este equipo aparece como `Digital Piano` / `DREAM S.A.S.`.

La validación física de Fase 1 ya está cerrada en [MIDI-VALIDATION.md](./MIDI-VALIDATION.md). La ejecución de esta guía es el paso pendiente para certificar la Fase 2 en el hardware real; la aplicación no la da por aprobada de antemano.

## Preparación exacta

1. Conecta y enciende el NUX NPK-10 por USB.
2. Cierra temporalmente DAWs o monitores MIDI que puedan retener la entrada.
3. Desde la raíz del proyecto ejecuta:

   ```bash
   npm install
   npm run dev
   ```

4. Abre `http://localhost:3000` en Chrome 151 o una versión compatible posterior.
5. Pulsa **Permitir acceso MIDI** y acepta el permiso del navegador.
6. En **Entrada MIDI**, selecciona `Digital Piano`. No esperes necesariamente el texto `NUX NPK-10`.
7. Confirma que el estado muestre **Piano conectado** y que el panel **Teclado virtual** esté visible.

## Secuencia de prueba

### 1. Nota individual

1. Pulsa C4 (Do central).
2. Confirma que C4 se ilumine inmediatamente con contorno sólido y el marcador de pulsación.
3. Suelta C4.
4. Confirma que vuelva al estado neutro.

Resultado esperado: el monitor muestra `C4`, MIDI `60` y la velocity real; el teclado no deja la nota atascada.

### 2. Acorde y polifonía

1. Mantén C4, E4 y G4 a la vez.
2. Confirma que las tres teclas estén marcadas simultáneamente.
3. Suéltalas y confirma que las tres vuelvan a neutro.

Resultado esperado: el resumen indica `Pulsadas: C4, E4, G4` sin apagar una nota al recibir otra.

### 3. Sustain

Ejecuta en este orden:

1. Pulsa C4.
2. Pisa el pedal sustain.
3. Suelta C4 sin soltar el pedal.
4. Confirma que C4 ya no use el marcador de pulsación física, pero permanezca visible con trama, contorno discontinuo y la marca `S`.
5. Suelta el pedal.
6. Confirma que C4 vuelva a neutro.

Repite la misma secuencia con C4–E4–G4 para verificar sustain polifónico.

### 4. Rango completo

1. Pulsa A0, la tecla más grave: debe marcarse `A0` (MIDI 21).
2. Pulsa C8, la tecla más aguda: debe marcarse `C8` (MIDI 108).
3. Usa el scroll horizontal propio del panel para inspeccionar los extremos si la ventana es estrecha.

Resultado esperado: las 88 teclas están representadas, con 52 blancas y 36 negras, sin desbordar la página.

### 5. Cambios rápidos

1. Toca trinos, escalas y acordes rápidos durante al menos 30 segundos.
2. Observa que las notas finales coincidan con las teclas físicamente mantenidas.
3. Comprueba que la interfaz siga fluida y que no haya errores en la consola de Chrome.

Resultado esperado: no quedan notas atascadas. Una pulsación y liberación completas dentro del mismo frame pueden consolidarse al estado final, que es el comportamiento deliberado de baja latencia.

### 6. Desconexión y reconexión

1. Mantén una o más notas visibles y desconecta el USB.
2. Confirma **Piano desconectado** y que el teclado virtual quede neutro.
3. Vuelve a conectar el USB.
4. Confirma **Piano conectado**; si hay dos identidades iguales, selecciona `Digital Piano` manualmente.
5. Toca C4 otra vez y confirma que vuelve a responder.
6. Recarga la página y confirma que la entrada guardada se restaura cuando la identidad es inequívoca.

## Regresión de software

Antes de considerar aprobada una nueva revisión ejecuta:

```bash
npm run test:regression
npm run test:coverage
```

La matriz automatizada cubre Note On, Note Off, Note On con velocity cero, múltiples notas, acordes, sustain, liberación del pedal, ráfagas, A0–C8, desconexión, reconexión, persistencia, modo claro/oscuro, Axe y 320 px.

## Riesgos que permanecen

- Web MIDI depende de Chrome/Edge, permiso del sitio y `localhost` o HTTPS.
- Dos entradas con el mismo nombre y fabricante requieren selección manual; la aplicación evita adivinar.
- La actualización se alinea al siguiente frame de pantalla. No es una medición de latencia acústica total.
- Esta fase visualiza MIDI; no genera audio, pentagrama, canciones, evaluación ni puntuación.
