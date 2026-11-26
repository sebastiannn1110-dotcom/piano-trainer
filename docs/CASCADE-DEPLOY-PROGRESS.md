# Cascada, presentación y preparación de publicación

Solicitud vigente: ampliar el rediseño local, publicar el proyecto completo en el repositorio autorizado y preparar Render sin desplegar ni crear recursos facturables.

## Estado de implementación

- Auditoría: raíz Git correcta, rama main, historial existente conservado. Destino GitHub consultado: sin referencias remotas. Trabajo previo preservado.
- Cascada Canvas2D desde Score/timeline: comparte controladores musicales y geometría física del teclado. Preferencias independientes (vista, nombres y octavas) en IndexedDB y copia de biblioteca.
- Integración: Partitura/Cascada, Do–Re–Mi/C–D–E, posición y sesión compartidas. El renderizado gráfico ya no suspende una sesión válida al reconstruir la vista.
- Pentagrama: contexto de claves/armadura/compás fuera del SVG y seguimiento con destinos deduplicados. Exploración manual conservada.
- Acceso personal: contraseña derivada con scrypt, sesión HMAC de 12 horas, cookie Secure/HttpOnly/SameSite, comprobación de Origin/Host, límites globales de operaciones. Producción falla cerrada sin configuración.
- Docker: construido y comprobado, también desde clon limpio; Next standalone y Python loopback supervisados. No se ha aplicado ningún despliegue.
- Publicación: revisión automática de archivos actuales e historial sin coincidencias de secretos ni medios privados rastreados. Capturas antiguas de diagnóstico de audio personal excluidas y conservadas localmente.

## Evidencia final

Las cifras definitivas, capturas y alcance de las comprobaciones están en [CASCADE-DEPLOY-VALIDATION.md](CASCADE-DEPLOY-VALIDATION.md). Navegador, traslado entre orígenes, contenedor y mediciones están completados; la publicación tiene la decisión pendiente indicada al final.

MIDI de las pruebas automáticas es simulado. La comprobación física con NUX y la ejecución real en Render no están realizadas.

## Actualización tras integración

- Next actualizado de 16.3.2 a 16.4.6 y herramientas transitivas compatibles; npm informa cero vulnerabilidades (producción y desarrollo).
- 586 pruebas unitarias aprobadas en ejecución completa serializada, incluido el control OMR añadido al cierre.
- 15 escenarios de cascada ejercitados en desarrollo; 16 capturas reales. Traslado de biblioteca entre 127.0.0.1 y localhost aprobado por UI con audio sintético y preferencias.
- Correcciones de revisión: pausar al ocultar pestaña, layout 1280×720, alineación móvil, redacción de cabeceras completas, límite de carga simultánea y cancelación reconocida por ruta (no por query).
- `git push --dry-run origin main` aprobado por el remoto. Aún no se ha publicado el código; falta la autorización concreta sobre los metadatos personales del historial.

## Cierre local

Implementación guardada en `27b1268`; 586 pruebas unitarias aprobadas también desde clon limpio. Navegador: 49 escenarios verificados (48 + 1 repetición focalizada tras sincronizar el frame de pausa), 8 de audio, 2 de Strict Mode y 13 de acceso. Docker: 12/12 tanto con 4 GiB como con 2 GiB y 12/12 adicionales desde la imagen construida del clon limpio; Blueprint final 1c-2g. Ver CASCADE-DEPLOY-VALIDATION.md y RENDER-VALIDATION.md.

Única decisión pendiente de publicación: se preguntó si se autoriza exponer el correo de autor contenido en el historial original. Sin respuesta todavía; no ejecutar push ni reescribir ese historial. No se desplegó en Render.
