-- CreateTable
CREATE TABLE "CommunicationRecord" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID,
    "kind" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'OUTBOUND',
    "status" TEXT NOT NULL DEFAULT 'LOGGED',
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "recipient" TEXT,
    "phoneNumber" TEXT,
    "scheduledAt" TIMESTAMP(3),
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMinutes" INTEGER,
    "outcome" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommunicationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommunicationRecord_organizationId_kind_occurredAt_idx" ON "CommunicationRecord"("organizationId", "kind", "occurredAt");

-- CreateIndex
CREATE INDEX "CommunicationRecord_organizationId_scheduledAt_idx" ON "CommunicationRecord"("organizationId", "scheduledAt");

-- CreateIndex
CREATE INDEX "CommunicationRecord_userId_occurredAt_idx" ON "CommunicationRecord"("userId", "occurredAt");

-- AddForeignKey
ALTER TABLE "CommunicationRecord" ADD CONSTRAINT "CommunicationRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunicationRecord" ADD CONSTRAINT "CommunicationRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
