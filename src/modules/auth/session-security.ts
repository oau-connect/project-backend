import { createHash, timingSafeEqual } from 'node:crypto'

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function refreshTokensMatch(left: string, right: string): boolean {
  const leftHash = Buffer.from(left)
  const rightHash = Buffer.from(right)
  return leftHash.length === rightHash.length && timingSafeEqual(leftHash, rightHash)
}

export function isTrustedOrigin(origin: string | undefined, trustedOrigin: string, production: boolean): boolean {
  if (!origin) return !production
  if (origin.length !== trustedOrigin.length) return false
  const originBuffer = Buffer.from(origin)
  const trustedBuffer = Buffer.from(trustedOrigin)
  return timingSafeEqual(originBuffer, trustedBuffer)
}

export function getRefreshCookieOptions(nodeEnv: string, refreshDays: number) {
  const production = nodeEnv === 'production'
  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? ('none' as const) : ('lax' as const),
    path: '/api/v1/auth',
    maxAge: refreshDays * 24 * 60 * 60 * 1000,
  }
}
