import type { Request, Response } from 'express';
import { signupSchema, loginSchema } from './auth.validation';
import * as authService from './auth.service';
import { env } from '../../common/config/env';
import { getRefreshCookieOptions, isTrustedOrigin } from './session-security';

const REFRESH_COOKIE = 'refresh_token'

function refreshCookieOptions() {
  return getRefreshCookieOptions(env.NODE_ENV, env.REFRESH_TOKEN_DAYS)
}

function readRefreshCookie(req: Request): string | null {
  const cookie = req.headers.cookie
  if (!cookie) return null
  for (const part of cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === REFRESH_COOKIE) {
      try {
        return decodeURIComponent(rest.join('='))
      } catch {
        return null
      }
    }
  }
  return null
}

function verifyRequestOrigin(req: Request): boolean {
  const origin = req.header('origin')
  return isTrustedOrigin(origin, env.FRONTEND_URL, env.NODE_ENV === 'production')
}

function setRefreshCookie(res: Response, refreshToken: string) {
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions())
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: env.NODE_ENV === 'production' ? ('none' as const) : ('lax' as const),
    path: '/api/v1/auth',
  })
}

export async function signup(req: Request, res: Response): Promise<void> {
  const input = signupSchema.parse(req.body);
  const data = await authService.signup(input);
  setRefreshCookie(res, data.refreshToken)
  const { refreshToken: _refreshToken, ...responseData } = data
  void _refreshToken
  res.status(201).json({ success: true, data: responseData });
}

export async function login(req: Request, res: Response): Promise<void> {
  const input = loginSchema.parse(req.body);
  const data = await authService.login(input);
  setRefreshCookie(res, data.refreshToken)
  const { refreshToken: _refreshToken, ...responseData } = data
  void _refreshToken
  res.status(200).json({ success: true, data: responseData });
}

export async function refresh(req: Request, res: Response): Promise<void> {
  if (!verifyRequestOrigin(req)) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Refresh request origin is not allowed' } })
    return
  }
  const refreshToken = readRefreshCookie(req)
  if (!refreshToken) {
    res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Refresh session is required' } })
    return
  }
  const data = await authService.refresh(refreshToken)
  setRefreshCookie(res, data.refreshToken)
  const { refreshToken: _refreshToken, ...responseData } = data
  void _refreshToken
  res.status(200).json({ success: true, data: responseData })
}

export async function logout(req: Request, res: Response): Promise<void> {
  if (!verifyRequestOrigin(req)) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Logout request origin is not allowed' } })
    return
  }
  const refreshToken = readRefreshCookie(req)
  if (refreshToken) await authService.logout(refreshToken)
  clearRefreshCookie(res)
  res.status(200).json({ success: true, data: { loggedOut: true } })
}
