# Piano Trainer

Aplicación local de aprendizaje de piano optimizada para un NUX NPK-10 por USB MIDI. Esta entrega cubre exclusivamente las fases 0, 1 y 2: base técnica, conexión Web MIDI, diagnóstico y teclado virtual en tiempo real. No incluye pentagrama, canciones, biblioteca ni evaluación musical.

## Qué funciona

- Detección honesta de compatibilidad, contexto seguro y estado del permiso MIDI.
- Solicitud de acceso iniciada por el usuario y sin solicitar SysEx.
- Enumeración de entradas, identificación conservadora del NUX NPK-10 y selección manual cuando hay ambigüedad.
- Apertura explícita y verificada (`connected / open`), listener único, desconexión, hot-plug, reconexión y restauración de la selección mediante IndexedDB.
- «Desconectar y olvidar» persiste la decisión y evita una reapertura automática hasta que se vuelva a elegir una entrada.
- Lectura en tiempo real de notas, velocidad, canal, sustain, notas pulsadas/sonando, bytes y métricas del navegador.
- Parser normalizado para mensajes de canal y sistema en tiempo real; Note On con velocidad cero se interpreta como Note Off.
- Teclado completo de 88 teclas, A0–C8, con blancas/negras, acordes y nombres de referencia.
- Distinción visual y accesible entre tecla físicamente pulsada y nota sostenida por pedal.
- Actualización por tecla: los eventos se agrupan por frame y solo notifican a las notas cuyo estado cambió.
- Capas visuales reservadas para nota esperada, correcta e incorrecta, sin implementar todavía evaluación musical.
- Diagnóstico visible de dispositivo, fabricante, estado físico, puerto, listener y contador de eventos.
- Tema claro/oscuro, diseño adaptable y estados de error accionables.

La aplicación no envía MIDI, no escucha salidas y no usa SysEx.

## Requisitos

- Node.js 20.9 o superior.
- Chrome o Edge reciente en un sistema con Web MIDI disponible.
- `localhost` o HTTPS; Web MIDI no funciona en un contexto HTTP inseguro.
- NUX NPK-10 conectado por USB.

## Desarrollo

```bash
npm install
npm run dev
```

Abre `http://localhost:3000`, concede acceso MIDI y elige la entrada del piano. Puede aparecer como `Digital Piano` / `DREAM S.A.S.` en vez de `NUX NPK-10`; la selección se conserva solo en el perfil local del navegador.

## Arquitectura

```text
src/app                              Página y shell de Next.js
src/features/midi/domain             Parser y estado musical puros
src/features/midi/infrastructure     Adaptador Web MIDI y doble de pruebas
src/features/midi/application        Controlador de conexión y diagnóstico
src/features/midi/ui                 Interfaz de conexión y diagnóstico
src/features/keyboard/domain         Rango, geometría y capas visuales
src/features/keyboard/application    Store MIDI incremental por tecla
src/features/keyboard/ui             Teclado React responsive y accesible
src/core/storage                     Repositorio y schema de IndexedDB
e2e                                 Flujos completos de navegador
```

El callback MIDI publica eventos de dominio de forma síncrona. El teclado reutiliza el mismo reducer de performance, consolida ráfagas con `requestAnimationFrame` y mantiene una suscripción por nota; un acorde de tres notas no vuelve a renderizar las otras 85 teclas.

## Comprobaciones

```bash
npm run lint
npm run typecheck
npm run test
npm run test:coverage
npm run build
npm run test:e2e
```

La regresión completa se ejecuta con `npm run test:regression`.

Las pruebas de navegador usan una implementación Web MIDI inyectada que comienza en el estado real `connected / closed` y solo entrega eventos después de `open()`. Con el NUX físico quedaron validadas las Fases 1 y 2: USB, ALSA, descubrimiento Web MIDI, apertura real, listener, eventos, acordes, sustain, teclado virtual y reconexión. La evidencia está en [docs/MIDI-VALIDATION.md](./docs/MIDI-VALIDATION.md).

Estado de la entrega: 184 pruebas unitarias/de integración y 4 flujos E2E en Chromium. La cobertura V8 es 86.23% de statements, 77.46% de branches, 92.42% de funciones y 86.36% de líneas.

Para verificar la Fase 2 con el piano físico, sigue [la secuencia exacta de validación](./docs/PHASE-2-VALIDATION.md).

## Privacidad

No hay login, backend remoto ni telemetría. La preferencia del dispositivo MIDI se guarda en IndexedDB dentro del navegador. Los eventos interpretados permanecen en memoria y se conservan como máximo 24 filas en el panel visual.

Consulta [AUDIT.md](./AUDIT.md) para las decisiones, limitaciones y hallazgos iniciales.
