-- pg_trgm is required for the GIN trigram indexes below (developers.name,
-- performers.full_name, contractors.company_name/us_company_name).
-- drizzle-kit does not emit CREATE EXTENSION, so it is hand-prepended here.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."assignment_rate_type" AS ENUM('monthly', 'hourly');--> statement-breakpoint
CREATE TYPE "public"."charge_target" AS ENUM('project', 'company');--> statement-breakpoint
CREATE TYPE "public"."doc_task_ready" AS ENUM('not_ready', 'ready');--> statement-breakpoint
CREATE TYPE "public"."doc_task_status" AS ENUM('pending', 'done');--> statement-breakpoint
CREATE TYPE "public"."email_status" AS ENUM('none', 'pending', 'sent', 'failed');--> statement-breakpoint
CREATE TYPE "public"."event_type" AS ENUM('onboard', 'offboard', 'rate_change', 'note', 'access');--> statement-breakpoint
CREATE TYPE "public"."idempotency_status" AS ENUM('in_progress', 'completed');--> statement-breakpoint
CREATE TYPE "public"."jurisdiction" AS ENUM('RU', 'US');--> statement-breakpoint
CREATE TYPE "public"."org_form_ru_contractor" AS ENUM('ИП', 'ООО');--> statement-breakpoint
CREATE TYPE "public"."org_form_ru_performer" AS ENUM('Самозанятый', 'ИП', 'ООО', 'ФЛ');--> statement-breakpoint
CREATE TYPE "public"."org_form_us_contractor" AS ENUM('LLC', 'INC', 'Other');--> statement-breakpoint
CREATE TYPE "public"."org_form_us_performer" AS ENUM('LLC', 'Sole Proprietorship', 'INC', 'Other');--> statement-breakpoint
CREATE TYPE "public"."paymentsplit_status" AS ENUM('not_ready', 'ready', 'payment_ready', 'paid');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('not_ready', 'ready', 'deferred', 'payment_ready', 'paid');--> statement-breakpoint
CREATE TYPE "public"."rate_type" AS ENUM('daily', 'hourly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."reimb_category" AS ENUM('flight', 'hotel', 'food', 'fuel', 'equipment', 'representation', 'other');--> statement-breakpoint
CREATE TYPE "public"."reimbursement_status" AS ENUM('pending', 'sent', 'approved', 'rejected', 'returned', 'paid');--> statement-breakpoint
CREATE TYPE "public"."system_access" AS ENUM('Jira', 'Claude', 'Confluence', 'Zoom');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('curator', 'fd', 'docrole');--> statement-breakpoint
CREATE TABLE "assignment_rate_history" (
	"id" text PRIMARY KEY NOT NULL,
	"assignment_id" text NOT NULL,
	"rate" numeric(20, 4) NOT NULL,
	"rate_currency" varchar(3) NOT NULL,
	"effective_from" date NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"dev_id" text NOT NULL,
	"role" varchar(255) NOT NULL,
	"rate_type" "assignment_rate_type" NOT NULL,
	"rate" numeric(20, 4) NOT NULL,
	"rate_currency" varchar(3) NOT NULL,
	"payout_currency" varchar(3) NOT NULL,
	"contractor_id" text,
	"performer_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cbr_currencies" (
	"code" varchar(3) PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_roles" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"role_name" varchar(255) NOT NULL,
	"rate_type" "rate_type" NOT NULL,
	"rate" numeric(20, 4) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "client_roles_rate_nonneg" CHECK ("client_roles"."rate" >= 0)
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"curator_user_id" text NOT NULL,
	"default_currency" varchar(3),
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "contractors" (
	"id" text PRIMARY KEY NOT NULL,
	"jurisdiction" "jurisdiction" NOT NULL,
	"org_form" "org_form_ru_contractor",
	"company_name" varchar(255),
	"ru_phone" varchar(255),
	"ru_email" varchar(255),
	"ru_bank_account" varchar(255),
	"ru_bank_bik" varchar(255),
	"ru_bank_corr_account" varchar(255),
	"ru_bank_name" varchar(255),
	"ru_address" text,
	"us_org_form" "org_form_us_contractor",
	"us_company_name" varchar(255),
	"us_reg_authority" text,
	"us_bank" varchar(255),
	"us_beneficiary" varchar(255),
	"us_swift" varchar(255),
	"us_iban" varchar(255),
	"us_full_name" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "contractors_jurisdiction_xor" CHECK (("contractors"."jurisdiction" = 'RU' AND "contractors"."us_company_name" IS NULL) OR ("contractors"."jurisdiction" = 'US' AND "contractors"."company_name" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "developers" (
	"id" text PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "doc_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"curator_user_id" text NOT NULL,
	"dev_id" text NOT NULL,
	"task" text,
	"doc_ready" "doc_task_ready" DEFAULT 'not_ready' NOT NULL,
	"status" "doc_task_status" DEFAULT 'pending' NOT NULL,
	"edo_signed" boolean DEFAULT false NOT NULL,
	"edo_signed_at" date,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"key" varchar(255) PRIMARY KEY NOT NULL,
	"scope" varchar(128) NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"status" "idempotency_status" DEFAULT 'in_progress' NOT NULL,
	"response_json" jsonb,
	"status_code" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "last_work_days" (
	"month" date PRIMARY KEY NOT NULL,
	"last_work_day" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monthly_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"curator_user_id" text NOT NULL,
	"assignment_id" text NOT NULL,
	"dev_id" text NOT NULL,
	"worked" numeric(10, 2) DEFAULT '0' NOT NULL,
	"payment_status" "payment_status" DEFAULT 'not_ready' NOT NULL,
	"deferred_to_month" date,
	"adjustment" numeric(20, 4) DEFAULT '0' NOT NULL,
	"comment" text,
	"payment_date" date,
	"performer_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"type" varchar(64) NOT NULL,
	"message" text NOT NULL,
	"for_role" "user_role" NOT NULL,
	"read_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"email_status" "email_status" DEFAULT 'none' NOT NULL,
	"email_attempts" integer DEFAULT 0 NOT NULL,
	"email_last_error" text,
	"email_next_attempt_at" timestamp with time zone,
	"email_to" text,
	"email_payload" jsonb
);
--> statement-breakpoint
CREATE TABLE "onboard_systems" (
	"value" varchar(32) PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_splits" (
	"id" text PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"dev_id" text NOT NULL,
	"contractor_id" text NOT NULL,
	"performer_id" text NOT NULL,
	"amount" numeric(20, 4) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"pay_date" date,
	"status" "paymentsplit_status" DEFAULT 'not_ready' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "performer_contracts" (
	"id" text PRIMARY KEY NOT NULL,
	"performer_id" text NOT NULL,
	"jurisdiction" "jurisdiction" NOT NULL,
	"contractor_id" text NOT NULL,
	"contract_exists" boolean DEFAULT false NOT NULL,
	"template" varchar(255),
	"contract_date" date
);
--> statement-breakpoint
CREATE TABLE "performer_personal_data_history" (
	"id" text PRIMARY KEY NOT NULL,
	"performer_id" text NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"saved_by" text,
	"snapshot" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "performers" (
	"id" text PRIMARY KEY NOT NULL,
	"dev_id" text,
	"work_email" varchar(255),
	"org_form" "org_form_ru_performer",
	"full_name" varchar(255),
	"phone" varchar(64),
	"email" varchar(255),
	"region" varchar(255),
	"district" varchar(255),
	"city" varchar(255),
	"street" varchar(255),
	"inn" varchar(255),
	"kpp" varchar(255),
	"ogrnip" varchar(255),
	"rs" varchar(255),
	"bank_name" varchar(255),
	"bik" varchar(255),
	"ks" varchar(255),
	"emergency_name" varchar(255),
	"emergency_relation" varchar(255),
	"emergency_phone" varchar(255),
	"us_org_form" "org_form_us_performer",
	"org_name" varchar(255),
	"us_full_name" varchar(255),
	"reg_address" text,
	"reg_body" text,
	"reg_date" date,
	"reg_number" varchar(64),
	"beneficiary" varchar(255),
	"us_bank_name" varchar(255),
	"swift" varchar(255),
	"iban" varchar(255),
	"us_phone" varchar(255),
	"us_email" varchar(255),
	"edo_enabled" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "prod_calendar" (
	"month" date PRIMARY KEY NOT NULL,
	"work_days" smallint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_team_events" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"date" date NOT NULL,
	"event_type" "event_type" NOT NULL,
	"text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text
);
--> statement-breakpoint
CREATE TABLE "project_team_members" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"dev_id" text NOT NULL,
	"performer_id" text,
	"client_role_id" text,
	"curator_user_id" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"active" boolean DEFAULT true NOT NULL,
	"rate" numeric(20, 4) NOT NULL,
	"rate_type" "rate_type" NOT NULL,
	"rate_currency" varchar(3) NOT NULL,
	"rate_effective_from" date NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "project_team_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"date" date NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_team_rate_history" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"rate" numeric(20, 4) NOT NULL,
	"rate_currency" varchar(3) NOT NULL,
	"rate_type" "rate_type" NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text
);
--> statement-breakpoint
CREATE TABLE "project_team_system_access" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"system" "system_access" NOT NULL,
	"granted_date" date NOT NULL,
	"revoked_date" date
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"curator_user_id" text NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"subprojects" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rate_currencies" (
	"id" text PRIMARY KEY NOT NULL,
	"rates_id" text NOT NULL,
	"currency_code" varchar(3) NOT NULL,
	"rate" numeric(20, 6) DEFAULT '0' NOT NULL,
	"nominal" smallint DEFAULT 1 NOT NULL,
	"buy" numeric(8, 4) DEFAULT '0' NOT NULL,
	"sell" numeric(8, 4) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rates" (
	"id" text PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"work_days" smallint DEFAULT 0 NOT NULL,
	"last_auto_fetch" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "rates_month_unique" UNIQUE("month")
);
--> statement-breakpoint
CREATE TABLE "reimb_categories" (
	"value" varchar(32) PRIMARY KEY NOT NULL,
	"label" varchar(255) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reimbursements" (
	"id" text PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"curator_user_id" text NOT NULL,
	"dev_id" text,
	"project_id" text,
	"performer_id" text,
	"category" "reimb_category" NOT NULL,
	"other_text" varchar(255),
	"amount" numeric(20, 4) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"description" text,
	"status" "reimbursement_status" DEFAULT 'pending' NOT NULL,
	"desired_pay_date" date,
	"charge_target" charge_target,
	"return_comment" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "reimb_amount_positive" CHECK ("reimbursements"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "timesheet_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"project_id" text NOT NULL,
	"team_member_id" text NOT NULL,
	"days" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "user_invites" (
	"id" text PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"role" "user_role" NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"invited_by" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_invites_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "access_token_expires_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "refresh_token_expires_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session" ALTER COLUMN "expires_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "verification" ALTER COLUMN "expires_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "verification" ALTER COLUMN "created_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "verification" ALTER COLUMN "updated_at" SET DATA TYPE timestamp with time zone;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "impersonated_by" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "role" "user_role" DEFAULT 'docrole' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "banned" boolean;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ban_reason" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ban_expires" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "updated_by" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assignment_rate_history" ADD CONSTRAINT "assignment_rate_history_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_rate_history" ADD CONSTRAINT "assignment_rate_history_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_roles" ADD CONSTRAINT "client_roles_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_roles" ADD CONSTRAINT "client_roles_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_curator_user_id_user_id_fk" FOREIGN KEY ("curator_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "developers" ADD CONSTRAINT "developers_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_tasks" ADD CONSTRAINT "doc_tasks_curator_user_id_user_id_fk" FOREIGN KEY ("curator_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_tasks" ADD CONSTRAINT "doc_tasks_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_tasks" ADD CONSTRAINT "doc_tasks_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_entries" ADD CONSTRAINT "monthly_entries_curator_user_id_user_id_fk" FOREIGN KEY ("curator_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_entries" ADD CONSTRAINT "monthly_entries_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_entries" ADD CONSTRAINT "monthly_entries_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_entries" ADD CONSTRAINT "monthly_entries_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_entries" ADD CONSTRAINT "monthly_entries_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_splits" ADD CONSTRAINT "payment_splits_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_splits" ADD CONSTRAINT "payment_splits_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_splits" ADD CONSTRAINT "payment_splits_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_splits" ADD CONSTRAINT "payment_splits_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performer_contracts" ADD CONSTRAINT "performer_contracts_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performer_contracts" ADD CONSTRAINT "performer_contracts_contractor_id_contractors_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performer_personal_data_history" ADD CONSTRAINT "performer_personal_data_history_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performer_personal_data_history" ADD CONSTRAINT "performer_personal_data_history_saved_by_user_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performers" ADD CONSTRAINT "performers_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performers" ADD CONSTRAINT "performers_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_events" ADD CONSTRAINT "project_team_events_member_id_project_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."project_team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_events" ADD CONSTRAINT "project_team_events_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_client_role_id_client_roles_id_fk" FOREIGN KEY ("client_role_id") REFERENCES "public"."client_roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_curator_user_id_user_id_fk" FOREIGN KEY ("curator_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_notes" ADD CONSTRAINT "project_team_notes_member_id_project_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."project_team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_notes" ADD CONSTRAINT "project_team_notes_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_rate_history" ADD CONSTRAINT "project_team_rate_history_member_id_project_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."project_team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_rate_history" ADD CONSTRAINT "project_team_rate_history_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_system_access" ADD CONSTRAINT "project_team_system_access_member_id_project_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."project_team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_curator_user_id_user_id_fk" FOREIGN KEY ("curator_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_currencies" ADD CONSTRAINT "rate_currencies_rates_id_rates_id_fk" FOREIGN KEY ("rates_id") REFERENCES "public"."rates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_curator_user_id_user_id_fk" FOREIGN KEY ("curator_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_dev_id_developers_id_fk" FOREIGN KEY ("dev_id") REFERENCES "public"."developers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_performer_id_performers_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."performers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_team_member_id_project_team_members_id_fk" FOREIGN KEY ("team_member_id") REFERENCES "public"."project_team_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invites" ADD CONSTRAINT "user_invites_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_invites" ADD CONSTRAINT "user_invites_accepted_user_id_user_id_fk" FOREIGN KEY ("accepted_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_arh_assignment_effective" ON "assignment_rate_history" USING btree ("assignment_id","effective_from" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_assignments_dev_project_role" ON "assignments" USING btree ("dev_id","project_id","role") WHERE "assignments"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_assignments_project" ON "assignments" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_assignments_dev" ON "assignments" USING btree ("dev_id");--> statement-breakpoint
CREATE INDEX "idx_client_roles_client_id" ON "client_roles" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_client_roles_client_role" ON "client_roles" USING btree ("client_id","role_name");--> statement-breakpoint
CREATE INDEX "idx_clients_curator" ON "clients" USING btree ("curator_user_id") WHERE "clients"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_clients_name" ON "clients" USING btree ("name");--> statement-breakpoint
CREATE INDEX "idx_contractors_company_trgm" ON "contractors" USING gin ("company_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_contractors_us_company_trgm" ON "contractors" USING gin ("us_company_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_developers_name_trgm" ON "developers" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_doc_tasks_month_curator_dev" ON "doc_tasks" USING btree ("month","curator_user_id","dev_id");--> statement-breakpoint
CREATE INDEX "idx_idempotency_created" ON "idempotency_keys" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_me_month_curator_assignment" ON "monthly_entries" USING btree ("month","curator_user_id","assignment_id");--> statement-breakpoint
CREATE INDEX "idx_me_curator_month" ON "monthly_entries" USING btree ("curator_user_id","month");--> statement-breakpoint
CREATE INDEX "idx_me_dev_month" ON "monthly_entries" USING btree ("dev_id","month");--> statement-breakpoint
CREATE INDEX "idx_me_deferred_to_month" ON "monthly_entries" USING btree ("deferred_to_month") WHERE "monthly_entries"."deferred_to_month" is not null;--> statement-breakpoint
CREATE INDEX "idx_notif_role_unread" ON "notifications" USING btree ("for_role") WHERE "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "idx_notif_email_pending" ON "notifications" USING btree ("email_next_attempt_at") WHERE "notifications"."email_status" in ('pending', 'failed');--> statement-breakpoint
CREATE INDEX "idx_ps_month_dev" ON "payment_splits" USING btree ("month","dev_id");--> statement-breakpoint
CREATE INDEX "idx_ps_status" ON "payment_splits" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_pc_performer" ON "performer_contracts" USING btree ("performer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pc_performer_contractor_jurisdiction" ON "performer_contracts" USING btree ("performer_id","contractor_id","jurisdiction");--> statement-breakpoint
CREATE INDEX "idx_pdh_performer_saved" ON "performer_personal_data_history" USING btree ("performer_id","saved_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_performers_full_name_trgm" ON "performers" USING gin ("full_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_performers_dev" ON "performers" USING btree ("dev_id");--> statement-breakpoint
CREATE INDEX "idx_performers_work_email" ON "performers" USING btree ("work_email");--> statement-breakpoint
CREATE INDEX "idx_pte_member_date" ON "project_team_events" USING btree ("member_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_pte_event_type" ON "project_team_events" USING btree ("event_type");--> statement-breakpoint
CREATE INDEX "idx_ptm_project_active" ON "project_team_members" USING btree ("project_id","active");--> statement-breakpoint
CREATE INDEX "idx_ptm_curator" ON "project_team_members" USING btree ("curator_user_id");--> statement-breakpoint
CREATE INDEX "idx_ptm_dev" ON "project_team_members" USING btree ("dev_id");--> statement-breakpoint
CREATE INDEX "idx_ptn_member_date" ON "project_team_notes" USING btree ("member_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_ptrh_member_range" ON "project_team_rate_history" USING btree ("member_id","effective_from","effective_to");--> statement-breakpoint
CREATE INDEX "idx_ptsa_member" ON "project_team_system_access" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ptsa_member_system" ON "project_team_system_access" USING btree ("member_id","system") WHERE "project_team_system_access"."revoked_date" is null;--> statement-breakpoint
CREATE INDEX "idx_projects_client" ON "projects" USING btree ("client_id") WHERE "projects"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_projects_curator" ON "projects" USING btree ("curator_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_rate_currencies_rates_code" ON "rate_currencies" USING btree ("rates_id","currency_code");--> statement-breakpoint
CREATE INDEX "idx_reimb_curator_month" ON "reimbursements" USING btree ("curator_user_id","month");--> statement-breakpoint
CREATE INDEX "idx_reimb_project" ON "reimbursements" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_reimb_status" ON "reimbursements" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ts_month_project_member" ON "timesheet_entries" USING btree ("month","project_id","team_member_id");--> statement-breakpoint
CREATE INDEX "idx_ts_project_month" ON "timesheet_entries" USING btree ("project_id","month");--> statement-breakpoint
CREATE INDEX "idx_user_invites_email" ON "user_invites" USING btree ("email");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_role" ON "user" USING btree ("role");