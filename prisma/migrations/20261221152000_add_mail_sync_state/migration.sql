-- CreateTable
CREATE TABLE "MailSyncState" (
    "id" TEXT NOT NULL,
    "mailboxEmail" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "clientState" TEXT,
    "expirationDateTime" TIMESTAMP(3),
    "deltaLink" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailSyncState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MailSyncState_mailboxEmail_key" ON "MailSyncState"("mailboxEmail");
