jest.mock('../src/common/config/env', () => ({
  env: {
    FRONTEND_URL: 'https://oau-connect.example.test',
    NOVAC_PUBLIC_KEY: 'test-public-key',
    NOVAC_SECRET_KEY: 'test-secret-key',
  },
}));

import { env } from '../src/common/config/env';
import { NovacRealClient } from '../src/integrations/novac/novac.real-client';

function response(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  } as Response;
}

describe('Novac real client return and verification contracts', () => {
  let fetchMock: jest.MockedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.fn();
    env.FRONTEND_URL = 'https://oau-connect.example.test';
    env.NOVAC_PUBLIC_KEY = 'test-public-key';
    env.NOVAC_SECRET_KEY = 'test-secret-key';
  });

  it('returns hosted checkout to payment status with the generated reference', async () => {
    fetchMock.mockResolvedValue(response({
      status: true,
      data: {
        transactionReference: 'oau-payment-reference-1234',
        paymentRedirectUrl: 'https://checkout.example.test/session',
      },
    }));
    const client = new NovacRealClient(fetchMock);

    await client.startCheckout({
      reference: 'oau-payment-reference-1234',
      amountKobo: 100_000,
      email: 'student@example.test',
      fullName: 'Test Student',
      description: 'Tutorial',
      enrolmentId: 'enrolment-id',
      splitEnabled: false,
      platformFeePercent: 0,
    });

    const [, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(options?.body));
    const redirect = new URL(body.redirectUrl);
    expect(redirect.origin).toBe('https://oau-connect.example.test');
    expect(redirect.pathname).toBe('/payment/status');
    expect(redirect.searchParams.get('reference')).toBe('oau-payment-reference-1234');
    expect(redirect.searchParams.has('status')).toBe(false);
  });

  it.each(['pending', 'verification_pending', 'successful', 'failed', 'abandoned', 'reversed'] as const)(
    'preserves the Novac %s status from server-side verification',
    async (status) => {
      fetchMock.mockResolvedValue(response({
        status: true,
        data: {
          status,
          transactionReference: 'oau-payment-reference-1234',
          amount: 1000,
          currency: 'NGN',
          domain: 'test',
        },
      }));
      const verified = await new NovacRealClient(fetchMock).verifyPayment('oau-payment-reference-1234');
      expect(verified.status).toBe(status);
    },
  );
});
