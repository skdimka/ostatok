-- CreateEnum
CREATE TYPE "WishStatus" AS ENUM ('open', 'bought', 'dropped');

-- CreateTable
CREATE TABLE "Invite" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL,
    "createdById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wish" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "price" BIGINT,
    "priority" INTEGER NOT NULL DEFAULT 2,
    "status" "WishStatus" NOT NULL DEFAULT 'open',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wish_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WishVote" (
    "wishId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "WishVote_pkey" PRIMARY KEY ("wishId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Invite_tokenHash_key" ON "Invite"("tokenHash");

-- CreateIndex
CREATE INDEX "Invite_budgetId_idx" ON "Invite"("budgetId");

-- CreateIndex
CREATE INDEX "Wish_budgetId_idx" ON "Wish"("budgetId");

-- AddForeignKey
ALTER TABLE "Invite" ADD CONSTRAINT "Invite_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wish" ADD CONSTRAINT "Wish_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishVote" ADD CONSTRAINT "WishVote_wishId_fkey" FOREIGN KEY ("wishId") REFERENCES "Wish"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WishVote" ADD CONSTRAINT "WishVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
