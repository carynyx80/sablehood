CREATE TABLE "announced_roots" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"root" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attestations" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"attestation_id" bigint NOT NULL,
	"btc_height" bigint NOT NULL,
	"btc_block_hash" text NOT NULL,
	"total_sats" numeric(78, 0) NOT NULL,
	"utxo_set_root" text NOT NULL,
	"attested_at" bigint NOT NULL,
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "btc_deposits" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"deposit_id" bigint NOT NULL,
	"account" text NOT NULL,
	"txid" text NOT NULL,
	"vout" integer NOT NULL,
	"sats" bigint NOT NULL,
	"btc_block_hash" text NOT NULL,
	"state" text NOT NULL,
	"queue_reason" integer,
	"refund_script" text,
	"refund_txid" text,
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"block_time" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "btc_headers_observed" (
	"height" bigint PRIMARY KEY NOT NULL,
	"hash" text NOT NULL,
	"header_hex" text NOT NULL,
	"prev_hash" text NOT NULL,
	"agreed" boolean NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "btc_payments" (
	"key" text PRIMARY KEY NOT NULL,
	"txid" text NOT NULL,
	"vout" integer NOT NULL,
	"script_hash" text NOT NULL,
	"account" text NOT NULL,
	"value_sats" bigint NOT NULL,
	"status" text NOT NULL,
	"btc_block_hash" text,
	"btc_height" bigint,
	"tx_index" integer,
	"raw_tx" text,
	"merkle_proof" jsonb,
	"agreed" boolean DEFAULT false NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "btc_payouts" (
	"txid" text PRIMARY KEY NOT NULL,
	"btc_block_hash" text NOT NULL,
	"btc_height" bigint NOT NULL,
	"tx_index" integer NOT NULL,
	"raw_tx" text NOT NULL,
	"merkle_proof" jsonb NOT NULL,
	"withdrawal_ids" jsonb NOT NULL,
	"vouts" jsonb NOT NULL,
	"agreed" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "btc_source_status" (
	"source" text PRIMARY KEY NOT NULL,
	"ok" boolean NOT NULL,
	"height" bigint,
	"tip_hash" text,
	"detail" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chain_events" (
	"chain_id" integer NOT NULL,
	"block_number" bigint NOT NULL,
	"block_hash" text NOT NULL,
	"block_time" bigint NOT NULL,
	"tx_hash" text NOT NULL,
	"log_index" integer NOT NULL,
	"address" text NOT NULL,
	"contract" text NOT NULL,
	"event" text NOT NULL,
	"args" jsonb NOT NULL,
	"keys" text[] NOT NULL,
	CONSTRAINT "chain_events_chain_id_tx_hash_log_index_pk" PRIMARY KEY("chain_id","tx_hash","log_index")
);
--> statement-breakpoint
CREATE TABLE "deposit_addresses" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"idx" bigint NOT NULL,
	"script_hash" text,
	"requested_block" bigint NOT NULL,
	"registered_block" bigint,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "funding" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"market_id" bigint NOT NULL,
	"rate" numeric(78, 0) NOT NULL,
	"funding_index" numeric(78, 0) NOT NULL,
	"timestamp" bigint NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "indexer_blocks" (
	"chain_id" integer NOT NULL,
	"number" bigint NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "indexer_blocks_chain_id_number_pk" PRIMARY KEY("chain_id","number")
);
--> statement-breakpoint
CREATE TABLE "indexer_state" (
	"chain_id" integer PRIMARY KEY NOT NULL,
	"cursor_block" bigint NOT NULL,
	"cursor_hash" text,
	"head_block" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "liquidations" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"market_id" bigint NOT NULL,
	"liquidator" text NOT NULL,
	"price" numeric(78, 0) NOT NULL,
	"liquidator_reward" numeric(78, 0) NOT NULL,
	"to_pool" numeric(78, 0) NOT NULL,
	"bad_debt" numeric(78, 0) NOT NULL,
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"block_time" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "markets" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"market_id" bigint NOT NULL,
	"name" text NOT NULL,
	"params" jsonb,
	"oracle" jsonb,
	"close_only" boolean DEFAULT false NOT NULL,
	"status" integer,
	"reasons" numeric(78, 0),
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oracle_rounds" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"market_id" bigint NOT NULL,
	"round_id" numeric(78, 0) NOT NULL,
	"price" numeric(78, 0) NOT NULL,
	"updated_at" bigint NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"order_id" numeric(78, 0) NOT NULL,
	"account" text NOT NULL,
	"market_id" bigint NOT NULL,
	"is_long" boolean NOT NULL,
	"size_delta" numeric(78, 0) NOT NULL,
	"collateral_delta" numeric(78, 0) NOT NULL,
	"acceptable_price" numeric(78, 0) NOT NULL,
	"execution_fee" numeric(78, 0) NOT NULL,
	"kind" integer NOT NULL,
	"request_time" bigint NOT NULL,
	"state" text NOT NULL,
	"exec_price" numeric(78, 0),
	"cancel_reason" integer,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pool_epochs" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"request_id" bigint NOT NULL,
	"owner" text NOT NULL,
	"shares" numeric(78, 0) NOT NULL,
	"unlock_time" bigint NOT NULL,
	"state" text NOT NULL,
	"assets" numeric(78, 0),
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pool_flows" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"kind" text NOT NULL,
	"amount_a" numeric(78, 0) NOT NULL,
	"amount_b" numeric(78, 0),
	"amount_c" numeric(78, 0),
	"block_number" bigint NOT NULL,
	"block_time" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "positions" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"market_id" bigint NOT NULL,
	"is_long" boolean NOT NULL,
	"size" numeric(78, 0) NOT NULL,
	"entry_price" numeric(78, 0) NOT NULL,
	"collateral" numeric(78, 0) NOT NULL,
	"reserve" numeric(78, 0) NOT NULL,
	"realised_pnl" numeric(78, 0) NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"proposal_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"target" text,
	"selector" text,
	"call_data" text,
	"eta" bigint NOT NULL,
	"state" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relay_headers" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"hash" text NOT NULL,
	"height" bigint NOT NULL,
	"parent" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relay_tip" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"hash" text NOT NULL,
	"height" bigint NOT NULL,
	"chainwork" numeric(78, 0) NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reserve_scripts" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"script_keccak" text NOT NULL,
	"script" text NOT NULL,
	"descriptor" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reserve_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"btc_height" bigint NOT NULL,
	"btc_block_hash" text NOT NULL,
	"total_sats" bigint NOT NULL,
	"utxo_set_root" text NOT NULL,
	"utxos" jsonb NOT NULL,
	"attest_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "router_state" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"value" text,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_heartbeats" (
	"service" text PRIMARY KEY NOT NULL,
	"status" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_accounts" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"root" text,
	"closed" boolean DEFAULT false NOT NULL,
	"exit_nonce" bigint,
	"exit_to" text,
	"exit_unlock_at" bigint,
	"exit_expires_at" bigint,
	"exit_state" text DEFAULT 'none' NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_keys_used" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"contract" text NOT NULL,
	"root" text NOT NULL,
	"leaf" integer NOT NULL,
	"action" integer NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_movements" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"account" text NOT NULL,
	"token" text NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(78, 0) NOT NULL,
	"to" text,
	"ok" boolean,
	"leaf" integer,
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL,
	"block_time" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "withdrawals" (
	"key" text PRIMARY KEY NOT NULL,
	"chain_id" integer NOT NULL,
	"withdrawal_id" bigint NOT NULL,
	"account" text NOT NULL,
	"script" text NOT NULL,
	"sats" bigint NOT NULL,
	"max_fee_sats" bigint NOT NULL,
	"requested_at" bigint NOT NULL,
	"state" text NOT NULL,
	"paid_txid" text,
	"paid_vout" integer,
	"paid_sats" bigint,
	"tx_hash" text NOT NULL,
	"block_number" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "btc_deposits_account_idx" ON "btc_deposits" USING btree ("chain_id","account");--> statement-breakpoint
CREATE INDEX "btc_deposits_outpoint_idx" ON "btc_deposits" USING btree ("chain_id","txid","vout");--> statement-breakpoint
CREATE INDEX "btc_payments_account_idx" ON "btc_payments" USING btree ("account");--> statement-breakpoint
CREATE INDEX "chain_events_block_idx" ON "chain_events" USING btree ("chain_id","block_number");--> statement-breakpoint
CREATE INDEX "chain_events_keys_idx" ON "chain_events" USING gin ("keys");--> statement-breakpoint
CREATE INDEX "deposit_addresses_script_idx" ON "deposit_addresses" USING btree ("chain_id","script_hash");--> statement-breakpoint
CREATE INDEX "oracle_rounds_market_time_idx" ON "oracle_rounds" USING btree ("chain_id","market_id","updated_at");--> statement-breakpoint
CREATE INDEX "orders_account_idx" ON "orders" USING btree ("chain_id","account");--> statement-breakpoint
CREATE INDEX "orders_state_idx" ON "orders" USING btree ("chain_id","state");--> statement-breakpoint
CREATE INDEX "pool_flows_time_idx" ON "pool_flows" USING btree ("chain_id","block_time");--> statement-breakpoint
CREATE INDEX "positions_account_idx" ON "positions" USING btree ("chain_id","account");--> statement-breakpoint
CREATE INDEX "relay_headers_height_idx" ON "relay_headers" USING btree ("chain_id","height");--> statement-breakpoint
CREATE INDEX "reserve_snapshots_root_idx" ON "reserve_snapshots" USING btree ("utxo_set_root");--> statement-breakpoint
CREATE INDEX "vault_movements_account_idx" ON "vault_movements" USING btree ("chain_id","account");--> statement-breakpoint
CREATE INDEX "withdrawals_account_idx" ON "withdrawals" USING btree ("chain_id","account");--> statement-breakpoint
CREATE INDEX "withdrawals_state_idx" ON "withdrawals" USING btree ("chain_id","state");