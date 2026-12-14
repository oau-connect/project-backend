import {
  serializeStudentProfile,
  serializeTutorProfile,
  serializeUserProfile,
} from '../src/modules/profiles/profile.serialization'

describe('safe profile serialization', () => {
  it('keeps allowed tutor profile fields and omits payout details', () => {
    const profile = {
      userId: 'tutor-id',
      displayName: 'Synthetic Tutor',
      bio: 'Profile bio',
      isVerified: false,
      bankCode: 'private-bank',
      accountNumber: 'private-account',
      accountName: 'Private Name',
      splitPaymentReference: 'private-reference',
    }

    const output = serializeTutorProfile(profile)
    expect(output).toEqual({
      userId: 'tutor-id',
      displayName: 'Synthetic Tutor',
      bio: 'Profile bio',
      isVerified: false,
    })
  })

  it('preserves legitimate student profile fields', () => {
    const profile = {
      userId: 'student-id',
      faculty: 'Science',
      department: 'Physics',
      level: 200,
      courses: ['PHY202'],
      secret: 'not-returned',
    }

    expect(serializeStudentProfile(profile)).toEqual({
      userId: 'student-id',
      faculty: 'Science',
      department: 'Physics',
      level: 200,
      courses: ['PHY202'],
    })
  })

  it('applies allowlists to nested profiles in GET /me data', () => {
    const user = {
      id: 'tutor-id',
      email: 'tutor@example.test',
      fullName: 'Synthetic Tutor',
      phone: null,
      role: 'tutor' as const,
      matriculationNumber: null,
      studentCode: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      studentProfile: null,
      tutorProfile: {
        userId: 'tutor-id',
        displayName: 'Synthetic Tutor',
        bio: null,
        isVerified: false,
        bankCode: 'private-bank',
        accountNumber: 'private-account',
        accountName: 'Private Name',
        splitPaymentReference: 'private-reference',
      },
      passwordHash: 'private-password-hash',
    }

    expect(serializeUserProfile(user)).toEqual({
      id: 'tutor-id',
      email: 'tutor@example.test',
      fullName: 'Synthetic Tutor',
      phone: null,
      role: 'tutor',
      matriculationNumber: null,
      studentCode: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      studentProfile: null,
      tutorProfile: {
        userId: 'tutor-id',
        displayName: 'Synthetic Tutor',
        bio: null,
        isVerified: false,
      },
    })
  })
})
