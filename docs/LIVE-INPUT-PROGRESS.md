# Micrófono en vivo y giro: estado de entrega

Fecha: 27 de noviembre de 2026. Copia activa: `piano-trainer`. Rama: `review/practice-100-20261126`. Base anterior: `43b58d91fa6f22349831a6b8913a5431f5d03272`. No usar la copia privada original de `nux piano` para mezclar historias.

## Implementación

Se incorporaron captura explícita con AudioWorklet, DSP polifónico en Worker y enrutamiento MIDI/micrófono hacia el evaluador existente. El micrófono funciona localmente en Espera, con calibración, detección estimada, acordes parciales y tratamiento de voces tardías. No se inventan liberaciones, pedal ni velocity. El progreso identifica entrada MIDI, acústica o mixta.

El shell central gira todo el DOM de la aplicación y conserva sus controladores. OSMD, las tres cascadas, teclado, gestos y portales usan coordenadas consistentes. La preferencia no activa captura ni práctica. Los controles permanecen utilizables en móvil y concentración.

Se conservan las 100 canciones, almacenamiento e importación. El perfil web-only sigue sin Python, OMR ni servicios de pago; los motores locales mantienen su función independiente. No se leyeron archivos privados de acceso ni se modificaron recursos de Render.

## Evidencia y comandos

El informe consolidado es [LIVE-INPUT-VALIDATION.md](LIVE-INPUT-VALIDATION.md); contiene resultados ejecutados, capturas y límites. [LIVE-MICROPHONE.md](LIVE-MICROPHONE.md) explica uso y comprobación física. [LIVE-PITCH-ENGINE.md](LIVE-PITCH-ENGINE.md) identifica muestras, mediciones, licencias y fallos de acordes.

Los resultados automáticos nuevos están en `docs/live-input-evidence` y `docs/orientation-evidence`. Las capturas de informes antiguos regeneradas por las pruebas se conservaron privadamente en `.local/live-validation/regression-evidence`; los originales históricos permanecen sin cambios en Git.

Para comprobar la identidad publicada:

```sh
git status --short
git rev-parse HEAD
git ls-remote origin refs/heads/review/practice-100-20261126
```

La entrega final informa el SHA verificado. El recibo local de publicación queda en `.local/live-validation/publication.json`, fuera de Git. El autor usa la dirección noreply verificada de la cuenta.

El servidor habitual se actualizó con la compilación final en `http://localhost:3000`. El supervisor local vuelve a gestionar web y Python; el reinicio se hizo sin trabajos activos y con el registro anterior conservado. Los servidores 3100/3200 se utilizaron exclusivamente para pruebas.

## Límites que permanecen

La entrada acústica es experimental: cinco de siete acordes de la muestra mezclada se reconocen completos; el rango configurado Do3–Do6 no valida todas sus teclas ni todos los dispositivos. No se evalúan ritmo o duración física desde el micrófono. Quedan para el usuario el NUX real, micrófonos físicos, Android e iPad/Safari, pedal acústico y ruido de su habitación. No se ha desplegado esta ampliación en Render.
