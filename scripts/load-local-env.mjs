import nextEnvironment from '@next/env';

/** Standalone changes cwd to its output directory. Load the root environment
 * before launching it, with the same production precedence as Next itself. */
export function loadLocalProductionEnvironment(directory = process.cwd()) {
  return nextEnvironment.loadEnvConfig(directory, false, {
    info() {},
    error() { console.error('No se pudo leer una configuración local de entorno.'); },
  });
}
