import type {
  CreatePayoutAccountInput, CreatePayoutAccountResult, NovacClient,
  NovacPaymentStatus, StartCheckoutInput, StartCheckoutResult, VerifyPaymentResult,
} from './novac.types';

export class NovacMockClient implements NovacClient {
  private readonly outcomes = new Map<string, NovacPaymentStatus>();
  readonly checkouts: StartCheckoutInput[] = [];
  readonly payoutAccounts: CreatePayoutAccountInput[] = [];

  async createPayoutAccount(input: CreatePayoutAccountInput): Promise<CreatePayoutAccountResult> {
    this.payoutAccounts.push(input);
    return { splitPaymentReference: `mock_split_${this.payoutAccounts.length}`, raw: { mock: true } };
  }

  async startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult> {
    this.checkouts.push(input);
    this.outcomes.set(input.reference, 'pending');
    return { reference: input.reference, checkoutUrl: `https://mock.novacpayment.local/checkout/${input.reference}`, raw: { mock: true } };
  }

  /** Developer/test control: set the outcome returned by subsequent verification. */
  setPaymentResult(reference: string, status: NovacPaymentStatus): void {
    if (!this.outcomes.has(reference)) throw new Error('Mock payment reference was not found');
    this.outcomes.set(reference, status);
  }

  async verifyPayment(reference: string): Promise<VerifyPaymentResult> {
    const status = this.outcomes.get(reference);
    if (!status) throw new Error('Mock payment reference was not found');
    const checkout = this.checkouts.find((item) => item.reference === reference);
    if (!checkout) throw new Error('Mock checkout was not found');
    return {
      status, reference, amountNaira: checkout.amountKobo / 100, currency: 'NGN',
      domain: 'test', raw: { mock: true, status, transactionReference: reference },
    };
  }
}
