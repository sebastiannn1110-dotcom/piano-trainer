# Piano Trainer

Base local de una aplicación personal de aprendizaje de piano, optimizada para conectar un NUX NPK-10 por USB MIDI. Esta entrega cubre exclusivamente Fase 0 y Fase 1: arquitectura, persistencia de configuración, conexión Web MIDI y diagnóstico.

## Requisitos

- Node.js 20.9 o superior.
- Chrome o Edge en Windows.
- `localhost` o HTTPS; Web MIDI no funciona en un contexto HTTP inseguro.
- NUX NPK-10 conectado por USB.

## Desarrollo

```bash
npm install
npm run dev
```

Abre `http://localhost:3000`, concede acceso MIDI y elige el NUX NPK-10.

## Comprobaciones

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:e2e
```

La regresión completa se ejecuta con `npm run test:regression`.

## Privacidad

No hay login, backend remoto ni telemetría. La preferencia del dispositivo MIDI se guarda en IndexedDB dentro del navegador.

Consulta [AUDIT.md](./AUDIT.md) para las decisiones, limitaciones y hallazgos iniciales.
