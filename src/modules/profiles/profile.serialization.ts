import type { UserRole } from '@prisma/client'

type StudentProfileData = {
  userId: string
  faculty: string | null
  department: string | null
  level: number | null
  courses: string[]
}

type TutorProfileData = {
  userId: string
  displayName: string | null
  bio: string | null
  isVerified: boolean
}

export function serializeStudentProfile(profile: StudentProfileData) {
  return {
    userId: profile.userId,
    faculty: profile.faculty,
    department: profile.department,
    level: profile.level,
    courses: profile.courses,
  }
}

export function serializeTutorProfile(profile: TutorProfileData) {
  return {
    userId: profile.userId,
    displayName: profile.displayName,
    bio: profile.bio,
    isVerified: profile.isVerified,
  }
}

type UserProfileData = {
  id: string
  email: string
  fullName: string
  phone: string | null
  role: UserRole
  matriculationNumber: string | null
  studentCode: string | null
  createdAt: Date
  studentProfile: StudentProfileData | null
  tutorProfile: TutorProfileData | null
}

export function serializeUserProfile(user: UserProfileData) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    matriculationNumber: user.matriculationNumber,
    studentCode: user.studentCode,
    createdAt: user.createdAt,
    studentProfile: user.studentProfile
      ? serializeStudentProfile(user.studentProfile)
      : null,
    tutorProfile: user.tutorProfile
      ? serializeTutorProfile(user.tutorProfile)
      : null,
  }
}
