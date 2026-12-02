-- CreateTable
CREATE TABLE "MonthCalendarConfig" (
    "month" DATE NOT NULL,
    "configuredByAdminId" UUID,
    "configuredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthCalendarConfig_pkey" PRIMARY KEY ("month")
);
