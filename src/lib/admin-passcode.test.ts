import { afterEach, describe, expect, it } from 'vitest';
import {
  loginRateLimited,
  mintAdminToken,
  passcodeMatches,
  recordLoginFailure,
  verifyAdminToken,
} from './admin-passcode';

afterEach(() => {
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_SESSION_SECRET;
});

describe('admin passcode', () => {
  it('matches only the configured password', () => {
    process.env.ADMIN_PASSWORD = 'correct horse battery staple';
    expect(passcodeMatches('correct horse battery staple')).toBe(true);
    expect(passcodeMatches('correct horse battery')).toBe(false);
    expect(passcodeMatches('')).toBe(false);
  });

  it('never matches when unconfigured', () => {
    expect(passcodeMatches('anything')).toBe(false);
    expect(mintAdminToken()).toBeNull();
    expect(verifyAdminToken('v1.9999999999999.deadbeef')).toBe(false);
  });

  it('mints tokens that verify until expiry', () => {
    process.env.ADMIN_PASSWORD = 'pw';
    const now = 1_700_000_000_000;
    const token = mintAdminToken(now)!;
    expect(verifyAdminToken(token, now)).toBe(true);
    expect(verifyAdminToken(token, now + 8 * 24 * 60 * 60 * 1000)).toBe(false);
  });

  it('rejects tampered tokens and tokens from a rotated password', () => {
    process.env.ADMIN_PASSWORD = 'pw-one';
    const token = mintAdminToken()!;
    expect(verifyAdminToken(token.replace(/.$/, '0'))).toBe(false);
    expect(verifyAdminToken('garbage')).toBe(false);
    expect(verifyAdminToken(undefined)).toBe(false);
    process.env.ADMIN_PASSWORD = 'pw-two';
    expect(verifyAdminToken(token)).toBe(false);
  });

  it('rate limits repeated failures per IP', () => {
    const ip = '203.0.113.9';
    const now = 1_700_000_000_000;
    for (let i = 0; i < 8; i++) recordLoginFailure(ip, now);
    expect(loginRateLimited(ip, now)).toBe(true);
    expect(loginRateLimited(ip, now + 16 * 60 * 1000)).toBe(false);
    expect(loginRateLimited('203.0.113.10', now)).toBe(false);
  });
});

