ALTER TABLE "social_contents" ADD COLUMN "comparisonGroup" TEXT, ADD COLUMN "comparisonGroupSource" TEXT;
CREATE TABLE "analytics_alerts_v2" (
 "id" SERIAL PRIMARY KEY,
 "contentId" INTEGER NOT NULL REFERENCES "social_contents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "fromMetricId" INTEGER NOT NULL REFERENCES "social_metrics"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "toMetricId" INTEGER NOT NULL REFERENCES "social_metrics"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "signal" TEXT NOT NULL,
 "severity" TEXT NOT NULL,
 "evidence" JSONB NOT NULL,
 "thresholds" JSONB NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "analytics_alert_v2_pair_signal_key" ON "analytics_alerts_v2"("contentId", "fromMetricId", "toMetricId", "signal");
