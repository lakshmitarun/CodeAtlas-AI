# Deploy the website to Vercel

Chosen first deployment: **website on Vercel, existing database/auth on Supabase,
analysis worker on your laptop for now**. Docker Desktop is the local container
engine, not a hosted server. No VPS needs buying for this first website deployment.

The website reads and queues jobs through Supabase. Your local worker polls that
same database and publishes results. There is no worker URL, inbound laptop port,
Docker socket connection from Vercel or tunnel to configure. Existing completed
results stay viewable while the worker is off; queued work needs a running worker.
This arrangement is a demo deployment, not unattended production analysis.

## 1. Prepare the GitHub repository

Commit and push the reviewed application/deployment changes to your own GitHub
repository. Vercel deploys pushed commits; local uncommitted changes are not used.
Keep real `.env.local`, `.env.worker`, database passwords and API tokens out of Git.
They are already ignored. This setup task does not commit or push automatically.

The repository now includes `vercel.json` with the Next.js framework, `npm ci`
install command and `npm run build` build command. `package.json` selects Node
24.x, matching the project's runtime major instead of relying on the platform's
default. See [Vercel Next.js deployment](https://vercel.com/docs/frameworks/full-stack/nextjs)
and [supported Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).

## 2. Import the website in Vercel

1. Open [Vercel](https://vercel.com/new) and sign in using GitHub.
2. Import your **codeatlas-ai** repository.
3. Keep the repository root as Root Directory, and Next.js as Framework Preset.
4. Choose a project name. Vercel will show its assigned production domain; use
   that exact domain in the settings below. A name may already be taken.
5. Add these variables to the **Production** environment before the build:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Your existing Supabase project URL from `.env.local` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Your existing publishable key from `.env.local` |
| `APP_URL` | Your actual HTTPS website origin, for example `https://YOUR_ASSIGNED_NAME.vercel.app` |
| `UPSTASH_REDIS_REST_URL` | Dedicated Redis HTTPS REST endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | Its server-only read/write REST token |
| `ABUSE_IP_HASH_KEY` | Independently generated 64-character random hex value; keep private |

`APP_URL` must be the real origin without an extra path. The example is a
placeholder. If Vercel assigns a different domain, update `APP_URL` and redeploy.
Public Supabase variables are included at build time; changing them also requires
a new build. No custom domain purchase is required to use the assigned domain.

An optional `GITHUB_TOKEN` can be added as a server-only secret for public GitHub
API reads. It is not required for the initial deployment. Keep `WORKER_DATABASE_URL`
and the worker's other settings separate from the web project. Groq is optional.
Production web traffic now requires Redis REST/HMAC settings and migration 021;
follow [production protection setup](production-abuse-protection.md) before release.
Local quota bypasses are retired.

6. Click **Deploy**. If a build fails, inspect the build log before changing
   framework/version settings. The local production build is a separate check;
   successful Vercel execution still needs verification.

Production authentication redirects always use `APP_URL`. For now, test using the
stable production domain. Do not point arbitrary preview deployments at the live
database; configure a separate test Supabase project and origin for previews later.

## 3. Configure Supabase authentication

In your existing Supabase project, open **Authentication → URL Configuration**:

- Set **Site URL** to the exact production website origin used for `APP_URL`.
- Add **Redirect URL** `https://YOUR_ASSIGNED_NAME.vercel.app/auth/callback`, using
  your actual assigned name. The app uses this callback for signup and recovery.
- Keep `http://localhost:3000/auth/callback` if you still test locally.

Use exact production redirect paths as recommended by
[Supabase](https://supabase.com/docs/guides/auth/redirect-urls). A URL change does
not require resetting users, recreating tables or rerunning existing migrations.

Before inviting public users, configure **custom SMTP** in Supabase for signup
and password-reset emails. The built-in email service is restricted and intended
for development; your own successful email tests do not prove delivery to other
users. SMTP credentials go into Supabase, not Vercel or `.env.worker`. See
[Supabase SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp).

Keep database backups and the existing RLS/restricted runner role. If using the
existing development database for this demo, its projects/users and any applied
development quota overrides remain. Do not apply `supabase/dev/` scripts as part
of deployment. Review quotas and isolate production data before a public launch.

## 4. Start the worker on your laptop

Keep Docker Desktop running. In a terminal:

```powershell
cd D:\codeatlas-ai
npm run worker
```

This loads your existing `.env.worker`. For the verified Docker mode, set its
existing `WORKER_SANDBOX` setting to `docker`. If it is still set to `process`, the
worker will continue using development process mode until you change it. Keep the
restricted database connection pointed to the same Supabase project as Vercel.

The website does not need `npm run dev` running locally. Analysis does need the
worker terminal, Docker when selected, Internet and the laptop awake. Stop the
worker gracefully with Ctrl+C when finished. A stopped or sleeping laptop leaves
new jobs waiting; restarting the worker lets the leased queue recover work.

Vercel hosts the Next.js web application, but this existing worker needs a
persistent process and a Docker daemon to launch isolated parser containers.
Uploading `worker/` in the repository does not start that process on Vercel.
Vercel's background-job products would require a separately designed execution
integration; they do not automatically run this Docker-based worker.

Analysis while your laptop is off is now implemented locally for Vercel, with
cloud verification still pending:
[Vercel Daemons](https://vercel.com/docs/daemons) can run the polling worker, and
[Vercel Sandbox](https://vercel.com/kb/guide/docker) provides isolated execution
and supports Docker inside a microVM. This requires a new hosted execution
integration, credential separation, cleanup/resource verification and deployment
tests. These are prepared in [the worker runbook](vercel-worker.md); the worker
instance count is zero and it is not enabled by the website-only configuration. Daemons are
currently in public beta, including Hobby with monthly quotas. Idle worker
memory also consumes quota; see [limits and pricing](https://vercel.com/docs/daemons/limits).

A dedicated Linux worker host remains another option with
[the prepared service and verification runbook](production-worker-verification.md).
The website can stay on Vercel in either arrangement.

## 5. Verify the deployed website

Open the actual production URL and check login, signup confirmation and password
reset, including emails sent to an ordinary test user. Confirm each callback
returns to that URL. Then import a small public repository, confirm queued →
running → succeeded with the local worker running, and open overview, flows,
findings and a source line. Use a disposable import to verify cleanup.

If a job stays queued, check the local worker first. A worker failure does not
require changing Vercel's website build command. Keep public release gated on
email delivery, restored production quotas and the operational checks in the
worker runbook. No cloud project, DNS record, database setting or production
deployment was created by the local configuration changes alone.

## Required abuse-protection setup before release

Apply migration 021 and configure the three server-only Redis/HMAC web settings
listed in [production abuse protection](production-abuse-protection.md). Production
protected requests fail closed without them. Retired local quota installers must
not be used. This preparation has not applied SQL or deployed anything remotely.

## Redis settings preparation without deployment

The private setup file and generated HMAC key are prepared. Follow
[production Redis setup](production-redis-setup.md) to fill the two Upstash REST
fields and verify them. The future website region is now Mumbai (`bom1`) in
`vercel.json`; keep the Redis primary in Mumbai too. No Vercel project/environment
or cloud resource was created by this preparation.
