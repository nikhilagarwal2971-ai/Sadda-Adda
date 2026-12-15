import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "nx_session";
export interface SessionPayload { sub: string; email: string; name?: string }

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    if (process.env.NODE_ENV === "production" && !process.env.NEXUS_ALLOW_DEV_SECRET) {
      throw new Error("AUTH_SECRET (at least 32 characters) must be set in production");
    }
    return new TextEncoder().encode("nexus-dev-secret-change-me-0123456789abcdef");
  }
  return new TextEncoder().encode(s);
}

export async function signSession(p: SessionPayload): Promise<string> {
  return new SignJWT({ email: p.email, name: p.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(p.sub)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secret());
}

export async function verifySession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (!payload.sub) return null;
    return { sub: payload.sub, email: String(payload.email ?? ""), name: payload.name ? String(payload.name) : undefined };
  } catch {
    return null;
  }
}
