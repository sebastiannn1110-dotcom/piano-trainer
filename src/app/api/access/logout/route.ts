import { NextResponse } from "next/server";
import { protectRequest, SESSION_COOKIE } from "@/core/security/personal-access";
export async function POST(request: Request) {
  const denied = protectRequest(request); if (denied) return denied;
  const response = NextResponse.json({ok:true}, {headers:{"Cache-Control":"no-store"}});
  response.cookies.set(SESSION_COOKIE, "", {httpOnly:true, secure:true, sameSite:"strict", path:"/", maxAge:0});
  return response;
}
