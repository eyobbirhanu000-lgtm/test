CREATE TYPE "public"."Category_type" AS ENUM('INCOME', 'EXPENSE');--> statement-breakpoint
ALTER TABLE "category" ADD COLUMN "categories_type" "Category_type" NOT NULL;