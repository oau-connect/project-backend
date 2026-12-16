export type PaymentSafetyConfig = {
  NODE_ENV: string;
  NOVAC_MOCK: boolean;
  SPLIT_ENABLED: boolean;
  PLATFORM_FEE_APPROVED: boolean;
};

export function paymentSafetyIssues(config: PaymentSafetyConfig): string[] {
  const issues: string[] = [];
  if (config.NODE_ENV === 'production' && config.NOVAC_MOCK) {
    issues.push('NOVAC_MOCK must be false in production');
  }
  if (config.SPLIT_ENABLED && !config.PLATFORM_FEE_APPROVED) {
    issues.push('Payment splitting requires an explicitly approved platform fee');
  }
  return issues;
}

export function effectivePlatformFeePercent(
  config: Pick<PaymentSafetyConfig, 'PLATFORM_FEE_APPROVED'> & { PLATFORM_FEE_PERCENT: number },
): number {
  return config.PLATFORM_FEE_APPROVED ? config.PLATFORM_FEE_PERCENT : 0;
}
