# Validación final del rediseño

Trabajo local del 25 de noviembre de 2026; reloj de algunas herramientas ya marca 26 UTC. Sin publicación externa. El servidor del usuario en `http://127.0.0.1:3000` se reutilizó y sigue siendo el origen habitual. No se borraron datos ni se reemplazó el árbol de trabajo previo.

## Comandos y resultados finales

| Comprobación | Resultado |
|---|---|
| `npm run test:regression` | **Aprobado completo**: ESLint sin avisos, TypeScript,555 pruebas unitarias en 47 archivos, build Next 16.3.2,32 pruebas Chromium producción y2 pruebas next dev Strict Mode |
| `npm run test:e2e:audio` | **8/8 aprobadas**,50,2s; motor CPU real, grabación local, revisión, OSMD, edición de manos, MIDI simulado, backup/restore, recuperación de trabajos, diagnóstico403 y proveedor YouTube controlado |
| `npm run test:e2e:omr -- --grep 'converts a real PDF'` | **1/1 aprobada**,18,9s; PDF real generado desde ejercicio original, Audiveris local, MusicXML y OSMD real |
| Repertorio (`learning-songs.test.ts`) | **14/14 aprobadas**, incluidas en las 555; diez XML sin advertencias de parser, duraciones/voz, anacrusa, IDs, manos y objetivos MIDI |
| `python3 scripts/validate-learning-xsd.py /tmp/piano-musicxml-schema` | **10/10 válidas** contra XSD oficial W3C MusicXML 4.0, esquemas locales de validación |
| `git diff --check` | Sin errores de whitespace |

La regresión general mantiene la condición original que omite OMR real sin `PIANO_TEST_OMR=1`; se ejecutó después explícitamente con su script habilitado y pasó. No se desactivó esa prueba ni se rebajaron umbrales.

Las pruebas de desarrollo cubren el ciclo completo de montaje/limpieza/nuevo montaje, listener único, un reloj y un metrónomo. Las pruebas nuevas del rediseño son 17 casos; forman parte de las 32 de producción. Las adquisiciones externas reales de YouTube no se volvieron a ejecutar: se conserva proveedor/motor y se comprueba el diagnóstico con proveedor controlado, sin confundirlo con acceso real a YouTube.

## Geometría medida en navegador

Los valores incluyen teclado completo como región y no solo existencia de clases CSS. El navegador tiene zoom 100%; temas claro y oscuro. No hay solapamientos ni desplazamiento del documento en práctica.

| Viewport | Partitura: arriba / alto | Teclado: arriba / alto / abajo |
|---|---|---|
|1366×768|280,6 /235,8px|570 /188 /758px|
|1280×720|280,6 /187,8px|522 /188 /710px|
|820×1180|372,6 /555,8px|982 /188 /1170px|
|390×844|401,0 /210,6px|686 /153 /839px|

Ambos pentagramas, cursor, controles, selector de manos y teclado caben simultáneamente. En móvil se muestra una ventana desplazable sobre el teclado; los 88 números MIDI siguen entrando al evaluador. Las notas fuera de esa ventana se prueban sin modificar el rango musical recibido.

Evidencias:

- [Portátil1366×768 claro](redesign-evidence/practice-1366x768-light.png) y [oscuro](redesign-evidence/practice-1366x768-dark.png).
- [Portátil1280×720 claro](redesign-evidence/practice-1280x720-light.png) y [oscuro](redesign-evidence/practice-1280x720-dark.png).
- [Tablet](redesign-evidence/practice-820x1180-light.png) y [móvil](redesign-evidence/practice-390x844-dark.png).
- [Seguimiento OSMD fuera del área inicial](redesign-evidence/following-real-osmd.png).
- [Aprender](redesign-evidence/learn-1366.png) y [objetivo personal](redesign-evidence/library-personal-target.png).
- Cada captura de viewport tiene un JSON homónimo con los rectángulos medidos y `simulatedMidi:true`.

La captura inicial `before-1366.png` recoge el estado sin selección y la distribución anterior; el teclado comenzaba por debajo de 1200px. Se obtuvo antes de la reorganización principal, con el nuevo teclado compacto ya en trabajo concurrente; no se presenta como comparación de una partitura inicialmente cargada.

## Riesgos comprobados

- Diez MusicXML reales abiertos con OSMD; peticiones externas bloqueadas; diez IDs tras recarga y tema.
- 27 objetivos de la pieza larga, scroll dentro de partitura, teclado inmóvil, zoom, resize y reconstrucción Por sistemas.
- Error y acorde parcial no avanzan; cinco ataques rápidos en una sola tarea no pierden entradas durante el feedback verde.
- Cambio de mano limpia parciales, conserva conexión/listener y resuelve la entrada tras un compás en silencio.
- Rojo en negras/blancas tras Note Off, ambos temas, sustain independiente; ejemplo no incrementa intentos.
- Guardado de pasada antes del reinicio automático; cambio de mano/reinicio en la misma tarea antes de 180ms conserva los intentos anteriores.
- Recarga conserva mano, posición, rango y velocidad. Reapertura de XML ya convertido con metadatos PDF/MXL no ejecuta OMR otra vez.
- Importación del objetivo conserva identidad y otros datos. Se usa una fixture sintética rotulada de prueba; no se presenta como Mia & Sebastian’s Theme.
- Copias nuevas validadas, restauración repetida/concurrente sin sobrescritura, versiones anteriores conservadas.
- Revisión de audio, errores de adquisición y recuperación tras fallo de almacenamiento siguen funcionando. Axe pasa con feedback y en ambos temas.

## Límites explícitos

- MIDI automatizado simula Digital Piano / DREAM S.A.S.; queda la prueba física con el NUX del usuario.
- No se realizó escucha humana. Hay revisión musical estructural y comprobación automatizada de síntesis/partitura/objetivos; no se afirma equivalencia a una evaluación interpretativa.
- Fragmentos y repetición interactiva funcionan en Espera. Ritmo evalúa la pieza completa y usa exclusivamente el reloj existente.
- El ejemplo es síntesis orientativa; el acompañamiento contrario es libre, no sigue las esperas del intérprete.
- La ficha de La La Land permanece pendiente en una biblioteca sin partitura aportada/revisada. El archivo previo de transcripción de YouTube se conserva sin atribuirle una procedencia adecuada ni presentarlo como edición fiable.

## Estado al entregar

Implementación y criterios funcionales verificados. Guía: [PIANO-TRAINER-REDESIGN.md](PIANO-TRAINER-REDESIGN.md). Repertorio y licencias: [LEARNING-REPERTOIRE.md](LEARNING-REPERTOIRE.md). Historial de decisiones y hallazgos: [REDESIGN-PROGRESS.md](REDESIGN-PROGRESS.md).
