-- Additive migration. Historical metrics retain NULL batchId and remain unchanged.
ALTER TABLE "competitors" ADD COLUMN "uploadsPlaylistId" TEXT, ADD COLUMN "lastCollectedAt" TIMESTAMP(3);
ALTER TABLE "social_contents" ADD COLUMN "durationIso" TEXT, ADD COLUMN "thumbnailUrl" TEXT, ADD COLUMN "liveBroadcastContent" TEXT, ADD COLUMN "metadataUpdatedAt" TIMESTAMP(3), ADD COLUMN "nextMetricAt" TIMESTAMP(3);
ALTER TABLE "social_metrics" ADD COLUMN "batchId" TEXT, ADD COLUMN "viewsMissing" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "likesMissing" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "commentsMissing" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "social_metrics_content_id_batchId_key" ON "social_metrics"("content_id", "batchId");
CREATE INDEX "social_metrics_content_id_captured_at_idx" ON "social_metrics"("content_id", "captured_at");
CREATE TABLE "collection_runs" ("id" TEXT PRIMARY KEY, "mode" TEXT NOT NULL, "limit" INTEGER NOT NULL, "status" TEXT NOT NULL DEFAULT 'RUNNING', "state" JSONB NOT NULL, "stats" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL);
