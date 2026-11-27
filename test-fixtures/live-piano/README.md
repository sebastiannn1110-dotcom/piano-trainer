# Grabaciones autorizadas para probar el micrófono

Autor: **Lawrence Fritts, University of Iowa Electronic Music Studios**. La [página oficial de Musical Instrument Samples](https://theremin.music.uiowa.edu/MIS.html) permite descargar y usar estas grabaciones en cualquier proyecto, sin restricciones. La [página de piano](https://theremin.music.uiowa.edu/MISpiano.html) enlaza los originales. Consulta realizada el 27 de noviembre de 2026. Este permiso no se describe como CC0 ni se sustituye por una licencia inventada.

Los 32 WAV contienen los primeros tres segundos de cada original: PCM16/44.1 kHz, promedio aritmético de canales estéreo. Conservan el inicio, ruido y ataque de cada grabación. No se modifican altura, velocidad ni ganancia. Los JSON fijan URL de origen, SHA-256 original y convertido, altura, dinámica y división experimental.

- `sources.json`: 16 grabaciones empleadas para desarrollo.
- `evaluation-sources.json`: ocho grabaciones inicialmente reservadas, pero incorporadas después al diagnóstico y ajuste. **No son evaluación independiente final.**
- `held-out-sources.json`: ocho grabaciones diferentes, reservadas hasta terminar el ajuste; evaluación final pequeña, del mismo instrumento y sala. No prueba generalización a otro piano o teléfono.

Las mezclas y secuencias del benchmark se calculan en memoria alineando ataques y normalizando picos de estos clips. Son sumas de grabaciones de notas individuales, **no interpretaciones reales de un pianista tocando acordes**, ni grabaciones del NUX del usuario. No se añaden audios personales.

Recrear con Python 3 y biblioteca estándar, desde la raíz del proyecto:

```sh
python3 scripts/fetch-live-piano-fixtures.py
```

El instalador comprueba ambos hashes y se detiene si el origen o la conversión difieren. No es necesario ejecutarlo para usar la aplicación: las muestras pequeñas están versionadas, fuera de `public/`, y sólo se usan en pruebas locales. La aplicación no descarga ninguna grabación durante la práctica.
