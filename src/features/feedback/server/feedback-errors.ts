export class FeedbackError extends Error {
  constructor(readonly code:string,readonly publicMessage:string,readonly status:number){super(code);this.name="FeedbackError";}
}
export const invalidRequest = () => new FeedbackError("INVALID_REQUEST","El resumen del intento no es válido. Abre de nuevo el historial y selecciona el intento.",400);
export const invalidResponse = () => new FeedbackError("INVALID_RESPONSE","La respuesta no pudo vincularse a los datos de tu intento. El resumen local sigue disponible; puedes volver a pedir feedback manualmente.",502);
