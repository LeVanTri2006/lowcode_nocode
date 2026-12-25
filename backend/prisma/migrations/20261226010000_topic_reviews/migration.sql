CREATE TABLE "topic_reviews" (
  "id" SERIAL PRIMARY KEY,
  "analysisId" INTEGER NOT NULL REFERENCES "ai_analyses"("id") ON DELETE CASCADE,
  "taskKey" TEXT NOT NULL REFERENCES "ai_tasks_v2"("key"),
  "topic" TEXT NOT NULL,
  "reviewer" TEXT NOT NULL,
  "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "topic_reviews_analysisId_id_idx" ON "topic_reviews"("analysisId", "id");
