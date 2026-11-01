ALTER TABLE "account" ADD COLUMN "account_type" "account_type" NOT NULL;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "account_provider" "account_name" NOT NULL;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "account_name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "account_number" text NOT NULL;--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "type";--> statement-breakpoint
ALTER TABLE "account" DROP COLUMN "account_number_masked";--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_account_number_unique" UNIQUE("account_number");