/** Public-origin diagnostics explain failures without exposing server layout or credentials. */
function redact(value: string): string {
  return value.replace(/\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=][^\r\n]*/gi,"[credencial omitida]")
    .replace(/https?:\/\/[^\s"'<>]+/gi,"[URL omitida]")
    .replace(/\b(?:Bearer\s+\S+|(?:authorization|cookie|token|secret|signature)\s*[:=]\s*[^\s,;]+)/gi,"[credencial omitida]")
    .replace(/\/(?:home|root|appdata|app|opt|tmp|usr|var|workspace)\/[^\s"'<>),;]+/g,"[ruta interna]")
    .replace(/[A-Z]:\\[^\r\n"'<>]+/gi,"[ruta interna]");
}
export function redactServerDiagnostics(value: unknown, diagnostic = false): unknown {
  if (typeof value === "string") return diagnostic ? redact(value) : value;
  if (Array.isArray(value)) return value.map(item => redactServerDiagnostics(item,diagnostic));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,
    redactServerDiagnostics(item,diagnostic || ["diagnostic","provider","detail","error","path","workerPython","exception"].includes(key))]));
  return value;
}
