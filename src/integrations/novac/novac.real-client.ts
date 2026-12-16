import { env } from '../../common/config/env';
import type {
  CreatePayoutAccountInput, CreatePayoutAccountResult, NovacClient,
  StartCheckoutInput, StartCheckoutResult, VerifyPaymentResult,
} from './novac.types';

const BASE_URL = 'https://api.novacpayment.com';
// Keep Novac credential selection in one place; confirm these choices with live test keys.
const NOVAC_CALL_KEYS = { createPayoutAccount: 'secret', startCheckout: 'public', verifyPayment: 'secret' } as const;

async function request<T>(
  fetcher: typeof fetch,
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
  key: 'public' | 'secret' = 'public',
): Promise<T> {
  const apiKey = key === 'public' ? env.NOVAC_PUBLIC_KEY : env.NOVAC_SECRET_KEY;
  if (!apiKey) throw new Error(`Missing ${key === 'public' ? 'NOVAC_PUBLIC_KEY' : 'NOVAC_SECRET_KEY'}`);
  const response = await fetcher(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Novac request failed (${response.status}): ${JSON.stringify(payload)}`);
  return payload as T;
}

interface NovacEnvelope<T> { status?: boolean; message?: string; data: T }
interface PayoutAccountData { split_payment_reference: string }
interface CheckoutData { transactionReference: string; paymentRedirectUrl: string }
interface VerifyData {
  status: 'pending' | 'verification_pending' | 'successful' | 'failed' | 'abandoned' | 'reversed';
  transactionReference: string;
  amount: number;
  chargedAmount?: number;
  currency: string;
  domain: 'live' | 'test';
  channel?: string;
  transactionFee?: number;
}

function names(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') || parts[0] || '' };
}

export class NovacRealClient implements NovacClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async createPayoutAccount(input: CreatePayoutAccountInput): Promise<CreatePayoutAccountResult> {
    const payload = await request<NovacEnvelope<PayoutAccountData[]>>(this.fetcher, '/api/v1/split-payment', 'POST', [{
      split_name: input.accountName,
      bank_code: input.bankCode,
      account_number: input.accountNumber,
      split_type: 'percent',
      split_value: 100 - input.platformFeePercent,
    }], NOVAC_CALL_KEYS.createPayoutAccount);
    const splitPaymentReference = payload.data?.[0]?.split_payment_reference;
    if (typeof splitPaymentReference !== 'string' || !splitPaymentReference) {
      throw new Error('Novac split-payment response did not include split_payment_reference');
    }
    return { splitPaymentReference, raw: payload };
  }

  async startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult> {
    const { firstName, lastName } = names(input.fullName);
    const redirectUrl = new URL('/payment/status', env.FRONTEND_URL);
    redirectUrl.searchParams.set('reference', input.reference);
    const payload = await request<NovacEnvelope<CheckoutData>>(this.fetcher, '/api/v1/initiate', 'POST', {
      transactionReference: input.reference,
      amount: input.amountKobo / 100,
      currency: 'NGN',
      redirectUrl: redirectUrl.toString(),
      checkoutCustomerData: { email: input.email, firstName, lastName, ...(input.phone ? { phoneNumber: input.phone } : {}) },
      checkoutCustomizationData: { paymentDescription: input.description.slice(0, 255), checkoutModalTitle: 'OAU Connect' },
      metaData: JSON.stringify({ enrolmentId: input.enrolmentId }),
      ...(input.splitEnabled && input.splitPaymentReference ? { splitPaymentTransactionInfo: {
        use_preconfiguration: false,
        splitDetails: [{ split_reference_code: input.splitPaymentReference, split_type: 'percent', split_value: 100 - input.platformFeePercent }],
      } } : {}),
    }, NOVAC_CALL_KEYS.startCheckout);
    if (payload.status !== true || typeof payload.data?.paymentRedirectUrl !== 'string') {
      throw new Error('Novac checkout response did not include paymentRedirectUrl');
    }
    return { reference: input.reference, checkoutUrl: payload.data.paymentRedirectUrl, raw: payload };
  }

  async verifyPayment(reference: string): Promise<VerifyPaymentResult> {
    const payload = await request<NovacEnvelope<VerifyData>>(
      this.fetcher,
      `/api/v1/checkout/${encodeURIComponent(reference)}/verify`,
      'GET',
      undefined,
      NOVAC_CALL_KEYS.verifyPayment,
    );
    return {
      status: payload.data.status,
      reference: payload.data.transactionReference,
      amountNaira: payload.data.amount,
      currency: payload.data.currency,
      domain: payload.data.domain,
      raw: payload,
    };
  }
}
