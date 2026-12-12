CREATE TABLE "discord_handles" (
	"ea_player_id" text PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"discord_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
