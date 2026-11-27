# Ampliación multimedia — checkpoint

Implementados: inspección FFprobe, contenedores ampliados, selección de pista y fragmento para fuentes largas, entradas claras archivo/directo/plataforma, extractores limitados Vimeo/SoundCloud, errores específicos y compatibilidad de backups personales >100 registros. Sin cambio de motor ni API de pago; Docker reutiliza las dependencias fijadas.

Comprobado: 37 tests Python (13 subcasos de contenedores reales), 20 unitarias TypeScript, 8 escenarios E2E existentes en desarrollo más el nuevo caso multipista aprobado focalizadamente. FFmpeg extrae la pista elegida; Basic Pitch obtiene Do/Re/Mi y OSMD muestra la notación. Originales y offsets conservados. Red real Vimeo requiere sesión; YouTube obtiene metadatos y falla en CDN HTTP403. Sin eludir restricciones. SoundCloud sólo validado con metadatos simulados.

Detalles y comandos: [media-expansion-validation.md](media-expansion-validation.md). Evidencias públicas sólo de material sintético o metadatos redactados; medios descargados, DB y logs quedan en .local y no se publican.

Pendiente a cargo de integración: ejecutar las regresiones finales de producción y Docker sobre el conjunto final del proyecto. No hay cambios de configuración Docker necesarios por estos formatos.
