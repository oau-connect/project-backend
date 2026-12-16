import { EnrolmentStatus, PaymentStatus, TutorialStatus } from '@prisma/client';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    tutorProfile: { findUnique: jest.fn(), upsert: jest.fn() },
    tutorial: { findUnique: jest.fn() },
    enrolment: { findUnique: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn() },
    payment: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const mockNovac = {
  createPayoutAccount: jest.fn(), startCheckout: jest.fn(), verifyPayment: jest.fn(),
};
jest.mock('../src/integrations/novac', () => ({ novacClient: mockNovac }));

import { prisma } from '../src/common/database/prisma';
import { env } from '../src/common/config/env';
import { calculatePlatformFee, getPayoutAccount, savePayoutAccount, startEnrolment } from '../src/modules/enrolments/enrolment.service';
import { NovacMockClient } from '../src/integrations/novac/novac.mock-client';
import { isCheckoutUrlCompatible } from '../src/integrations/novac/checkout-url';

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  tutorProfile: { findUnique: jest.Mock; upsert: jest.Mock };
  tutorial: { findUnique: jest.Mock };
  enrolment: { findUnique: jest.Mock; count: jest.Mock; create: jest.Mock; update: jest.Mock };
  payment: { create: jest.Mock; update: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
  $transaction: jest.Mock;
};

const tutorProfile = { bankCode: '058', accountNumber: '1234567890', accountName: 'Tutor', splitPaymentReference: 'split_ref' };
const tutorial = {
  id: '11111111-1111-4111-8111-111111111111', status: TutorialStatus.published,
  title: 'PHY 101', priceKobo: 10000, billingPeriodDays: 30, capacity: 2,
  tutor: { email: 'tutor@example.com', fullName: 'Tutor Name', phone: null, tutorProfile },
};
const student = { email: 'student@example.com', fullName: 'Student Name', phone: null };
const newEnrolment = { id: '22222222-2222-4222-8222-222222222222', status: EnrolmentStatus.pending, paidUntil: null };
const tx = {
  $queryRaw: jest.fn(),
  tutorial: { findUnique: jest.fn() },
  enrolment: {
    findUnique: db.enrolment.findUnique,
    count: db.enrolment.count,
    create: db.enrolment.create,
    update: db.enrolment.update,
  },
  payment: {
    create: db.payment.create,
    update: db.payment.update,
    findFirst: db.payment.findFirst,
    count: db.payment.count,
  },
};

function setupNewEnrolment() {
  tx.tutorial.findUnique.mockResolvedValue(tutorial);
  db.user.findUnique.mockResolvedValue(student);
  db.enrolment.findUnique.mockResolvedValue(null);
  db.enrolment.count.mockResolvedValue(0);
  db.payment.count.mockResolvedValue(0);
  db.enrolment.create.mockResolvedValue(newEnrolment);
  db.payment.create.mockResolvedValue({ id: 'payment-1' });
  db.payment.update.mockResolvedValue({});
  db.payment.findFirst.mockResolvedValue(null);
  tx.$queryRaw.mockResolvedValue([]);
  db.$transaction.mockImplementation((callback) => callback(tx));
}

