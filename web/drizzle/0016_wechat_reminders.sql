CREATE TABLE "wechat_reminders" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "wechat_reminders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"template" text NOT NULL,
	"recipient" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wechat_reminders" ADD CONSTRAINT "wechat_reminders_user_id_wechat_bindings_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."wechat_bindings"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wechat_reminders_user_kind" ON "wechat_reminders" USING btree ("user_id","kind");