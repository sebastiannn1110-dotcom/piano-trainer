# Cascada, nombres y preparación de producción — entrega

Fecha: 25 de noviembre de 2026 (America/Bogota). El código previo del rediseño y su historial se conservaron. No se creó ningún servicio de Render ni se aplicó un despliegue.

## Implementación

- Selector **Vista: Partitura · Cascada** en práctica. Comparte ScoreSession, controladores de Espera/Ritmo, evaluador, MIDI y transporte. Cambiar la representación conserva posición, acorde parcial, mano, modo, velocidad, fragmento, pausa y resultados.
- Canvas 2D con barras derivadas del modelo Score/timeline, IDs de nota/evento/ocurrencia, duraciones individuales, prolongaciones sin reataque, silencios, manos y feedback. La geometría usa las teclas blancas/negras reales; zoom, rango y scroll del teclado se reflejan en la cascada. La lista textual identifica acordes y notas cortas sin depender del ratón.
- Nombres Do–Re–Mi por defecto o C–D–E, con octava opcional. Respeta la escritura del score; MIDI aislado utiliza sostenidos. No cambia alturas ni evaluación. Preferencias incluidas en la copia de biblioteca.
- OSMD conserva ambas claves, contexto visible de armadura/compás, exploración manual, **Seguir práctica** y posición tras zoom/resize. El seguimiento evita reiniciar animaciones hacia el mismo destino.
- Pausa al ocultar la pestaña y reanudación explícita. Animaciones/observadores se limpian al cambiar de vista; la sesión compartida permanece activa.
- Las diez canciones, importaciones, correcciones, favoritos y progreso permanecen en la arquitectura existente. Mia & Sebastian’s Theme conserva la ficha pendiente hasta aportar y revisar una partitura real.
- Acceso personal de producción con hash scrypt, sesión HMAC, cookies Secure/HttpOnly/SameSite, comprobación de origen y límites de operaciones/carga. Python permanece interno. Los diagnósticos omiten credenciales, URLs firmadas y rutas del servidor.

## Comprobaciones ejecutadas

| Comprobación | Resultado sobre esta versión |
|---|---|
| `npm run lint` | Aprobado |
| `npm run typecheck` | Aprobado |
| `npm test -- --maxWorkers=1` | 586 pruebas, 55 archivos, aprobadas |
| `npm run build` | Next 16.4.6, standalone, aprobado |
| `PIANO_TEST_OMR=1 npm run test:e2e:run -- --workers=1` y repetición focalizada | 49 escenarios de producción verificados, incluido PDF real |
| `npm run test:e2e:dev` | 2 escenarios Strict Mode aprobados |
| `npm run test:e2e:audio` | 8 escenarios aprobados con motor CPU real y fuentes de prueba |
| `npm run test:access` | 13 comprobaciones de acceso privado aprobadas |
| `npm run test:audio:service` | 28 comprobaciones Python aprobadas |
| `python3 scripts/production-backup.test.py` | 4 comprobaciones de copia/restauración aprobadas |
| `node scripts/container-smoke.mjs piano-trainer:local` | 12 comprobaciones reales aprobadas, 2 CPU/4 GiB |
| Mismo script con `--cpus=1 --memory-gib=2` | 12 comprobaciones reales aprobadas, 1 CPU/2 GiB |
| Esquema oficial del Blueprint | Válido, `1c-2g`; Render CLI no instalado |
| Auditoría npm después de actualizaciones compatibles | 0 vulnerabilidades, incluyendo desarrollo |

La ejecución completa de producción más reciente pasó 48/49. El escenario restante leía el último frame anterior a pausar mientras el transporte ya estaba pausado. Se corrigió la espera de observación del renderer, sin cambiar el reloj ni relajar su tolerancia, y `npm run test:e2e:run -- --workers=1 --last-failed` pasó 1/1. Los fallos anteriores de geometría móvil se corrigieron en la aplicación; se conservaron las aserciones de cursor completo dentro de la partitura.

Se clonó el commit de implementación `27b12688bd0b04e1043e40a89038ac4fa00af063` en `/tmp/piano-trainer-clean-27b1268`, sin `.tools`, `.local`, `node_modules` ni configuración privada. **`npm ci`, build y las 586 pruebas unitarias pasaron desde ese checkout limpio**. También se construyó su imagen Docker y pasó las **12/12 comprobaciones con 1 CPU/2 GiB**: audio y PDF simultáneos consumieron hasta 578,3 MiB muestreados, con 232 ms como peor respuesta de salud. [Imagen, mediciones y alcance](RENDER-VALIDATION.md).

