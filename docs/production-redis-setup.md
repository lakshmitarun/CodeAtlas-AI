# Production Redis: your setup steps

Prepared locally on 2027-01-01. No cloud resource, paid plan, Vercel project or
deployment was created. Migration 021 was reported successful by the owner; it
was not rerun as part of Redis preparation.

## Already prepared

- `coverage/production-redis.env` is a private, Git-ignored setup file. It has two
  blank Upstash fields and a generated 64-character IP-hashing key. The key was
  generated locally without displaying it. Re-running setup preserves the file.
- The running website continues using `.env.local`. This production setup file is
  not loaded by `npm run dev`, so preparing one setting cannot break local login.
- `vercel.json` now requests Mumbai (`bom1`) for the future website functions.
  The analysis worker's Mumbai configuration remains unchanged and disabled.
- No Redis endpoint/token has been supplied yet. The current readiness check
  reports only those two setting names as missing, with no network requests.

## What you do now

1. Open [Upstash Console](https://console.upstash.com/). Open your existing,
   dedicated CodeAtlas Redis database if you already created one. Otherwise create
   a database named **CodeAtlas AI** under your account. Choose **Mumbai, India
   (ap-south-1)** as primary region, leave read regions empty and keep **Eviction
   off**. Select the Free option if available for your account; do not enable paid
   upgrades/add-ons just to prepare settings. Review any plan charges before
   continuing. Use an account-owned database for production, not an expiring
   anonymous trial database.
2. Open the database and choose **Connect → REST**. Copy the HTTPS REST URL and
   the standard read/write REST token. The read-only token cannot enforce limits.
3. Open **`D:\codeatlas-ai\coverage\production-redis.env`** in your editor. Fill
   the two blank lines:
   - `UPSTASH_REDIS_REST_URL`: paste the HTTPS REST URL.
   - `UPSTASH_REDIS_REST_TOKEN`: paste the read/write REST token.
   Keep the generated `ABUSE_IP_HASH_KEY` value unchanged and save the file. Keep
   the token and hashing key private; neither needs to be pasted into chat.
4. In the project terminal, run:

   ```powershell
   npm run redis:check
   npm run redis:verify
   ```

   `redis:check` checks field formats offline. `redis:verify` then makes two
   authenticated REST requests to your configured Upstash endpoint. It exercises
   the actual limiter's atomic Lua operations with two unique preflight keys
   expiring after 60 seconds. It checks admission and denial without sending real
   visitor IPs, account emails or repository contents. Output contains only safe
   check names/status; credentials and provider diagnostics are suppressed. It
   uses existing database access and does not create accounts, tokens or deploy.
5. Tell me **Redis settings saved** when you have filled the two fields. I can
   run the checks for you if you prefer. No new SQL is needed for this step.

## Later, when deployment is authorized

Copy all three Redis settings from this private file into the **website** Vercel
project's Production environment, alongside its existing Supabase/APP_URL settings.
Use the exact names above with no `NEXT_PUBLIC_` prefix. Keep these Redis settings
in the website project rather than in the analysis worker or parser. Do not deploy
now. Actual hosted Vercel IP handling and shared counters still need their own
pre-release verification after a test deployment is authorized.

The hashing key is generated once; changing it later resets the IP counter key
identities. Eviction must remain disabled because removing an active counter
prematurely could reset a budget. Memory/capacity errors instead cause the app to
fail closed. Extra read replicas are unnecessary for these atomic writes.

## Commands and output safety

- `npm run redis:prepare`: create the ignored setup file if absent, keeping existing
  values/key on subsequent runs. Refuses tracked/unsafe setup paths. No network.
- `npm run redis:check`: read only that file and report missing setting names or
  format status. Does not read or replace the application's `.env.local`.
- `npm run redis:verify`: explicit live permission/atomic-operation check with
  short-lived preflight keys; never logs settings, responses or raw exceptions.

Setup and verification helpers are tested with synthetic values and mocked REST
responses, including key preservation, missing settings, malicious URLs, read-only
failures, malformed/oversized replies and safe output. The real Redis limiter's
concurrency/expiry tests were verified separately; actual Upstash access is pending
until you supply the two fields.

Sources: [Upstash Connect → REST](https://upstash.com/docs/agent-resources/app-builders/overview),
[Upstash regions](https://upstash.com/docs/redis/features/globaldatabase),
[Upstash eviction](https://upstash.com/docs/redis/features/eviction),
[Vercel function regions](https://vercel.com/docs/functions/configuring-functions/region).
