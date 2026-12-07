/*
  Warnings:

  - A unique constraint covering the columns `[deduplicationKey]` on the table `WorkflowExecution` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "WorkflowExecution" ADD COLUMN     "deduplicationKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowExecution_deduplicationKey_key" ON "WorkflowExecution"("deduplicationKey");