Las pruebas MIDI utilizan dispositivos simulados. El audio principal es sintético propio; también se usa la muestra acústica autorizada existente. El proveedor YouTube controlado de las pruebas no demuestra acceso real desde Render. No se ha probado el NUX físico en esta entrega.

## Evidencia visual y rendimiento

| Tamaño | Partitura | Cascada |
|---|---|---|
| 1366 × 768 | [Captura](cascade-evidence/score-1366-light.png) | [Captura](cascade-evidence/cascade-1366-light.png) |
| 1280 × 720 | [Captura](cascade-evidence/score-1280-light.png) | [Captura](cascade-evidence/cascade-1280-light.png) |
| Tablet 820 × 1180 | [Captura](cascade-evidence/score-820-light.png) | [Captura](cascade-evidence/cascade-820-light.png) |
| Móvil 390 × 844 | [Captura](cascade-evidence/score-390-light.png) | [Captura](cascade-evidence/cascade-390-light.png) |

Las variantes oscuras están en el mismo directorio; los JSON contiguos registran geometría del navegador. En 1280 × 720, la partitura ocupa 174,4 px de altura y las teclas 96 px; el teclado termina en y=702. En cascada, la línea termina exactamente donde comienzan las teclas (y=541). En móvil, la última corrección deja 227,3 px de partitura sin recortar el cursor de ambos pentagramas.

La última muestra de producción con 4096 barras dibujó 36 visibles en 122 frames: mediana 0,4 ms, p95 0,7 ms y máximo 0,8 ms por dibujo. Otras ejecuciones con compilaciones concurrentes registraron un p95 de 5,2 ms. Son mediciones locales del trabajo de Canvas, no una promesa de FPS o de rendimiento en otros equipos. [Datos](cascade-evidence/dense-render-performance.json).

## Ejecución y traslado

```bash
npm ci
npm run setup:audio
npm run setup:omr
npm run piano
```

Origen habitual: `http://127.0.0.1:3000`. Los motores ya instalados se reutilizan. Las diez canciones no requieren descargas durante la práctica.

```bash
docker build -t piano-trainer:local .
npm run test:container -- piano-trainer:local --cpus=1 --memory-gib=2
```

Para uso real de Docker, consulta [variables privadas, HTTPS, volumen y arranque](RENDER.md). No se incluyen contraseñas ni valores secretos en Git.

Antes de cambiar al dominio alojado, exporta la copia de partituras/progreso desde Biblioteca y la copia de audio desde Mis canciones; restaura ambas en el destino. Las copias conservan los registros existentes. Lee el aviso si algún audio no pudo incorporarse. Se probó el traslado por la interfaz entre `127.0.0.1` y `localhost`, comparando datos, preferencias y hash del audio, y reproduciendo el fragmento restaurado. [Guía](notation-and-transfer.md). Esto sigue siendo almacenamiento de navegador, sin sincronización entre dispositivos.

## Prueba manual breve con el NUX

1. Abre Ajustes y conecta la entrada **Digital Piano / DREAM S.A.S.** o NUX NPK-10; confirma que el puerto escucha.
2. En Aprender, abre Paseo de cinco notas, modo Espera, ambas manos. Toca **Do4, Re4, Mi4** y comprueba el avance.
3. Alterna Partitura/Cascada y cambia Do–Re–Mi a C–D–E; posición y notas esperadas deben conservarse.
4. Toca una nota equivocada y suéltala: debe permanecer roja brevemente sin avanzar. El pedal no debe generar intentos.
5. Prueba un fragmento, pausa y cambia velocidad; vuelve a Biblioteca y usa Continuar donde iba.

## Publicación y límites pendientes

- Remoto configurado: `https://github.com/sebastiannn1110-dotcom/piano-trainer.git`, rama `main`; el remoto estaba vacío. La comprobación `git push --dry-run origin main` confirmó permiso de envío.
- Archivos e historial revisados: sin patrones de credenciales ni medios privados rastreados. `.tools`, `.local`, entornos, bases, logs y capturas privadas antiguas de audio están excluidos. Los nuevos commits usan dirección noreply.
- **Push pendiente de una confirmación concreta:** el historial original contiene un correo personal de autor. Conservar esos commits en GitHub también publica ese dato. Se solicitó la excepción a la instrucción de no exponer datos personales; no se reescribió el historial ni se ejecutó el push mientras falta esa respuesta.
- Render: preparado y validado localmente; **no desplegado**. Quedan el HTTPS real del dominio, Web MIDI con el NUX físico y el comportamiento del proveedor YouTube desde la red de Render.
- Plan propuesto probado: 1 CPU/2 GB, disco 5 GB, unos **26,25 USD/mes**, antes de impuestos/excedentes. PDFs más exigentes pueden necesitar 4 GB. [Fuente y límites de medición](RENDER-VALIDATION.md).
