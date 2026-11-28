import { protectRequest } from "@/core/security/personal-access";
import { feedbackConfiguration } from "@/features/feedback/server/feedback-config";
import { FeedbackError } from "@/features/feedback/server/feedback-errors";
import { parseFeedbackRequest, readFeedbackBody } from "@/features/feedback/server/feedback-request";
import { feedbackService } from "@/features/feedback/server/feedback-service";

export const runtime="nodejs";
const headers={"Cache-Control":"no-store"};
export async function GET(request:Request):Promise<Response>{
  const denied=protectRequest(request);if(denied)return denied;
  return Response.json(feedbackConfiguration(),{headers});
}
export async function POST(request:Request):Promise<Response>{
  const denied=protectRequest(request);if(denied)return denied;
  if(request.headers.get("x-piano-feedback")!=="1")return Response.json({code:"EXPLICIT_REQUEST_REQUIRED",message:"Usa el botón Pedir feedback IA de la aplicación."},{status:403,headers});
  try{
    const configuration=feedbackConfiguration();
    const input=parseFeedbackRequest(await readFeedbackBody(request,configuration.limits.inputBytes));
    return Response.json(await feedbackService.request(input,configuration),{headers});
  }catch(error){
    if(error instanceof FeedbackError)return Response.json({code:error.code,message:error.publicMessage},{status:error.status,headers});
    return Response.json({code:"FEEDBACK_FAILED",message:"No se pudo preparar el feedback. El resumen local sigue disponible."},{status:500,headers});
  }
}
