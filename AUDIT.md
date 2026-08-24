# Auditoría inicial — Fase 0

Fecha: 23 de agosto de 2026  
Entorno auditado: `/home/sebastian/Escritorio/nux piano`

## Estado encontrado antes de modificar

- La carpeta no contenía código, manifiesto, dependencias, rutas ni pruebas.
- `node`: 20.19.0 (cumple el mínimo 20.9 requerido por Next.js 16).
- `npm`: 10.8.2.
- Navegador disponible para pruebas: Google Chrome 134.0.6998.88.
- El comando Git resolvía inicialmente a un repositorio ajeno en `/home/sebastian`, con numerosos cambios personales no relacionados.
- `install`, `lint`, `typecheck`, `test` y `build` no se podían ejecutar porque no existía `package.json`.

## Decisiones de arquitectura

- Next.js App Router + React + TypeScript estricto para mantener la opción solicitada y separar componentes de servidor/cliente.
- Web MIDI nativo, sin SysEx, encapsulado detrás de un servicio para poder probarlo sin hardware.
- IndexedDB mediante Dexie detrás de repositorios; ningún componente accede directamente a la base.
- Vitest + Testing Library para unidades/integración y Playwright para el flujo de navegador.
- Sin backend, cuenta, nube, autenticación ni telemetría.

## Riesgos conocidos

- Web MIDI exige un navegador compatible, permiso explícito y un contexto seguro (`localhost` o HTTPS).
- Firefox y Safari no ofrecen compatibilidad suficiente; se priorizan Chrome y Edge en Windows.
- Una prueba simulada demuestra el flujo del navegador, pero el nombre exacto que Windows expone y la latencia física solo pueden verificarse con el NUX NPK-10 conectado.
- El `id` de un puerto puede cambiar; la reconexión debe usar identidad normalizada de forma conservadora.

## Límite de esta entrega

Solo Fase 0 y Fase 1. No se implementan pentagrama, teclado virtual, importación ni biblioteca.
