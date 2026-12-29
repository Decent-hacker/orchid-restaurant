import { type NextRequest, NextResponse } from "next/server";
import { pagePolicy } from "@/lib/server/security";

/**
 * Gives every page load its own one-time script password. Scripts the site wrote carry it. A script that
 * somebody managed to slip into a page does not, so the browser refuses to run it.
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const policy = pagePolicy(nonce, process.env.NODE_ENV === "development");
  // Replaces anything the visitor sent under this name, then tells the page renderer which nonce to use.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

/** Pages only. API replies are data and get a policy that allows nothing, in lib/server/security.ts. */
export const config = { matcher: ["/((?!api/).*)"] };
