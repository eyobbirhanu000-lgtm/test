ALTER TABLE "transaction" DROP CONSTRAINT "transfer_requires_destination";--> statement-breakpoint
ALTER TABLE "transaction" ADD COLUMN "external_data_id" text;--> statement-breakpoint
ALTER TABLE "transaction" DROP COLUMN "to_account_number_masked";--> statement-breakpoint
ALTER TABLE "transaction" DROP COLUMN "raw_payload";--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transfer_requires_destination" CHECK (
        ("transaction"."type" <> 'TRANSFER')
        OR "transaction"."to_account_id" IS NOT NULL
      );