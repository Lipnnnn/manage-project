-- AlterTable
ALTER TABLE "FileAsset" ADD COLUMN "kind" VARCHAR(16) NOT NULL DEFAULT 'other',
ADD COLUMN "width" INTEGER,
ADD COLUMN "height" INTEGER,
ADD COLUMN "public" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "FileAsset" ALTER COLUMN "kind" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "FileAsset_kind_createdAt_idx" ON "FileAsset"("kind", "createdAt");
CREATE INDEX "FileAsset_public_kind_createdAt_idx" ON "FileAsset"("public", "kind", "createdAt");
