import { isLocalAccess, protectRequest } from "@/core/security/personal-access";
export async function GET(request: Request) {
  const denied = protectRequest(request); if (denied) return denied;
  return Response.json({private:!isLocalAccess(request)}, {headers:{"Cache-Control":"no-store"}});
}