describe('Stage 4 enrolment and Novac mock integration', () => {
  let paymentMockClient: NovacMockClient;
  const originalMockMode = env.NOVAC_MOCK;
  afterAll(() => {
    env.NOVAC_MOCK = originalMockMode;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    env.NOVAC_MOCK = true;
    paymentMockClient = new NovacMockClient();
    mockNovac.startCheckout.mockImplementation((input) => paymentMockClient.startCheckout(input));
    mockNovac.verifyPayment.mockImplementation((reference) => paymentMockClient.verifyPayment(reference));
    mockNovac.createPayoutAccount.mockImplementation((input) => paymentMockClient.createPayoutAccount(input));
  });

  it('starts a new enrolment and returns the mock checkout URL', async () => {
    setupNewEnrolment();
    const result = await startEnrolment('student-id', tutorial.id);
    expect(db.enrolment.create).toHaveBeenCalledWith({ data: { tutorialId: tutorial.id, studentId: 'student-id', status: EnrolmentStatus.pending } });
    expect(mockNovac.startCheckout).toHaveBeenCalledWith(expect.objectContaining({ amountKobo: 10000, enrolmentId: newEnrolment.id }));
    expect(result).toEqual(expect.objectContaining({
      enrolmentId: newEnrolment.id,
      reference: expect.any(String),
      checkoutUrl: expect.stringContaining('https://mock.novacpayment.local/checkout/'),
      paymentRequired: true,
      paymentStatus: PaymentStatus.pending,
      reservationExpiresAt: expect.any(Date),
      amountKobo: 10000,
      currency: 'NGN',
    }));
    expect(paymentMockClient.checkouts).toHaveLength(1);
    expect(db.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: PaymentStatus.pending }) }));
  });

  it('reuses an existing pending checkout instead of creating duplicate enrolments or payments', async () => {
    setupNewEnrolment();
    const pendingEnrolment = { ...newEnrolment, status: EnrolmentStatus.pending };
    db.enrolment.findUnique.mockResolvedValue(pendingEnrolment);
    db.payment.findFirst.mockResolvedValue({
      reference: 'existing-reference',
      checkoutUrl: 'https://mock.novacpayment.local/checkout/existing-reference',
      status: PaymentStatus.pending,
      reservationExpiresAt: new Date(Date.now() + 10_000),
      amountKobo: 10000,
      currency: 'NGN',
    });

    const result = await startEnrolment('student-id', tutorial.id);

    expect(result).toEqual({
      enrolmentId: pendingEnrolment.id,
      reference: 'existing-reference',
      checkoutUrl: 'https://mock.novacpayment.local/checkout/existing-reference',
      paymentRequired: true,
      paymentStatus: PaymentStatus.pending,
      reservationExpiresAt: expect.any(Date),
      amountKobo: 10000,
      currency: 'NGN',
    });
    expect(db.enrolment.create).not.toHaveBeenCalled();
    expect(db.payment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('does not reuse a stored mock checkout when the configured client is real', async () => {
    setupNewEnrolment();
    env.NOVAC_MOCK = false;
    db.enrolment.findUnique.mockResolvedValue({ ...newEnrolment, status: EnrolmentStatus.pending });
    db.payment.findFirst.mockResolvedValue({
      reference: 'existing-mock-reference',
      checkoutUrl: 'https://mock.novacpayment.local/checkout/existing-mock-reference',
      status: PaymentStatus.pending,
      reservationExpiresAt: new Date(Date.now() + 10_000),
      amountKobo: tutorial.priceKobo,
      currency: 'NGN',
    });

    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({
      code: 'CHECKOUT_PROVIDER_MISMATCH',
      statusCode: 409,
      details: { reference: 'existing-mock-reference' },
    });

    expect(db.payment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
    expect(db.payment.update).not.toHaveBeenCalled();
  });

  it('does not start a duplicate checkout while the earlier provider initialization is unresolved', async () => {
    setupNewEnrolment();
    db.enrolment.findUnique.mockResolvedValue({ ...newEnrolment, status: EnrolmentStatus.pending });
    db.payment.findFirst.mockResolvedValue({
      reference: 'unresolved-payment-reference',
      checkoutUrl: null,
      status: PaymentStatus.initiated,
      reservationExpiresAt: new Date(Date.now() - 10_000),
      amountKobo: tutorial.priceKobo,
      currency: 'NGN',
    });

    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({
      code: 'CHECKOUT_PENDING',
      statusCode: 409,
      details: { reference: 'unresolved-payment-reference' },
    });

    expect(db.payment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('preserves the reservation and reference when checkout initialization is ambiguous', async () => {
    setupNewEnrolment();
    mockNovac.startCheckout.mockRejectedValue(new Error('provider connection interrupted'));

    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({
      code: 'CHECKOUT_INITIALIZATION_UNCONFIRMED',
      statusCode: 502,
      message: expect.stringContaining('reference:'),
      details: { reference: expect.any(String) },
    });

    expect(db.payment.create).toHaveBeenCalledTimes(1);
    expect(db.payment.update).not.toHaveBeenCalled();
  });

  it('handles a concurrent duplicate enrolment by reusing its checkout when ready', async () => {
    setupNewEnrolment();
    const pendingEnrolment = { ...newEnrolment, status: EnrolmentStatus.pending };
    db.enrolment.findUnique.mockResolvedValue(pendingEnrolment);
    db.payment.findFirst.mockResolvedValue({
      reference: 'existing-reference',
      checkoutUrl: 'https://mock.novacpayment.local/checkout/existing-reference',
      status: PaymentStatus.pending,
      reservationExpiresAt: new Date(Date.now() + 10_000),
      amountKobo: 10000,
      currency: 'NGN',
    });

    const result = await startEnrolment('student-id', tutorial.id);

    expect(result).toEqual({
      enrolmentId: pendingEnrolment.id,
      reference: 'existing-reference',
      checkoutUrl: 'https://mock.novacpayment.local/checkout/existing-reference',
      paymentRequired: true,
      paymentStatus: PaymentStatus.pending,
      reservationExpiresAt: expect.any(Date),
      amountKobo: 10000,
      currency: 'NGN',
    });
    expect(db.payment.create).not.toHaveBeenCalled();
  });

  it('reuses the same enrolment for a renewal within seven days', async () => {
    setupNewEnrolment();
    const existing = { ...newEnrolment, status: EnrolmentStatus.active, paidUntil: new Date(Date.now() + 3 * 86_400_000) };
    db.enrolment.findUnique.mockResolvedValue(existing);
    await startEnrolment('student-id', tutorial.id);
    expect(db.enrolment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).toHaveBeenCalledWith(expect.objectContaining({ enrolmentId: existing.id }));
  });

  it('reuses an existing pending checkout for an active enrolment renewal', async () => {
    setupNewEnrolment();
    const existing = { ...newEnrolment, status: EnrolmentStatus.active, paidUntil: new Date(Date.now() + 3 * 86_400_000) };
    db.enrolment.findUnique.mockResolvedValue(existing);
    db.payment.findFirst.mockResolvedValue({
      reference: 'renewal-reference',
      checkoutUrl: 'https://mock.novacpayment.local/checkout/renewal-reference',
      status: PaymentStatus.pending,
      reservationExpiresAt: new Date(Date.now() + 10_000),
      amountKobo: tutorial.priceKobo,
      currency: 'NGN',
    });

    const result = await startEnrolment('student-id', tutorial.id);

    expect(result).toMatchObject({
      enrolmentId: existing.id,
      reference: 'renewal-reference',
      amountKobo: tutorial.priceKobo,
      currency: 'NGN',
      paymentRequired: true,
    });
    expect(db.payment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('rejects an already-active enrolment with more than seven days remaining', async () => {
    setupNewEnrolment();
    db.enrolment.findUnique.mockResolvedValue({ ...newEnrolment, status: EnrolmentStatus.active, paidUntil: new Date(Date.now() + 10 * 86_400_000) });
    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({ code: 'ALREADY_ACTIVE', statusCode: 409 });
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('rejects a new enrolment when active enrolments fill capacity', async () => {
    setupNewEnrolment();
    db.enrolment.count.mockResolvedValue(2);
    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({ code: 'FULL_CAPACITY', statusCode: 409 });
    expect(db.enrolment.create).not.toHaveBeenCalled();
  });

  it('rejects a new checkout when active enrolments plus valid reservations fill capacity', async () => {
    setupNewEnrolment();
    tx.tutorial.findUnique.mockResolvedValue({ ...tutorial, capacity: 1 });
    db.payment.count.mockResolvedValue(1);

    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({
      code: 'FULL_CAPACITY',
      statusCode: 409,
    });
    expect(db.enrolment.create).not.toHaveBeenCalled();
    expect(db.payment.create).not.toHaveBeenCalled();
  });

  it('activates free enrolment without creating payment data', async () => {
    setupNewEnrolment();
    tx.tutorial.findUnique.mockResolvedValue({ ...tutorial, priceKobo: 0 });
    db.enrolment.create.mockResolvedValue({
      ...newEnrolment,
      status: EnrolmentStatus.active,
      paidUntil: new Date(Date.now() + 30 * 86_400_000),
    });

    const result = await startEnrolment('student-id', tutorial.id);

    expect(result).toMatchObject({
      paymentRequired: false,
      enrolmentStatus: EnrolmentStatus.active,
      paidUntil: expect.any(Date),
    });
    expect(db.payment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('supports unlimited capacity without querying active or reservation counts', async () => {
    setupNewEnrolment();
    tx.tutorial.findUnique.mockResolvedValue({ ...tutorial, capacity: null });

    await startEnrolment('student-id', tutorial.id);

    expect(db.enrolment.count).not.toHaveBeenCalled();
    expect(db.payment.count).not.toHaveBeenCalled();
  });

  it('serializes competing requests so only one paid reservation fills a single seat', async () => {
    setupNewEnrolment();
    tx.tutorial.findUnique.mockResolvedValue({ ...tutorial, capacity: 1 });
    const reservations: unknown[] = [];
    db.payment.create.mockImplementation(async ({ data }) => {
      reservations.push(data);
      return { id: `payment-${reservations.length}` };
    });
    db.payment.count.mockImplementation(async () => reservations.length);

    let tail = Promise.resolve();
    db.$transaction.mockImplementation(async (callback) => {
      const previous = tail;
      let release!: () => void;
      tail = new Promise((resolve) => { release = resolve; });
      await previous;
      try {
        return await callback(tx);
      } finally {
        release();
      }
    });

    const results = await Promise.allSettled([
      startEnrolment('student-one', tutorial.id),
      startEnrolment('student-two', tutorial.id),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(reservations).toHaveLength(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('rejects enrolment for a tutorial that is no longer published', async () => {
    setupNewEnrolment();
    tx.tutorial.findUnique.mockResolvedValue({ ...tutorial, status: TutorialStatus.closed });

    await expect(startEnrolment('student-id', tutorial.id)).rejects.toMatchObject({
      code: 'TUTORIAL_NOT_FOUND',
      statusCode: 404,
    });
    expect(db.enrolment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('calculates platform fee and tutor share using rounded kobo values', () => {
    expect(calculatePlatformFee(10000, 10)).toEqual({ platformFeeKobo: 1000, tutorShareKobo: 9000 });
    expect(calculatePlatformFee(999, 10)).toEqual({ platformFeeKobo: 100, tutorShareKobo: 899 });
    expect(calculatePlatformFee(12345, 12.5)).toEqual({ platformFeeKobo: 1543, tutorShareKobo: 10802 });
  });

  it('returns only the authenticated tutor payout summary with a masked account number', async () => {
    db.tutorProfile.findUnique.mockResolvedValue(tutorProfile);

    const result = await getPayoutAccount('tutor-id');

    expect(db.tutorProfile.findUnique).toHaveBeenCalledWith({
      where: { userId: 'tutor-id' },
      select: {
        bankCode: true,
        accountNumber: true,
        accountName: true,
        splitPaymentReference: true,
      },
    });
    expect(result).toMatchObject({
      configured: true,
      bankCode: '058',
      accountNumberMasked: '****7890',
      accountName: 'Tutor',
      verificationStatus: 'unsupported',
      splitPaymentsEnabled: false,
      splitConfigured: false,
    });
    expect(JSON.stringify(result)).not.toContain('1234567890');
    expect(JSON.stringify(result)).not.toContain('split_ref');
  });

  it('saves payout details locally without creating a split while splitting is disabled', async () => {
    db.user.findUnique.mockResolvedValue({ fullName: 'Tutor Name' });
    db.tutorProfile.findUnique.mockResolvedValue(null);
    db.tutorProfile.upsert.mockResolvedValue({});

    const result = await savePayoutAccount('tutor-id', {
      bank_code: '058',
      account_number: '1234567890',
      account_name: 'Tutor Example',
    });

    expect(mockNovac.createPayoutAccount).not.toHaveBeenCalled();
    expect(db.tutorProfile.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'tutor-id' },
      create: expect.objectContaining({
        bankCode: '058',
        accountNumber: '1234567890',
        accountName: 'Tutor Example',
        splitPaymentReference: null,
      }),
    }));
    expect(result.accountNumberMasked).toBe('****7890');
    expect(result.verificationStatus).toBe('unsupported');
  });

  it('mock client can be driven to successful, failed and abandoned outcomes', async () => {
    const client = paymentMockClient;
    const input = { reference: 'mock-reference-123456', amountKobo: 10000, email: 'a@b.com', fullName: 'A B', description: 'Demo', enrolmentId: 'e1', splitEnabled: false, platformFeePercent: 10 };
    await client.startCheckout(input);
    client.setPaymentResult(input.reference, 'successful');
    expect((await client.verifyPayment(input.reference)).status).toBe('successful');
    client.setPaymentResult(input.reference, 'failed');
    expect((await client.verifyPayment(input.reference)).status).toBe('failed');
    client.setPaymentResult(input.reference, 'abandoned');
    expect((await client.verifyPayment(input.reference)).status).toBe('abandoned');
  });

  it('accepts only HTTPS checkout URLs compatible with the configured client', () => {
    expect(isCheckoutUrlCompatible('https://mock.novacpayment.local/checkout/ref', true)).toBe(true);
    expect(isCheckoutUrlCompatible('https://mock.novacpayment.local/checkout/ref', false)).toBe(false);
    expect(isCheckoutUrlCompatible('https://checkout.example.test/session', false)).toBe(true);
    expect(isCheckoutUrlCompatible('http://checkout.example.test/session', false)).toBe(false);
  });
});
