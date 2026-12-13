CREATE TYPE "UserRole" AS ENUM ('student', 'tutor', 'admin');
CREATE TYPE "TutorialStatus" AS ENUM ('draft', 'published', 'closed');
CREATE TYPE "EnrolmentStatus" AS ENUM ('pending', 'active', 'expired', 'cancelled', 'refunded');
CREATE TYPE "PaymentStatus" AS ENUM ('initiated', 'pending', 'successful', 'failed', 'abandoned', 'reversed');
CREATE TYPE "PaymentEventSource" AS ENUM ('webhook', 'verify', 'recheck');
CREATE TYPE "AttendanceMethod" AS ENUM ('qr', 'manual');
CREATE TYPE "NewsScope" AS ENUM ('general', 'faculty', 'department', 'course');

CREATE TABLE "users" (
  "id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "phone" TEXT,
  "role" "UserRole" NOT NULL,
  "student_code" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "student_profiles" (
  "user_id" UUID NOT NULL,
  "faculty" TEXT,
  "department" TEXT,
  "level" INTEGER,
  "courses" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  CONSTRAINT "student_profiles_pkey" PRIMARY KEY ("user_id")
);
CREATE TABLE "tutor_profiles" (
  "user_id" UUID NOT NULL,
  "display_name" TEXT,
  "bio" TEXT,
  "bank_code" TEXT,
  "account_number" TEXT,
  "account_name" TEXT,
  "split_payment_reference" TEXT,
  "is_verified" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "tutor_profiles_pkey" PRIMARY KEY ("user_id")
);
CREATE TABLE "tutorials" (
  "id" UUID NOT NULL,
  "tutor_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "course_code" TEXT,
  "price_kobo" INTEGER NOT NULL,
  "billing_period_days" INTEGER NOT NULL,
  "capacity" INTEGER,
  "status" "TutorialStatus" NOT NULL DEFAULT 'draft',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tutorials_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "schedule_slots" (
  "id" UUID NOT NULL,
  "tutorial_id" UUID NOT NULL,
  "day_of_week" INTEGER NOT NULL,
  "start_time" TEXT NOT NULL,
  "end_time" TEXT NOT NULL,
  "location" TEXT NOT NULL,
  CONSTRAINT "schedule_slots_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "enrolments" (
  "id" UUID NOT NULL,
  "tutorial_id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "status" "EnrolmentStatus" NOT NULL DEFAULT 'pending',
  "paid_until" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "enrolments_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "payments" (
  "id" UUID NOT NULL,
  "enrolment_id" UUID NOT NULL,
  "reference" TEXT NOT NULL,
  "amount_kobo" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'NGN',
  "status" "PaymentStatus" NOT NULL DEFAULT 'initiated',
  "platform_fee_kobo" INTEGER NOT NULL,
  "tutor_share_kobo" INTEGER NOT NULL,
  "checkout_url" TEXT,
  "period_days_granted" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "confirmed_at" TIMESTAMPTZ(6),
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "payment_events" (
  "id" UUID NOT NULL,
  "payment_id" UUID,
  "reference" TEXT NOT NULL,
  "source" "PaymentEventSource" NOT NULL,
  "raw_payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "attendance" (
  "id" UUID NOT NULL,
  "enrolment_id" UUID NOT NULL,
  "tutorial_id" UUID NOT NULL,
  "student_id" UUID NOT NULL,
  "recorded_by" UUID NOT NULL,
  "method" "AttendanceMethod" NOT NULL,
  "class_date" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "news_posts" (
  "id" UUID NOT NULL,
  "author_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "scope" "NewsScope" NOT NULL,
  "faculty" TEXT,
  "department" TEXT,
  "course_code" TEXT,
  "levels" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "news_posts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_student_code_key" ON "users"("student_code");
CREATE UNIQUE INDEX "enrolments_tutorial_id_student_id_key" ON "enrolments"("tutorial_id", "student_id");
CREATE UNIQUE INDEX "payments_reference_key" ON "payments"("reference");
CREATE UNIQUE INDEX "attendance_enrolment_id_class_date_key" ON "attendance"("enrolment_id", "class_date");

ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tutor_profiles" ADD CONSTRAINT "tutor_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tutorials" ADD CONSTRAINT "tutorials_tutor_id_fkey" FOREIGN KEY ("tutor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "schedule_slots" ADD CONSTRAINT "schedule_slots_tutorial_id_fkey" FOREIGN KEY ("tutorial_id") REFERENCES "tutorials"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "enrolments" ADD CONSTRAINT "enrolments_tutorial_id_fkey" FOREIGN KEY ("tutorial_id") REFERENCES "tutorials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "enrolments" ADD CONSTRAINT "enrolments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_enrolment_id_fkey" FOREIGN KEY ("enrolment_id") REFERENCES "enrolments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_enrolment_id_fkey" FOREIGN KEY ("enrolment_id") REFERENCES "enrolments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_tutorial_id_fkey" FOREIGN KEY ("tutorial_id") REFERENCES "tutorials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "news_posts" ADD CONSTRAINT "news_posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
