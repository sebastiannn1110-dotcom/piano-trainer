# Piano Trainer

Aplicación local de aprendizaje de piano optimizada para un NUX NPK-10 por USB MIDI. Esta entrega cubre exclusivamente las fases 0 y 1: base técnica, persistencia de preferencias, conexión Web MIDI y diagnóstico en vivo. Todavía no incluye pentagrama, biblioteca ni evaluación musical.

## Qué funciona

- Detección honesta de compatibilidad, contexto seguro y estado del permiso MIDI.
- Solicitud de acceso iniciada por el usuario y sin solicitar SysEx.
- Enumeración de entradas, identificación conservadora del NUX NPK-10 y selección manual cuando hay ambigüedad.
- Apertura, desconexión, hot-plug, reconexión y restauración de la selección mediante IndexedDB.
- «Desconectar y olvidar» persiste la decisión y evita una reapertura automática hasta que se vuelva a elegir una entrada.
- Lectura en tiempo real de notas, velocidad, canal, sustain, notas pulsadas/sonando, bytes y métricas del navegador.
- Parser normalizado para mensajes de canal y sistema en tiempo real; Note On con velocidad cero se interpreta como Note Off.
- Tema claro/oscuro, diseño adaptable y estados de error accionables.

La aplicación no envía MIDI, no escucha salidas y no usa SysEx.

## Requisitos

- Node.js 20.9 o superior.
- Chrome o Edge reciente en Windows.
- `localhost` o HTTPS; Web MIDI no funciona en un contexto HTTP inseguro.
- NUX NPK-10 conectado por USB.

## Desarrollo

```bash
npm install
npm run dev
```

Abre `http://localhost:3000`, concede acceso MIDI y elige el NUX NPK-10. La selección se conserva solo en el perfil local del navegador.

## Arquitectura

```text
src/app                         Página y shell de Next.js
src/features/midi/domain        Parser y estado musical puros
src/features/midi/infrastructure Adaptador Web MIDI y doble de pruebas
src/features/midi/application   Controlador de conexión y diagnóstico
src/features/midi/ui            Interfaz React
src/core/storage                Repositorio y schema versionado de IndexedDB
e2e                            Flujo completo de navegador
```

El callback MIDI publica eventos de dominio de forma síncrona para futuros evaluadores. Solo el diagnóstico visual se agrupa con `requestAnimationFrame`, evitando renderizar React por cada mensaje.

## Comprobaciones

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:e2e
```

La regresión completa se ejecuta con `npm run test:regression`.

Las pruebas de navegador usan una implementación Web MIDI inyectada y determinista: verifican el software sin fingir que certifican el cable, el driver o el teclado físico. Para cerrar esa validación, sigue [la lista de comprobación con hardware](./docs/MIDI-VALIDATION.md).

Estado de la entrega: 136 pruebas unitarias/de integración y 2 flujos E2E en Chromium. La cobertura V8 es 83.77% de statements, 73.88% de branches, 90.49% de funciones y 84.11% de líneas.

## Privacidad

No hay login, backend remoto ni telemetría. La preferencia del dispositivo MIDI se guarda en IndexedDB dentro del navegador. Los eventos interpretados permanecen en memoria y se conservan como máximo 24 filas en el panel visual.

Consulta [AUDIT.md](./AUDIT.md) para las decisiones, limitaciones y hallazgos iniciales.
