ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'reconciliation_required';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'expired';

ALTER TABLE "payments"
ADD COLUMN "reservation_expires_at" TIMESTAMPTZ(6);

UPDATE "payments"
SET "reservation_expires_at" = "created_at" + INTERVAL '15 minutes'
WHERE "status" IN ('initiated', 'pending')
  AND "reservation_expires_at" IS NULL;

CREATE INDEX "payments_status_reservation_expires_at_idx"
ON "payments"("status", "reservation_expires_at");

ALTER TABLE "payment_events"
ADD COLUMN "event_key" TEXT;

CREATE UNIQUE INDEX "payment_events_event_key_key"
ON "payment_events"("event_key");
