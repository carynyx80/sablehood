CREATE TABLE "margin_movements" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(78, 0) NOT NULL,
	"to" text,
	"with_key" boolean,
	"leaf" integer,
	"ok" boolean,
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"block_time" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "position_events" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"market_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"is_long" boolean,
	"size_delta" numeric(78, 0),
	"price" numeric(78, 0),
	"pnl" numeric(78, 0),
	"fee" numeric(78, 0),
	"payout" numeric(78, 0),
	"funding" numeric(78, 0),
	"borrow" numeric(78, 0),
	"shortfall" numeric(78, 0),
	"covered" numeric(78, 0),
	"size" numeric(78, 0),
	"entry_price" numeric(78, 0),
	"collateral" numeric(78, 0),
	"reserve" numeric(78, 0),
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"block_time" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "retired_roots" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"contract" text NOT NULL,
	"account" text NOT NULL,
	"root" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "btc_payouts" ADD COLUMN "prev_txs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "funding" ADD COLUMN "borrow_index" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "liquidations" ADD COLUMN "size" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "liquidations" ADD COLUMN "pnl" numeric(78, 0);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "settled_by" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "settled_tx" text;--> statement-breakpoint
-- positions rows could only come from the provisional PositionUpdated event, which the final SablePerps ABI does
-- not have; they cannot be replayed, so they are removed (SablePerps events rebuild the table).
DELETE FROM "positions";--> statement-breakpoint
ALTER TABLE "positions" ADD COLUMN "state" text NOT NULL;--> statement-breakpoint
ALTER TABLE "positions" ADD COLUMN "block_time" bigint NOT NULL;--> statement-breakpoint
-- vault_accounts keys are "<chainId>:<contract lowercased>:<account>": backfill the contract name from the key.
ALTER TABLE "vault_accounts" ADD COLUMN "contract" text;--> statement-breakpoint
UPDATE "vault_accounts" SET "contract" = CASE split_part("key", ':', 2) WHEN 'sableperps' THEN 'SablePerps' ELSE 'SableVault' END;--> statement-breakpoint
ALTER TABLE "vault_accounts" ALTER COLUMN "contract" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "margin_movements_account_idx" ON "margin_movements" USING btree ("chain_id","account");--> statement-breakpoint
CREATE INDEX "position_events_account_idx" ON "position_events" USING btree ("chain_id","account","market_id");