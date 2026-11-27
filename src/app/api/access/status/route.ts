import { serverFeatures } from "@/core/server/server-profile";
import { isLocalAccess, protectRequest } from "@/core/security/personal-access";
export async function GET(request: Request) {
  const denied = protectRequest(request); if (denied) return denied;
  return Response.json({private:!isLocalAccess(request),serverFeatures:serverFeatures()}, {headers:{"Cache-Control":"no-store"}});
}
