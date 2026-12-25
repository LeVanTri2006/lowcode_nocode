-- Additive only. Apply to a verified isolated lab after baseline reconciliation.
CREATE TABLE "ai_tasks_v2" (
  "key" TEXT PRIMARY KEY,
  "workflow" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "promptVersion" TEXT NOT NULL,
  "evidenceKey" TEXT NOT NULL,
  "input" JSONB NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'TEMPLATE',
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "result" JSONB,
  "analysisId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "ai_tasks_v2_state_leaseUntil_idx" ON "ai_tasks_v2"("state", "leaseUntil");
