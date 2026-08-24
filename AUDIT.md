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
- Repositorio Git y manifiesto npm locales para aislar la aplicación del repositorio y el paquete ajenos encontrados en la carpeta superior.
- El flujo MIDI vive fuera de React: entrega síncrona a consumidores de dominio y publicación visual agrupada por frame.
- Reconexión por `id` exacto y, solo si existe una coincidencia única, por identidad normalizada de fabricante/nombre.

## Riesgos conocidos

- Web MIDI exige un navegador compatible, permiso explícito y un contexto seguro (`localhost` o HTTPS).
- Firefox y Safari no ofrecen compatibilidad suficiente; se priorizan Chrome y Edge en Windows.
- Una prueba simulada demuestra el flujo del navegador, pero el nombre exacto que Windows expone y la latencia física solo pueden verificarse con el NUX NPK-10 conectado.
- El `id` de un puerto puede cambiar; la reconexión debe usar identidad normalizada de forma conservadora.
- `requestMIDIAccess()` puede fallar por permiso, política del navegador o porque otro programa mantiene ocupado el puerto; cada caso se presenta sin simular una conexión.
- La métrica «Entrega a la app» usa los relojes expuestos por el navegador. No representa la latencia acústica total tecla-a-sonido.

## Hallazgos y correcciones de Fase 0

- Las versiones mayores más nuevas de algunas herramientas exigían Node.js 22 o aún no eran compatibles con el ecosistema de Next.js. Se fijaron versiones compatibles con Node.js 20.19 y con los peers reales.
- El ejecutor TypeScript experimental de Next.js no capturó correctamente la salida de `tsc --showConfig` en este entorno. Se desactivó únicamente ese ejecutor; `next build` conserva su comprobador de tipos y la regresión ejecuta además `tsc --noEmit` explícitamente.
- La primera auditoría no podía producir una línea base ejecutable porque la carpeta estaba vacía. La línea base creada en Fase 0 quedó verde antes de implementar MIDI.
- La primera pasada de accesibilidad E2E encontró un contraste de 4.38:1 en un texto de estado. Se ajustaron los colores y la segunda pasada quedó sin infracciones WCAG 2 A/AA detectables por Axe.
- Se protegió «Desconectar y olvidar» frente al `statechange` que algunos navegadores emiten al cerrar el puerto. La supresión automática se conserva en IndexedDB y los fallos de cierre se mantienen para reintento, con aviso visible.
- La revisión independiente encontró carreras entre desmontaje/reinicio, lecturas antiguas atribuidas a otro teclado, resets de sustain incompletos, identidades anónimas ambiguas y revocación de permiso. Se añadieron invariantes y pruebas diferidas para cada caso antes de la regresión final.

## Evidencia automatizada

- Pruebas unitarias y de integración para almacenamiento, parser, nombres de nota, tiempos, sustain, estado por canal, identificación, gateway y controlador.
- Pruebas de componente para todos los estados principales y la actualización diagnóstica.
- Prueba Playwright del flujo permiso → conexión NUX → nota → pedal → desconexión → reconexión → recarga/persistencia.
- Prueba Playwright del estado sin Web MIDI, accesibilidad automatizada y viewport de 320 px.
- Total actual: 136 pruebas de Vitest y 2 flujos Playwright. Cobertura V8: 83.77% statements, 73.88% branches, 90.49% funciones y 84.11% líneas.

La evidencia automatizada valida la ruta de software. La prueba física sigue separada en [docs/MIDI-VALIDATION.md](./docs/MIDI-VALIDATION.md), porque este entorno no tiene acceso al NUX ni a Windows.

## Límite de esta entrega

Solo Fase 0 y Fase 1. No se implementan pentagrama, teclado virtual, importación ni biblioteca.
