# Email password recovery

Users choose **Forgot password?** from `/login`, enter their email at
`/forgot-password`, and open the latest Supabase recovery email in the same
browser that requested it. `/auth/callback` exchanges the one-time code using
the cookie-based PKCE verifier. The SDK's recovery type sends them to
`/reset-password`; normal signup confirmation still goes to the dashboard.

The reset form verifies the current user with Supabase Auth on both rendering
and submission. It updates only that session's account, requires matching
12–128 character passwords, then attempts to sign out locally and returns to
sign in with a success message. Signed-in users can also use this form for
their own account. No user ID or email from the password form controls the
account being changed. No service-role credential is used.

## Supabase setup

No new environment variables, SQL migrations or email provider integration are
needed in this app. It uses the existing public Supabase configuration and
`APP_URL`. Supabase Auth must have email/password enabled, and the existing
callback `<APP_URL>/auth/callback` must be allowed under **Authentication →
URL Configuration → Redirect URLs**. For local development this is
`http://localhost:3000/auth/callback`. Keep **Reset password** emails linking to
`{{ .ConfirmationURL }}`; custom token-hash confirmation templates target a
different flow and are not handled by this callback. Use the exact app origin
and same browser profile throughout the flow.

Supabase sends the email and enforces its email rate limits/password policy.
Production delivery requires appropriate Supabase email/SMTP configuration.
The app reports request throttling and provider outages safely, and confirms
requests without revealing whether an email is registered. Passwords and
provider diagnostics are not included in URLs, UI messages or application logs.

## Test

1. Start the app and choose **Forgot password?** from sign in.
2. Enter the email of your own test account. Check the inbox and spam folder,
   or the local Supabase Mailpit inbox if using a local stack.
3. Open the latest link in that browser. The reset form should appear; the
   callback code should no longer be in the address bar.
4. Try different confirmation passwords; the form should reject them. Use
   matching new passwords of at least 12 characters and save.
5. Sign in using the new password and verify that your repositories remain.
   Sign out and check that the old password no longer signs in.
6. Try an expired/already-used link, or open the link in a different browser.
   It should show recovery guidance without changing any password.
7. Open `/reset-password` without a session: it should offer a new reset email,
   without displaying the password form.

Automated tests mock Auth to exercise validation, session verification, callback
origin enforcement, recovery routing, PKCE flow IDs, provider errors and safe
responses. They do not send a real email or change a real account password.

References: [Supabase reset API](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail)
and [password authentication](https://supabase.com/docs/guides/auth/passwords).
