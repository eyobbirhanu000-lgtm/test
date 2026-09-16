ALTER TABLE "transaction" DROP CONSTRAINT "transfer_requires_to_account";--> statement-breakpoint
ALTER TABLE "transaction" DROP CONSTRAINT "transaction_category_id_category_id_fk";
--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transfer_requires_destination" CHECK (
        ("transaction"."type" <> 'TRANSFER')
        OR (
          "transaction"."to_account_id" IS NOT NULL
          OR "transaction"."to_account_number_masked" IS NOT NULL
        )
      );