import { NextResponse, type NextRequest } from "next/server";
import { authenticated, publicOrigin } from "@/core/security/personal-access";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const publicPath = path === "/access" || path === "/api/access/login" || path === "/api/health";
  if (!publicPath && !authenticated(request)) {
    if (path.startsWith("/api/")) return NextResponse.json({error:"Accede a Piano Trainer para continuar."}, {status:401, headers:{"Cache-Control":"no-store"}});
    return NextResponse.redirect(new URL("/access", publicOrigin() ?? request.url));
  }
  const response = NextResponse.next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "same-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Permissions-Policy", "midi=(self), camera=(), microphone=(self)");
  return response;
}
// These bounded-body handlers authenticate and validate Origin themselves before reading
// any body. Next 16 Proxy always awaits its cloned body in finally, even when it
// returns an early response. Excluding only these routes avoids buffering uploads.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api/audio/|api/scores/convert/?$|api/feedback/?$).*)"] };
