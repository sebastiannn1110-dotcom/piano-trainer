# Colores por nota

La paleta es opcional y empieza desactivada. El botón **Colores por nota** de la práctica cambia únicamente la presentación. En pantallas estrechas muestra un símbolo compacto con el mismo nombre accesible. En **Ajustes → Vista** se puede activar, elegir el modo, editar los siete colores y pulsar **Restaurar mi paleta**.

| Nota | Color inicial |
|---|---|
| Do / C | Azul `#3B82F6` |
| Re / D | Verde `#22C55E` |
| Mi / E | Fucsia `#D946EF` |
| Fa / F | Lima `#D7F02A` |
| Sol / G | Naranja `#F97316` |
| La / A | Rosa `#F9A8D4` |
| Si / B | Amarillo `#FDE68A` |

**Notas coloreadas** mantiene el color de identidad desde que aparece la nota. **Resaltar al tocar** aplica el relleno musical cuando existe pulsación MIDI o detección acústica activa. **Ambos** combina ambas funciones. El color se repite en todas las octavas; las alturas y nombres no se modifican.

El relleno es identidad musical, no una nota acertada: Re siempre puede ser verde. El objetivo conserva ◎/cursor; la pulsación ● y la detección ≈ se diferencian. La respuesta correcta utiliza ✓ y borde, el error × y contorno rojo. El pedal MIDI mantiene S y trama. Soltar una tecla actualiza el estado físico; el error conserva su duración propia y el pedal puede seguir sosteniendo el sonido. El micrófono conserva la estimación del detector hasta que deja de informarla: esa desaparición nunca se presenta como Note Off ni pedal físico.

Las teclas negras conservan tamaño, orden, posición y base oscura. Sus etiquetas usan una marca del color musical con tinta blanca o negra elegida por contraste. En partitura se colorean únicamente las cabezas identificadas por el modelo/adaptador. Claves, armaduras, silencios y texto conservan sus tintas. Los tonos claros tienen un borde contrastante. En las tres cascadas, I/D siguen indicando mano aunque el relleno pase a indicar nota.

## Escritura y teclas enarmónicas

Do♯ conserva la familia de Do; Re♭, la de Re. El dominio de la partitura proporciona esa escritura a OSMD y las cascadas. Para una tecla física se usa la escritura del objetivo; si varias escrituras comparten la misma tecla, se elige de forma determinista en orden Do–Re–Mi–Fa–Sol–La–Si, con desempate textual. Sin objetivo, el MIDI utiliza la convención estable de sostenidos. Cambiar Do–Re–Mi por C–D–E no cambia la identidad cromática.

## Almacenamiento y límites

La preferencia `presentation.note-colors.v1` está en la tabla `settings` del IndexedDB existente. Sólo se admiten siete valores hexadecimales `#RRGGBB`, activación booleana y los tres modos conocidos. No se almacenan CSS arbitrario ni URLs. Un fallo de almacenamiento mantiene la paleta de la sesión y no afecta práctica o progreso. La integración de copias conserva este ajuste sin invalidar copias antiguas.

El resolvedor y el almacén se encuentran en `src/features/note-colors`. El teclado conserva sus suscriptores por tecla; la cascada recibe invalidaciones del mismo almacén físico y dibuja el intervalo visible. OSMD usa las referencias de nota de dominio y `getNoteheadSVGs()` / `vfnoteIndex` del adaptador de la versión instalada 2.1.2. No se localizan notas mediante coordenadas ni selectores globales del SVG. Cambiar paleta recorre las cabezas ya mapeadas; cada entrada sólo repinta las referencias activas. Los ataques se vinculan mediante los IDs que ya confirmó el evaluador, antes del frame: tocar varios objetivos rápidamente no desplaza el resplandor a otra ocurrencia. Zoom, tema y resize reconstruyen el mapa gráfico y reaplican la presentación sin cambiar objetivos.

No se incorporan listeners MIDI, evaluadores o relojes musicales adicionales. La paleta no llama a OpenAI. El giro sigue siendo presentación y los controles están dentro del shell ya utilizado por la aplicación.

## Comprobaciones

```sh
npx vitest run src/features/note-colors src/features/keyboard/ui/virtual-keyboard.test.tsx src/features/score/infrastructure/osmd-score-renderer.test.ts --maxWorkers=1
npm run test:e2e:dev -- e2e-dev/note-colors.spec.ts
npm run test:e2e:run -- e2e/note-colors.spec.ts --workers=1
```

Los tests de navegador usan OSMD, Canvas y geometría reales con paquetes MIDI simulados. No acreditan un NUX físico ni Safari/iPad real. La matriz y capturas de esta ampliación se guardan en `docs/note-color-evidence`; el informe integrado registra la versión, comandos y resultados finales.

### Evidencia de desarrollo

En el servidor de desarrollo con Strict Mode se ejecutaron los nueve casos iniciales de `e2e/note-colors.spec.ts`: **9/9 aprobados**. La prueba adicional de dos ataques mantenidos antes del mismo frame detectó una asociación visual incorrecta; se corrigió usando los IDs del resultado existente. Ese décimo caso pasó posteriormente, también al cambiar a cascada y regresar a partitura con las teclas todavía mantenidas. La ejecución conjunta y de producción se registra en el informe integrado.

La regresión focal de paleta, teclado, OSMD, vista de partitura y controlador de ritmo pasó **54/54**. Después de ampliar la aserción sobre ataques ligados a IDs, el archivo unitario de OSMD volvió a pasar **13/13**. TypeScript y ESLint de los archivos modificados pasaron.

Las cuatro matrices geométricas cubren 32 combinaciones: Partitura, Clásica, Perspectiva y Manos separadas; giro normal y 180°; portátil, tablet y móvil. Las capturas de práctica usan **Pequeño nocturno**, con ambas manos, y las del error muestran un Re verde con un contorno rojo y × después de Note Off. La máxima desviación medida entre centro de barra y centro de tecla fue **0,274 píxeles**. Esto mide geometría de Chromium con MIDI simulado; no sustituye la comprobación física del instrumento.
