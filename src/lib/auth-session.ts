import { SignJWT, jwtVerify } from 'jose';

export const SESSION_COOKIE = 'bm_session';
const SESSION_TTL_SECONDS = 60 * 60 * 8;

function secretKey() {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('AUTH_SESSION_SECRET must contain at least 32 bytes');
  }
  return new TextEncoder().encode(secret);
}

export async function createSession(user: { id: string; role: string; mustChangePassword: boolean }) {
  return new SignJWT({ role: user.role, mustChangePassword: user.mustChangePassword })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secretKey());
}

export async function verifySession(token: string) {
  const { payload } = await jwtVerify(token, secretKey(), { algorithms: ['HS256'] });
  if (!payload.sub || typeof payload.role !== 'string') throw new Error('Invalid session');
  return payload;
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_TTL_SECONDS,
};
