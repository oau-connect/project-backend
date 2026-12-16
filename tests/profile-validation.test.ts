import { profileSchemaForRole } from '../src/modules/profiles/profile.validation';

describe('tutor profile validation', () => {
  it('keeps payout fields exclusive to the payout-account endpoint', () => {
    expect(profileSchemaForRole('tutor').safeParse({
      bank_code: '058',
      account_number: '1234567890',
      account_name: 'Tutor Example',
    }).success).toBe(false);
  });

  it('continues to accept supported tutor profile fields', () => {
    expect(profileSchemaForRole('tutor').safeParse({ bio: 'A short tutor bio' }).success).toBe(true);
  });
});
