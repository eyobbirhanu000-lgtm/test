ALTER TABLE "account" ALTER COLUMN "account_provider" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."account_name";--> statement-breakpoint
CREATE TYPE "public"."account_name" AS ENUM('ABYSSINIA', 'AMHARA', 'AWASH', 'BUNNA', 'CBE', 'COOP', 'DASHN', 'ENAT', 'HIBRET', 'NIB', 'OROMIA', 'WEGAGEN', 'ZEMEN', 'TELEBIRR', 'CBEBIRR', 'MPESA', 'AMOLE', 'AWASHBIRR', 'KACHA', 'YAYA', 'HELLOCASH');--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "account_provider" SET DATA TYPE "public"."account_name" USING "account_provider"::"public"."account_name";