import { expect, it } from "vitest";
import { redactServerDiagnostics } from "./diagnostic-redaction";
it("removes paths, signed URLs and credentials from diagnostics while preserving musical data and source provenance", () => {
  const result = redactServerDiagnostics({originalUrl:"https://example.org/music",notes:[{midi:60}],provider:{workerPython:"/opt/audio/bin/python"},diagnostic:{detail:"Error /home/person/private.wav https://example.org/a?token=hidden Authorization:Bearer-secret"}});
  expect(JSON.stringify(result)).not.toMatch(/private.wav|hidden|Bearer-secret|\/opt\//);
  expect(result).toMatchObject({originalUrl:"https://example.org/music",notes:[{midi:60}],provider:{workerPython:"[ruta interna]"}});
});

it("redacts complete Authorization and Cookie header values including whitespace", () => {
  const result = redactServerDiagnostics({diagnostic:{detail:"Authorization: Bearer EXAMPLE_SECRET\nCookie: first=ONE; second=TWO\nPhase: acquisition"}});
  expect(JSON.stringify(result)).not.toMatch(/EXAMPLE_SECRET|ONE|TWO/);
  expect(JSON.stringify(result)).toContain("Phase: acquisition");
});
