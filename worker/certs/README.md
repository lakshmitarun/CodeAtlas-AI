# Supabase database CA

`supabase-ca.crt` is a public trust certificate, not a credential.

Source: https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt

The URL was verified against the official Supabase dashboard's
`apps/studio/hooks/custom-content/custom-content.json` and its Database Settings
SSL certificate download component. Supabase's database/pooler certificate chain
needs this CA for strict verification; using the system store alone may fail.

The worker applies this trust anchor only to Supabase database and pooler hosts.
Certificate-chain and hostname verification remain enabled. For other hosts it
uses Node's normal CA configuration. Never disable `rejectUnauthorized` as a
workaround for a connection error.
