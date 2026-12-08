import { randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { createSession, readSession } from "./memory";

const cookie = "spaceship_session";
const ephemeral = randomBytes(32).toString("base64url");

export function getBrowserSession(request: NextRequest) {
  const configured = process.env.SESSION_SIGNING_SECRET;
  const secret = configured && configured.length >= 32 ? configured : ephemeral;
  const existing = readSession(request.cookies.get(cookie)?.value ?? "", secret);
  const created = existing ? undefined : createSession(secret);
  return {
    id: existing ?? created!.sessionId,
    secret,
    attach<T extends NextResponse>(response: T): T {
      if (created) response.cookies.set(cookie, created.token, {
        httpOnly: true, secure: Boolean(process.env.VERCEL) || request.nextUrl.protocol === "https:",
        sameSite: "strict", path: "/", maxAge: created.maxAge,
      });
      return response;
    },
  };
}
