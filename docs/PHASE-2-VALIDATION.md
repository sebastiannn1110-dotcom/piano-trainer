# Validación física de Fase 2

## Estado

**Automated regression: PASS.**

**Physical hardware validation after `open()` fix: PASS.**

La capa física de Fase 1 —USB, ALSA, mensajes reales y descubrimiento en Chrome— está validada en [MIDI-VALIDATION.md](./MIDI-VALIDATION.md). El usuario confirmó además con su NUX NPK-10 real que la aplicación corregida abre el puerto, instala el listener, procesa Note On/Off, velocity, acordes y sustain, alimenta el teclado virtual y se recupera de una desconexión/reconexión.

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
7. Observa primero **Abriendo entrada MIDI…**. Mientras aparece, no debe mostrarse **Escuchando**.
8. No aceptes la conexión hasta que el diagnóstico muestre exactamente:

   ```text
   Dispositivo: Digital Piano
   Fabricante: DREAM S.A.S.
   Estado físico: connected
   Puerto: open
   Listener: activo
   ```

9. Solo entonces deben aparecer **Piano conectado** y **Escuchando**, con el panel **Teclado virtual** visible.
10. Si el puerto queda `closed` o el listener `inactivo`, pulsa **Reintentar apertura** y registra el código y el detalle técnico; no lo consideres conectado.

## Secuencia de prueba

### 1. Do central — C4 / MIDI 60

1. Pulsa **Do central**, que la interfaz nombra `C4`.
2. Confirma que C4 se ilumine inmediatamente con contorno sólido y el marcador de pulsación.
3. Suelta C4.
4. Confirma que vuelva al estado neutro.

Resultado esperado: el monitor muestra `C4`, MIDI `60` y la velocity real; el teclado no deja la nota atascada.

### 2. Re y Mi — D4 / MIDI 62 y E4 / MIDI 64

1. Toca **Re** a la derecha de Do central: debe aparecer `D4`, MIDI `62`, y su tecla debe reaccionar inmediatamente.
2. Suelta Re y confirma que la tecla vuelve a neutro.
3. Toca **Mi**: debe aparecer `E4`, MIDI `64`, y su tecla debe reaccionar inmediatamente.
4. Suelta Mi y confirma que vuelve a neutro.

### 3. Acorde y polifonía

1. Mantén **Do + Mi + Sol** (`C4 + E4 + G4`, MIDI `60 + 64 + 67`) a la vez.
2. Confirma que las tres teclas estén marcadas simultáneamente.
3. Suéltalas y confirma que las tres vuelvan a neutro.

Resultado esperado: el resumen indica `Pulsadas: C4, E4, G4` sin apagar una nota al recibir otra.

### 4. Sustain

Ejecuta en este orden:

1. Toca **Do central** (`C4`, MIDI `60`).
2. Mantén pisado el pedal sustain.
3. Suelta Do sin soltar el pedal.
4. Confirma que Do ya no use el marcador de pulsación física, pero continúe sostenido visualmente con trama, contorno discontinuo y la marca `S`.
5. Suelta el pedal.
6. Confirma que Do desaparezca como nota sonando y C4 vuelva a neutro.

Repite la misma secuencia con C4–E4–G4 para verificar sustain polifónico.

### 5. Velocity

1. Toca una misma nota muy suave y anota su velocity.
2. Tócala de nuevo con claridad y más fuerza.
3. Confirma que ambos valores están entre 1 y 127 y que el golpe fuerte produce un valor mayor.

### 6. Rango completo

1. Pulsa A0, la tecla más grave: debe marcarse `A0` (MIDI 21).
2. Pulsa C8, la tecla más aguda: debe marcarse `C8` (MIDI 108).
3. Usa el scroll horizontal propio del panel para inspeccionar los extremos si la ventana es estrecha.

Resultado esperado: las 88 teclas están representadas, con 52 blancas y 36 negras, sin desbordar la página.

### 7. Ráfaga de 30 segundos

1. Toca trinos, escalas y acordes rápidos durante aproximadamente 30 segundos.
2. Observa que las notas finales coincidan con las teclas físicamente mantenidas.
3. Comprueba que no haya pérdidas evidentes, duplicados, notas pegadas, congelamientos ni errores en la consola de Chrome.

Resultado esperado: no quedan notas atascadas. Una pulsación y liberación completas dentro del mismo frame pueden consolidarse al estado final, que es el comportamiento deliberado de baja latencia.

### 8. Desconexión y reconexión

1. Mantén una o más notas visibles y desconecta el USB.
2. Confirma **Piano desconectado** y que el teclado virtual quede neutro.
3. Vuelve a conectar el USB.
4. Confirma que reaparezca **Abriendo entrada MIDI…** y luego `Estado físico: connected`, `Puerto: open`, `Listener: activo`.
5. Confirma **Piano conectado / Escuchando**; si hay dos identidades iguales, selecciona `Digital Piano` manualmente.
6. Toca Do central otra vez y confirma `C4`, MIDI `60`, un único incremento del contador y respuesta visual.
7. Recarga la página y confirma que la entrada guardada vuelve a abrirse realmente cuando la identidad es inequívoca.

## Regresión de software

Antes de considerar aprobada una nueva revisión ejecuta:

```bash
npm run test:regression
npm run test:coverage
```

Resultado registrado el 24 de agosto de 2026: 184 pruebas Vitest y 4 flujos Playwright en Chromium, todos aprobados. La cobertura V8 es 86.23% statements, 77.46% branches, 92.42% functions y 86.36% lines.

La matriz automatizada comienza con `Digital Piano` en `connected / closed` y cubre `opening`, `open` confirmado, fallo/reintento, listener único, Note On, Note Off, Note On con velocity cero, múltiples notas, acordes, sustain, liberación del pedal, ráfagas, A0–C8, carreras asíncronas, desconexión, reconexión mediante nueva instancia, persistencia, modo claro/oscuro, Axe y 320 px.

## Riesgos que permanecen

- Web MIDI depende de Chrome/Edge, permiso del sitio y `localhost` o HTTPS.
- La Fase 2 tiene aprobación física del usuario dentro de la aplicación corregida.
- Dos entradas con el mismo nombre y fabricante requieren selección manual; la aplicación evita adivinar.
- La actualización se alinea al siguiente frame de pantalla. No es una medición de latencia acústica total.
- Esta fase visualiza MIDI; no genera audio, pentagrama, canciones, evaluación ni puntuación.
