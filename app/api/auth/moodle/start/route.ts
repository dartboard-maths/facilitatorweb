import { NextRequest, NextResponse } from "next/server";
import {
  identityOriginFromRequest,
  resolveMarketplaceSsoEntryUrl,
  sanitizeNextPath,
} from "../../../../../lib/auth/moodle-sso";

export async function GET(request: NextRequest) {
  const nextPath = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
  const identityOrigin = identityOriginFromRequest({
    queryOrigin: request.nextUrl.searchParams.get("origin"),
    referer: request.headers.get("referer"),
    originHeader: request.headers.get("origin"),
  });
  const callbackUrl = new URL("/api/auth/moodle/callback", request.nextUrl.origin);
  callbackUrl.searchParams.set("next", nextPath);
  if (identityOrigin) {
    callbackUrl.searchParams.set("origin", identityOrigin);
  }

  const ssoEntryUrl = new URL(
    resolveMarketplaceSsoEntryUrl({
      requestHost: request.nextUrl.hostname,
      identityOrigin,
    }),
  );
  ssoEntryUrl.searchParams.set("redirect", callbackUrl.toString());
  ssoEntryUrl.searchParams.set("next", nextPath);

  return NextResponse.redirect(ssoEntryUrl);
}
