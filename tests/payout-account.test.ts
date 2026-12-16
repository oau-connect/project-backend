import request from 'supertest';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { app } from '../src/app';
import { env } from '../src/common/config/env';

jest.mock('../src/common/database/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    tutorProfile: { findUnique: jest.fn(), upsert: jest.fn() },
  },
}));

jest.mock('../src/integrations/novac', () => ({
  novacClient: {
    createPayoutAccount: jest.fn(),
    startCheckout: jest.fn(),
    verifyPayment: jest.fn(),
  },
}));

import { prisma } from '../src/common/database/prisma';

const db = prisma as unknown as {
  tutorProfile: { findUnique: jest.Mock };
};
const tutorId = 'b6a3d6b0-1d8d-4a0d-8a53-1acbf4b50a11';
const token = (role: UserRole, subject = tutorId) =>
  jwt.sign({ role }, env.JWT_SECRET, { subject });

describe('tutor payout account API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns only the signed-in tutor account summary with a masked number', async () => {
    db.tutorProfile.findUnique.mockResolvedValue({
      bankCode: '058',
      accountNumber: '1234567890',
      accountName: 'Tutor Example',
      splitPaymentReference: 'provider-reference',
    });

    const response = await request(app).get('/api/v1/tutor/payout-account')
      .set('Authorization', `Bearer ${token(UserRole.tutor)}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      configured: true,
      bankCode: '058',
      accountNumberMasked: '****7890',
      accountName: 'Tutor Example',
      verificationStatus: 'unsupported',
    });
    expect(JSON.stringify(response.body.data)).not.toContain('1234567890');
    expect(JSON.stringify(response.body.data)).not.toContain('provider-reference');
    expect(db.tutorProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: tutorId },
    }));
  });

  it('denies payout account access to non-tutor roles', async () => {
    const response = await request(app).get('/api/v1/tutor/payout-account')
      .set('Authorization', `Bearer ${token(UserRole.student)}`);

    expect(response.status).toBe(403);
    expect(db.tutorProfile.findUnique).not.toHaveBeenCalled();
  });
});
