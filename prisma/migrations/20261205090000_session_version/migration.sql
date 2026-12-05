-- Sessions are JWTs with no server-side store. The token carries this number;
-- a password change or reset raises it, which ends every session issued before.
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
