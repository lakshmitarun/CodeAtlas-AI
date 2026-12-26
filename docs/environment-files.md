# Which environment file to edit

| File | Purpose | Put real values here? |
| --- | --- | --- |
| `.env.local` | The web app: Supabase URL, publishable key, app URL | Yes |
| `.env.worker` | The separate worker: restricted database connection/password and parser mode | Yes |
| `.env.example` | Public instructions/template for the web app | No |
| `.env.worker.example` | Public instructions/template for the worker | No |

Keep all four files. Edit only `.env.local` and `.env.worker` for your own settings. They are ignored by Git. The example files are safe to share only while they contain placeholders and no real secrets.

`npm run dev` loads the web app settings. `npm run worker` loads `.env.worker` and does not load `.env.local`. No additional API key is needed for the worker to process public repositories within GitHub's unauthenticated allowance.

The Supabase CA certificate is public connection-trust data, not a password. The worker loads it automatically; you do not need to add it to an environment file.
