import { EnrolmentStatus, PaymentStatus, TutorialStatus } from '@prisma/client';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    tutorProfile: { findUnique: jest.fn(), upsert: jest.fn() },
    tutorial: { findUnique: jest.fn() },
    enrolment: { findUnique: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn() },
    payment: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const mockNovac = {
  createPayoutAccount: jest.fn(), startCheckout: jest.fn(), verifyPayment: jest.fn(),
};
jest.mock('../src/integrations/novac', () => ({ novacClient: mockNovac }));

import { prisma } from '../src/common/database/prisma';
import { calculatePlatformFee, startEnrolment } from '../src/modules/enrolments/enrolment.service';
import { NovacMockClient } from '../src/integrations/novac/novac.mock-client';

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  tutorial: { findUnique: jest.Mock };
  enrolment: { findUnique: jest.Mock; count: jest.Mock; create: jest.Mock; update: jest.Mock };
  payment: { create: jest.Mock; update: jest.Mock; findFirst: jest.Mock };
};

const tutorProfile = { bankCode: '058', accountNumber: '1234567890', accountName: 'Tutor', splitPaymentReference: 'split_ref' };
const tutorial = {
  id: '11111111-1111-4111-8111-111111111111', status: TutorialStatus.published,
  title: 'PHY 101', priceKobo: 10000, billingPeriodDays: 30, capacity: 2,
  tutor: { email: 'tutor@example.com', fullName: 'Tutor Name', phone: null, tutorProfile },
};
const student = { email: 'student@example.com', fullName: 'Student Name', phone: null };
const newEnrolment = { id: '22222222-2222-4222-8222-222222222222', status: EnrolmentStatus.pending, paidUntil: null };

function setupNewEnrolment() {
  db.tutorial.findUnique.mockResolvedValue(tutorial);
  db.user.findUnique.mockResolvedValue(student);
  db.enrolment.findUnique.mockResolvedValue(null);
  db.enrolment.count.mockResolvedValue(0);
  db.enrolment.create.mockResolvedValue(newEnrolment);
  db.payment.create.mockResolvedValue({ id: 'payment-1' });
  db.payment.update.mockResolvedValue({});
  db.payment.findFirst.mockResolvedValue(null);
}

describe('Stage 4 enrolment and Novac mock integration', () => {
  let paymentMockClient: NovacMockClient;
  beforeEach(() => {
    jest.clearAllMocks();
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
    expect(result).toEqual({ enrolmentId: newEnrolment.id, reference: expect.any(String), checkoutUrl: expect.stringContaining('https://mock.novacpayment.local/checkout/') });
    expect(paymentMockClient.checkouts).toHaveLength(1);
    expect(db.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: PaymentStatus.pending }) }));
  });

  it('reuses an existing pending checkout instead of creating duplicate enrolments or payments', async () => {
    setupNewEnrolment();
    const pendingEnrolment = { ...newEnrolment, status: EnrolmentStatus.pending };
    db.enrolment.findUnique.mockResolvedValue(pendingEnrolment);
    db.payment.findFirst.mockResolvedValue({
      reference: 'existing-reference',
      checkoutUrl: 'https://checkout.example.test/session',
      status: PaymentStatus.pending,
    });

    const result = await startEnrolment('student-id', tutorial.id);

    expect(result).toEqual({
      enrolmentId: pendingEnrolment.id,
      reference: 'existing-reference',
      checkoutUrl: 'https://checkout.example.test/session',
    });
    expect(db.enrolment.create).not.toHaveBeenCalled();
    expect(db.payment.create).not.toHaveBeenCalled();
    expect(mockNovac.startCheckout).not.toHaveBeenCalled();
  });

  it('handles a concurrent duplicate enrolment by reusing its checkout when ready', async () => {
    setupNewEnrolment();
    const pendingEnrolment = { ...newEnrolment, status: EnrolmentStatus.pending };
    db.enrolment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(pendingEnrolment);
    db.enrolment.create.mockRejectedValue({ code: 'P2002' });
    db.payment.findFirst.mockResolvedValue({
      reference: 'existing-reference',
      checkoutUrl: 'https://checkout.example.test/session',
      status: PaymentStatus.pending,
    });

    const result = await startEnrolment('student-id', tutorial.id);

    expect(result).toEqual({
      enrolmentId: pendingEnrolment.id,
      reference: 'existing-reference',
      checkoutUrl: 'https://checkout.example.test/session',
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

  it('rejects enrolment for a tutorial that is no longer published', async () => {
    setupNewEnrolment();
    db.tutorial.findUnique.mockResolvedValue({ ...tutorial, status: TutorialStatus.closed });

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
});
