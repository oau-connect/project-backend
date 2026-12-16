import { effectivePlatformFeePercent, paymentSafetyIssues } from '../src/common/config/payment-safety';

const safeDefaults = {
  NODE_ENV: 'development',
  NOVAC_MOCK: true,
  SPLIT_ENABLED: false,
  PLATFORM_FEE_APPROVED: false,
};

describe('payment environment safety', () => {
  it('allows the configured development mock without enabling payment splitting', () => {
    expect(paymentSafetyIssues(safeDefaults)).toEqual([]);
  });

  it('rejects mock Novac in production', () => {
    expect(paymentSafetyIssues({
      ...safeDefaults,
      NODE_ENV: 'production',
    })).toContain('NOVAC_MOCK must be false in production');
  });

  it('requires explicit fee approval before enabling payment splitting', () => {
    expect(paymentSafetyIssues({
      ...safeDefaults,
      SPLIT_ENABLED: true,
    })).toContain('Payment splitting requires an explicitly approved platform fee');
  });

  it('allows splitting only when its fee configuration is explicitly approved', () => {
    expect(paymentSafetyIssues({
      ...safeDefaults,
      SPLIT_ENABLED: true,
      PLATFORM_FEE_APPROVED: true,
    })).toEqual([]);
  });

  it('does not apply the provisional percentage until explicitly approved', () => {
    expect(effectivePlatformFeePercent({
      PLATFORM_FEE_PERCENT: 10,
      PLATFORM_FEE_APPROVED: false,
    })).toBe(0);
    expect(effectivePlatformFeePercent({
      PLATFORM_FEE_PERCENT: 10,
      PLATFORM_FEE_APPROVED: true,
    })).toBe(10);
  });
});
