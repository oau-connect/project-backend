export type NovacPaymentStatus =
  | 'pending'
  | 'verification_pending'
  | 'successful'
  | 'failed'
  | 'abandoned'
  | 'reversed';

export interface StartCheckoutInput {
  reference: string;
  amountKobo: number;
  email: string;
  fullName: string;
  phone?: string | null;
  description: string;
  enrolmentId: string;
  splitPaymentReference?: string | null;
  splitEnabled: boolean;
  platformFeePercent: number;
}

export interface StartCheckoutResult {
  reference: string;
  checkoutUrl: string;
  raw: unknown;
}

export interface CreatePayoutAccountInput {
  displayName: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  platformFeePercent: number;
}

export interface CreatePayoutAccountResult {
  splitPaymentReference: string;
  raw: unknown;
}

export interface VerifyPaymentResult {
  status: NovacPaymentStatus;
  reference: string;
  amountNaira: number;
  currency: string;
  domain: 'test' | 'live' | string;
  raw: unknown;
}

export interface NovacClient {
  createPayoutAccount(input: CreatePayoutAccountInput): Promise<CreatePayoutAccountResult>;
  startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult>;
  verifyPayment(reference: string): Promise<VerifyPaymentResult>;
  setPaymentResult?(reference: string, status: NovacPaymentStatus): void;
}
