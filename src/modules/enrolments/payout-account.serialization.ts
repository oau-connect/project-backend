import { env } from '../../common/config/env';

type PayoutAccountRecord = {
  bankCode: string | null;
  accountNumber: string | null;
  accountName: string | null;
  splitPaymentReference: string | null;
} | null;

export function serializePayoutAccount(profile: PayoutAccountRecord) {
  const configured = Boolean(profile?.bankCode && profile.accountNumber && profile.accountName);

  return {
    configured,
    bankCode: profile?.bankCode ?? null,
    accountNumberMasked: profile?.accountNumber
      ? `****${profile.accountNumber.slice(-4)}`
      : null,
    accountName: profile?.accountName ?? null,
    verificationStatus: 'unsupported' as const,
    splitPaymentsEnabled: env.SPLIT_ENABLED,
    splitConfigured: env.SPLIT_ENABLED && Boolean(profile?.splitPaymentReference),
  };
}
