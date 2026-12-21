# Deploy Catch Up

## Free portfolio deployment

Use a Render free web service, a Neon free PostgreSQL project, and Brevo transactional email. Catch Up can store file bytes in PostgreSQL instead of relying on Render's temporary filesystem. The database-backed mode has a shared 100 MiB attachment quota and the same 10 MiB per-file limit. It is suitable for a small portfolio deployment.

Render's free service sleeps after 15 minutes without incoming traffic. It resumes on the next request or WebSocket connection, so scheduled reminders can be delayed until the service wakes. For dependable background notification timing and a public production launch, use an always-on service and increase storage capacity when needed. [Render free plan](https://render.com/docs/free) · [Neon pricing](https://neon.com/pricing)

### 1. Database

1. Create a project at [Neon](https://console.neon.tech/). Choose PostgreSQL 17 and a region close to the application host.
2. Open **Connect** in the project dashboard. Copy the direct PostgreSQL connection string, including `sslmode=require`. Keep it private.
3. Leave the new database empty. The Docker start command applies all Prisma migrations automatically. Create production accounts in the new database; do not import local demonstration data unless you intend to migrate it.

### 2. Email verification and password recovery

1. Create a [Brevo](https://www.brevo.com/) account and register a sender email address in the Senders settings. Confirm the verification email.
2. Open **SMTP & API**, generate an API key, and save it in your password manager.
3. Use `ACCOUNT_EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, and the verified plain email address as `ACCOUNT_EMAIL_FROM`.
4. If you have your own domain, authenticate it with the provider. You can alternatively use Resend with a verified domain and set `ACCOUNT_EMAIL_PROVIDER=resend` and `RESEND_API_KEY`.

Brevo's free plan includes up to 300 email sends per day. It may temporarily rewrite free-mail sender addresses, and actual transactional activation and delivery depend on your provider account. Use an authenticated domain for regular public registration. [Brevo free plan](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) · [Sender requirements](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders)

### 3. App hosting and notifications

1. In the [Render dashboard](https://dashboard.render.com/), create a **Web Service** from the GitHub repository on `main`. Set the language to Docker, use the repository root and its existing `Dockerfile`, select the Free instance, and set the health check path to `/api/health`.
2. Generate two different random secrets using `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. From the repository root, generate a new notification key pair with `npm --prefix server exec -- web-push generate-vapid-keys`.
3. Add the following environment variables in Render. Keep keys stable across redeploys. Replace placeholders with your actual provider settings.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `CLIENT_URL` | The exact HTTPS Render service URL, without a trailing slash |
| `DATABASE_URL` | Neon direct PostgreSQL connection string |
| `JWT_SECRET` | First generated secret |
| `TOTP_ENCRYPTION_KEY` | Second generated secret |
| `UPLOAD_STORAGE` | `database` |
| `ACCOUNT_EMAIL_PROVIDER` | `brevo` |
| `ACCOUNT_EMAIL_FROM` | Verified Brevo sender email address |
| `BREVO_API_KEY` | Sending API key |
| `VAPID_PUBLIC_KEY` | Generated public key |
| `VAPID_PRIVATE_KEY` | Generated private key |
| `VAPID_SUBJECT` | `mailto:your-contact-email@example.com` |

Production requires verified email. The Docker image sets the application paths and listens on the port supplied by Render. Leave `TRUST_PROXY` unset until you have verified the host's trusted proxy path. The free instance is intended for hobby and demonstration workloads.

4. Deploy. When the service is healthy, register your own production account and verify it using the real email. Set `BOOTSTRAP_ADMIN_EMAIL` to that verified email and redeploy once to grant moderation access.
5. In Catch Up → Settings → Notifications, enable browser notifications and grant the permission. Test a message and a follow-up reminder using two real, separate accounts.

[Render Docker deployment](https://render.com/docs/docker) · [Brevo transactional API](https://developers.brevo.com/docs/send-a-transactional-email)

### 4. Private object storage (recommended for file sharing)

1. In [Cloudflare R2](https://dash.cloudflare.com/), activate R2 and create a private Standard bucket named `catch-up-attachments`. Keep public access disabled.
2. Create an R2 API token with Object Read & Write permissions restricted to this bucket. Copy the S3 endpoint, access key ID and secret access key into Render's environment settings.

| Variable | Value |
| --- | --- |
| `UPLOAD_STORAGE` | `object` |
| `S3_BUCKET` | `catch-up-attachments` |
| `S3_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_REGION` | `auto` |
| `S3_ACCESS_KEY_ID` | Bucket-scoped access key ID |
| `S3_SECRET_ACCESS_KEY` | Bucket-scoped secret access key |

3. Redeploy and check `/api/health` reports `uploadStorage: "object"`. Send a file from one account, download it from another authorized account, and repeat after a service restart. Confirm a third account outside the conversation cannot download it.

For Backblaze B2, create a private bucket and a bucket-scoped Read and Write application key. Use the bucket's S3 endpoint (for example `https://s3.us-east-005.backblazeb2.com`), `S3_REGION=us-east-005`, the B2 key ID as `S3_ACCESS_KEY_ID`, and the application key as `S3_SECRET_ACCESS_KEY`. Catch Up also derives the region from the B2 endpoint automatically. Set the bucket lifecycle to keep only the last version so deleted objects' older versions are cleaned up. [Backblaze S3 setup](https://help.backblaze.com/hc/en-us/articles/360047425453-Getting-Started-with-the-S3-Compatible-API) · [Lifecycle rules](https://www.backblaze.com/docs/cloud-storage-lifecycle-rules)

New files use the private bucket, with access controlled by the application and metadata in PostgreSQL. Existing database-backed files remain readable. If reverting to database-backed writes, retain the S3 credentials so existing object-backed files remain readable. The application enforces a shared 2 GiB object quota and a 10 MiB individual upload limit. R2 Standard has a free monthly allowance of 10 GB-month, 1 million Class A requests and 10 million Class B requests. Activation and usage beyond the free allowance may require billing. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [R2 setup](https://developers.cloudflare.com/r2/get-started/) · [API tokens](https://developers.cloudflare.com/r2/api/tokens/)

## Before opening registration

| Set up | What Catch Up needs |
| --- | --- |
| Application host | One long-running Node.js 26 container that serves the built React app, Express, and Socket.IO from the same origin. Set the host’s port as `PORT` and use `/api/health` for readiness. |
| Database | A dedicated PostgreSQL database with automated backups. Set `DATABASE_URL` as a secret and use the provider’s TLS settings. The image runs `prisma migrate deploy` before starting. Back up the database before applying migrations and verify you can restore it. |
| Domain and TLS | Set `CLIENT_URL` to the exact HTTPS origin, such as `https://chat.example.com`. Configure the proxy for WebSocket upgrades and leave its idle timeout above the sum of the server’s ping interval and timeout. |
| Trusted proxy | Set `TRUST_PROXY` to the actual proxy IP or CIDR when traffic can only reach the app through that proxy and it controls forwarded headers. Leave it unset for direct traffic. Check the host’s guidance before configuring it. |
| Application secrets | Generate a unique `JWT_SECRET` with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Store it in the host’s secret manager. Set a separate `TOTP_ENCRYPTION_KEY` and back it up securely. Losing that key makes previously enrolled authenticators unusable. |
| Uploads | Use private object storage as described above, or set `UPLOAD_STORAGE=database` on ephemeral hosts for the 100 MiB shared allowance. With the default filesystem mode, mount a persistent volume at `/var/lib/hearth/uploads` and back it up alongside PostgreSQL. Test an upload, restart the service, and download it as a member of the chat. The per-file upload limit is 10 MiB. |
| Owner account | Register the intended administrator on a private staging instance first. Set `BOOTSTRAP_ADMIN_EMAIL` to that account’s email and restart while there are no existing server admins. Verify the owner role before opening registration. Audit admin roles if you’re upgrading a database created by an older build. |
| Optional browser push | Generate a VAPID key pair and configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and a real contact URI in `VAPID_SUBJECT`. Test notifications on supported devices over HTTPS. |
| Account email | Configure a verified sender in Brevo or Resend and select the matching email provider and API key. Production always requires verified email and refuses to start without a mail provider. Existing accounts must verify before continuing to use the workspace. Set `REQUIRE_VERIFIED_EMAIL=true` to exercise the gate in development with a configured provider. |
| Operations | Set up operational alerts for failed health checks, application errors, failed mail delivery, and storage pressure. |

Proxy and migration references. [Express behind proxies](https://expressjs.com/guide/behind-proxies/) · [Socket.IO reverse proxies](https://socket.io/docs/v4/reverse-proxy/) · [Prisma development and production migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production).

## Release checks

1. Point CI and local tests to their own disposable database. Run the commands in [Verify](../README.md#verify).
2. Build the image with `docker build -t catch-up .` and run it on a private staging URL with production settings, PostgreSQL, and the uploads volume. The container sets `NODE_ENV=production`; the app checks the HTTPS origin and presence of the database and signing secret at startup.
3. On the actual HTTPS URL, register two accounts and verify each from a delivered email. Reset one password and confirm its previous session is signed out. Test a private reminder from its email-verified account with browser notifications enabled. Send a group message, mark it as a decision, and confirm it appears in the other member’s group summary.
   Assign the decision to the second account with a deadline, check its catch-up digest and completion state, and review a test report with the server administrator. Verify an ordinary member cannot open the moderation dashboard.
4. Drop the connection in one browser, queue a message and a file, then reload and reconnect. Confirm the queued send appears once for the other member. Restart the service and verify sessions, chat history, and uploaded files still work.
5. Run a backup restore drill. Keep the previous image for rollback and check migration compatibility before rolling back. Add a second server instance only after choosing a shared Socket.IO adapter and coordinated rate limiting.

Account email uses single-use links. Verification expires after 24 hours and reset expires after 30 minutes. Password reset preserves the account’s two-factor settings. Delivery to a real inbox depends on the mail provider and domain configuration. [Resend Email API](https://resend.com/docs/api-reference/emails/send-email) · [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

## Design references

The app uses its own layout, the bundled Lucide icons, and self-hosted Inter for headings with native system type for controls and body text. Reference screens informed the placement of search and the distinction between an inbox and a thread. [Free Figma messaging components](https://www.untitledui.com/components/messaging) · [Dribbble inbox and conversation reference](https://dribbble.com/shots/26548214-Dark-Mode-Chat-App-UI-UX-Design) · [Bundled icon license](../client/public/third-party-notices.txt) · [Inter license](../client/public/fonts/inter-license.txt).
