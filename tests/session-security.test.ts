import { Writable } from 'node:stream'
import pino from 'pino'
import { LOGGER_REDACT_PATHS } from '../src/common/config/logger'
import {
  getRefreshCookieOptions,
  hashRefreshToken,
  isTrustedOrigin,
  refreshTokensMatch,
} from '../src/modules/auth/session-security';

describe('authentication session security', () => {
  it('hashes refresh tokens deterministically with SHA-256', () => {
    expect(hashRefreshToken('refresh-secret')).toHaveLength(64);
    expect(hashRefreshToken('refresh-secret')).toBe(hashRefreshToken('refresh-secret'));
    expect(hashRefreshToken('different-secret')).not.toBe(hashRefreshToken('refresh-secret'));
  });

  it('uses constant-time comparison for refresh-token values', () => {
    expect(refreshTokensMatch('same-value', 'same-value')).toBe(true);
    expect(refreshTokensMatch('same-value', 'other-value')).toBe(false);
  });

  it('rejects untrusted origins in production and rejects mismatched origins', () => {
    expect(isTrustedOrigin(undefined, 'https://app.example.com', true)).toBe(false);
    expect(isTrustedOrigin('https://evil.example.com', 'https://app.example.com', true)).toBe(false);
    expect(isTrustedOrigin('https://app.example.com', 'https://app.example.com', true)).toBe(true);
  });

  it('allows origin-less development requests while requiring explicit origin in production', () => {
    expect(isTrustedOrigin(undefined, 'http://localhost:5173', false)).toBe(true);
  });

  it('uses HttpOnly, host-only cookies with the auth path', () => {
    expect(getRefreshCookieOptions('development', 30)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  });

  it('uses Secure, SameSite=None cookies in production', () => {
    expect(getRefreshCookieOptions('production', 30)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/api/v1/auth',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  });

  it('redacts request cookies and authorization headers from structured logs', () => {
    let output = ''
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        output += chunk.toString()
        callback()
      },
    })
    const logger = pino({ redact: LOGGER_REDACT_PATHS }, destination)

    logger.info({
      req: { headers: { cookie: 'opaque-refresh-value', authorization: 'Bearer opaque-access-value' } },
      password: 'opaque-password',
      passwordHash: 'opaque-hash',
    }, 'auth smoke log')

    expect(output).not.toContain('opaque-refresh-value')
    expect(output).not.toContain('opaque-access-value')
    expect(output).not.toContain('opaque-password')
    expect(output).not.toContain('opaque-hash')
    expect(output.match(/\[Redacted\]/g)).toHaveLength(4)
  })
});
