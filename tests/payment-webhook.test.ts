import { EnrolmentStatus, PaymentEventSource, PaymentStatus } from '@prisma/client';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    payment: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    paymentEvent: { create: jest.fn() },
    enrolment: { update: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const mockNovac = { verifyPayment: jest.fn(), setPaymentResult: jest.fn() };
jest.mock('../src/integrations/novac', () => ({ novacClient: mockNovac }));

import { prisma } from '../src/common/database/prisma';
import { novacClient } from '../src/integrations/novac';
import { verifyAndApplyPayment, recordWebhookEvent } from '../src/modules/payments/payment-processing.service';
import { isAllowedNovacIp, webhook } from '../src/modules/payments/webhook.controller';
import { app } from '../src/app';

const db = prisma as unknown as {
  payment: { findUnique: jest.Mock; findMany: jest.Mock; update: jest.Mock };
  paymentEvent: { create: jest.Mock };
  enrolment: { update: jest.Mock };
  $transaction: jest.Mock;
};

const reference = 'oau-payment-reference-1234';
const paidUntil = new Date(Date.now() + 2 * 86_400_000);
const initialPayment = () => ({
  id: 'payment-id', reference, amountKobo: 30_000, periodDaysGranted: 30,
  status: PaymentStatus.pending, confirmedAt: null, enrolmentId: 'enrolment-id',
  enrolment: { id: 'enrolment-id', status: EnrolmentStatus.pending, paidUntil: null },
});
let currentPayment: any;
let tx: { payment: { findUnique: jest.Mock; update: jest.Mock }; enrolment: { update: jest.Mock }; paymentEvent: { create: jest.Mock } };

function verification(overrides: Record<string, unknown> = {}) {
  return {
    status: 'successful', reference, amountNaira: 300, currency: 'NGN', domain: 'test', raw: { verified: true },
    ...overrides,
  };
}

function setup() {
  currentPayment = initialPayment();
  tx = {
    payment: {
      findUnique: jest.fn(async () => currentPayment),
      update: jest.fn(async ({ data }) => { currentPayment = { ...currentPayment, ...data }; return currentPayment; }),
    },
    enrolment: { update: jest.fn(async ({ data }) => { currentPayment.enrolment = { ...currentPayment.enrolment, ...data }; return currentPayment.enrolment; }) },
    paymentEvent: { create: jest.fn(async () => ({})) },
  };
  db.payment.findUnique.mockImplementation(async () => currentPayment);
  db.payment.update.mockImplementation(async ({ data }) => { currentPayment = { ...currentPayment, ...data }; return currentPayment; });
  db.paymentEvent.create.mockResolvedValue({});
  db.$transaction.mockImplementation(async (callback) => callback(tx));
  mockNovac.verifyPayment.mockResolvedValue(verification());
}

describe('Stage 5 Novac webhook verification and payment lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setup();
  });

  it('confirms a successful payment only after a matching Novac verification', async () => {
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(result.paymentStatus).toBe(PaymentStatus.successful);
    expect(tx.payment.update).toHaveBeenCalledWith({ where: { id: 'payment-id' }, data: { status: PaymentStatus.successful, confirmedAt: expect.any(Date) } });
    expect(tx.enrolment.update).toHaveBeenCalledWith({ where: { id: 'enrolment-id' }, data: { status: EnrolmentStatus.active, paidUntil: expect.any(Date) } });
    expect(db.paymentEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ source: PaymentEventSource.verify }) }));
  });

  it('records a failed verification without granting access', async () => {
    mockNovac.verifyPayment.mockResolvedValue(verification({ status: 'failed' }));
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(result.paymentStatus).toBe(PaymentStatus.failed);
    expect(tx.enrolment.update).not.toHaveBeenCalled();
  });

  it('records an abandoned mock outcome without granting access', async () => {
    mockNovac.verifyPayment.mockResolvedValue(verification({ status: 'abandoned' }));
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(result.paymentStatus).toBe(PaymentStatus.abandoned);
    expect(tx.enrolment.update).not.toHaveBeenCalled();
  });

  it('does not extend the paid period on a duplicate successful webhook', async () => {
    currentPayment = { ...currentPayment, status: PaymentStatus.successful, confirmedAt: new Date(), enrolment: { ...currentPayment.enrolment, status: EnrolmentStatus.active, paidUntil } };
    const first = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    const second = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(first.paymentStatus).toBe(PaymentStatus.successful);
    expect(second.paymentStatus).toBe(PaymentStatus.successful);
    expect(tx.enrolment.update).not.toHaveBeenCalled();
  });

  it('accepts a verified success that arrives after a failed payment result', async () => {
    currentPayment = { ...currentPayment, status: PaymentStatus.failed };
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(result.paymentStatus).toBe(PaymentStatus.successful);
    expect(tx.enrolment.update).toHaveBeenCalledTimes(1);
  });

  it('does not confirm when the verified amount mismatches', async () => {
    mockNovac.verifyPayment.mockResolvedValue(verification({ amountNaira: 299 }));
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(result.paymentStatus).toBe(PaymentStatus.pending);
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.enrolment.update).not.toHaveBeenCalled();
  });

  it('does not confirm when the Novac domain does not match the environment', async () => {
    mockNovac.verifyPayment.mockResolvedValue(verification({ domain: 'live' }));
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify);
    expect(result.paymentStatus).toBe(PaymentStatus.pending);
    expect(tx.enrolment.update).not.toHaveBeenCalled();
  });

  it('logs an unknown webhook reference without attempting verification', async () => {
    db.payment.findUnique.mockResolvedValueOnce(null);
    const found = await recordWebhookEvent('unknown-reference-123456', { notify: 'transaction' });
    expect(found).toBe(false);
    expect(db.paymentEvent.create).toHaveBeenCalledWith({ data: {
      paymentId: null, reference: 'unknown-reference-123456', source: PaymentEventSource.webhook,
      rawPayload: { notify: 'transaction' },
    } });
    expect(novacClient.verifyPayment).not.toHaveBeenCalled();
  });

  it('reverses a previously successful payment and expires its enrolment', async () => {
    currentPayment = { ...currentPayment, status: PaymentStatus.successful, enrolment: { ...currentPayment.enrolment, status: EnrolmentStatus.active, paidUntil } };
    const result = await verifyAndApplyPayment(reference, PaymentEventSource.verify, true);
    expect(result.paymentStatus).toBe(PaymentStatus.reversed);
    expect(tx.payment.update).toHaveBeenCalledWith({ where: { id: 'payment-id' }, data: { status: PaymentStatus.reversed } });
    expect(tx.enrolment.update).toHaveBeenCalledWith({ where: { id: 'enrolment-id' }, data: { status: EnrolmentStatus.refunded, paidUntil: expect.any(Date) } });
  });


  it('acknowledges an unknown webhook reference with HTTP 200', async () => {
    db.payment.findUnique.mockResolvedValueOnce(null);
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await webhook({ ip: '18.233.137.110', body: { notify: 'transaction', notifyType: 'successful', data: { transactionReference: 'unknown-reference-123456' } } } as any, response as any);
    expect(response.status).toHaveBeenCalledWith(200);
    expect(novacClient.verifyPayment).not.toHaveBeenCalled();
  });

  it('rejects a spoofed webhook source IP', async () => {
    expect(isAllowedNovacIp('203.0.113.50')).toBe(false);
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await webhook({ ip: '203.0.113.50', body: {} } as any, response as any);
    expect(response.status).toHaveBeenCalledWith(403);
    expect(isAllowedNovacIp('18.233.137.110')).toBe(true);
  });

  it('configures Express trust proxy with a numeric hop count, never boolean true', () => {
    expect(typeof app.get('trust proxy')).toBe('number');
    expect(app.get('trust proxy')).not.toBe(true);
  });
});
