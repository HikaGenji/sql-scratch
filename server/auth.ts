import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const PASSWORD = process.env.QUACKPAD_PASSWORD ?? '';
// Per-boot secret: sessions simply re-login after a server restart.
const SECRET = randomBytes(32);
export const COOKIE = 'qp_auth';

export const authRequired = PASSWORD.length > 0;

function token(): string {
  return createHmac('sha256', SECRET).update('quackpad-session').digest('hex');
}

export function isAuthenticated(req: Request): boolean {
  if (!authRequired) return true;
  const cookie = (req as Request & { cookies?: Record<string, string> }).cookies?.[COOKIE];
  if (!cookie) return false;
  const expected = Buffer.from(token());
  const got = Buffer.from(cookie);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export function loginHandler(req: Request, res: Response): void {
  const supplied = String((req.body as { password?: string })?.password ?? '');
  const a = Buffer.from(supplied);
  const b = Buffer.from(PASSWORD);
  const ok = authRequired && a.length === b.length && timingSafeEqual(a, b);
  if (!ok) {
    res.status(401).json({ error: 'Invalid password' });
    return;
  }
  res.cookie(COOKIE, token(), { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 });
  res.json({ ok: true });
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/status' || req.path === '/login') {
    next();
    return;
  }
  if (!isAuthenticated(req)) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}
