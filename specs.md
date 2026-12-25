# **Cloakery \- Technical Specification**

## **1\. Introduction**

**Cloakery** is an open-source, privacy-first email aliasing service that enables users to generate disposable email addresses that seamlessly forward to their primary inbox.
Furthermore, it allows users to reply to these forwarded emails while preserving their privacy; outbound replies automatically appear to originate from the generated alias rather than the user's real email address.

### **1.1 Core Features**

* **Disposable Aliases:** Generation of custom or randomized email aliases scoped to a user's unique username (e.g., alias@username.cloakery.io).  
* **Alias Expiration (TTL):** Optional timezone-aware expiration date (expiring at 23:59 on the selected date in the chosen IANA timezone, stored as UTC `TIMESTAMPTZ`), configurable on creation and editable or clearable afterward; expired aliases are excluded and lazy-deleted on alias fetch (`GET /aliases`), creation (`POST /aliases`), and email processing, and optimistically hidden on the client.  
* **Seamless Forwarding:** Routing of inbound emails to a user's registered email address.  
* **Privacy-Preserving Replies:** Dynamic generation of Reply-To headers utilizing an encoded sender format (`{alias}+{encoded_sender_email}@{username}.cloakery.io`).  
* **Ephemeral Processing:** No permanent retention of email content. SES temporarily stages raw emails in an AES256-encrypted S3 bucket (`InboundEmailBucket`, `inbound/` prefix) for Lambda processing; the Lambda deletes staged objects immediately upon error-free completion, and a 1-day S3 lifecycle rule (`ExpireInboundFailsafe`) expires any object retained after a processing error.  
* **Resilient Delivery:** Failsafe mechanism that packages the original raw email as an attachment (up to 29 MiB raw size) and delivers it to the user if inline processing or delivery encounters an error, or as a precaution when an encoded `Reply-To` local-part exceeds 64 characters.  
* **Passkey Authentication:** Highly secure, passwordless authentication using WebAuthn.

## **2\. System Architecture**

The infrastructure utilizes AWS serverless components paired with Supabase for managed PostgreSQL to ensure zero-maintenance scaling, high availability, and low operational costs.

* **Frontend:** Amazon S3 \+ Amazon CloudFront (Static SPA hosting with a CloudFront Function SPA URL rewriter; CloudFront also proxies `/test`, `/auth/*`, and `/aliases*` to API Gateway)  
* **Backend API:** Amazon API Gateway (HTTP API) \+ AWS Lambda (RESTful endpoints)  
* **Relational Database:** Supabase (Managed PostgreSQL), queried via Kysely \+ `pg`, with schema migrations managed via Supabase CLI  
* **Key-Value Store:** Amazon DynamoDB (Ephemeral WebAuthn authentication challenges with TTL). UI preferences (theme) and client caches are stored client-side in browser `localStorage`, not DynamoDB.  
* **Inbound Email Pipeline:** Amazon SES Inbound Routing (shared receipt rule set activated via `EnsureSesRuleSet` Custom Resource) -> S3 Staging Bucket (AES256, 1-day failsafe TTL) -> Unified Email Processor Lambda -> Amazon SES  
* **Outbound Email Pipeline:** Amazon SES Inbound Routing (Reply Address) -> S3 Staging Bucket -> Unified Email Processor Lambda -> Amazon SES Outbound

## **3\. Data Model**

The primary relational data is housed in Supabase (PostgreSQL), while transient WebAuthn authentication challenges are managed in Amazon DynamoDB.

### **3.1 Relational Schema (Supabase PostgreSQL)**
**Table: users**

| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| id | UUID | PRIMARY KEY | Unique identifier for the user. |
| username | VARCHAR(50) | UNIQUE, NOT NULL | Public handle used in the email sub-domain (RFC 1123 lowercase: 1–50 letters, digits, hyphens; no leading/trailing hyphens). |
| email | VARCHAR(255) | UNIQUE, NOT NULL | The user's actual email address. |
| created\_at | TIMESTAMPTZ | DEFAULT CURRENT\_TIMESTAMP, NOT NULL | System timestamp of account creation. |
| updated\_at | TIMESTAMPTZ | DEFAULT CURRENT\_TIMESTAMP, NOT NULL | System timestamp of account update (auto-updated via trigger). |

**Table: passkeys**

| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| id | VARCHAR | PRIMARY KEY | The WebAuthn credential ID. |
| user\_id | UUID | FOREIGN KEY (CASCADE), NOT NULL, INDEX | Reference to users.id. |
| public\_key | BYTEA | NOT NULL | Stored public key for assertion. |
| counter | BIGINT | NOT NULL | Signature counter for replay attack prevention. |
| created\_at | TIMESTAMPTZ | DEFAULT CURRENT\_TIMESTAMP, NOT NULL | System timestamp of passkey creation. |

**Table: aliases**

| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| id | UUID | PRIMARY KEY | Unique identifier for the alias. |
| user\_id | UUID | FOREIGN KEY (CASCADE), NOT NULL | Reference to users.id. |
| alias | VARCHAR(255) | NOT NULL | The local-part prefix (e.g., shopping), validated as 1–64 lowercase alphanumeric characters with single `-` or `_` separators. |
| description | TEXT | | Optional description about the alias. |
| is\_active | BOOLEAN | DEFAULT TRUE, NOT NULL | Toggle to pause/resume forwarding. |
| emails\_forwarded | INTEGER | DEFAULT 0, NOT NULL | Count of inbound emails successfully forwarded inline. |
| spam\_blocked | INTEGER | DEFAULT 0, NOT NULL | Count of inbound emails dropped due to SES spam/virus verdict failures or a paused alias. |
| expires\_at | TIMESTAMPTZ | | Optional UTC expiration timestamp (nullable). |
| created\_at | TIMESTAMPTZ | DEFAULT CURRENT\_TIMESTAMP, NOT NULL | System timestamp of alias creation. |

*Constraint Note: A composite UNIQUE(user\_id, alias) constraint enforces that a user cannot create duplicate aliases, and a partial index `idx_aliases_user_expires_at` on `(user_id, expires_at) WHERE expires_at IS NOT NULL` supports efficient expiration filtering and lazy deletion.
`GET /aliases` and `POST /aliases` lazy-delete expired aliases for the authenticated user (`DELETE ... WHERE user_id = $1 AND expires_at IS NOT NULL AND expires_at <= NOW()`), while `PATCH /aliases/:id` only updates unexpired aliases (`expires_at IS NULL OR expires_at > NOW()`).
All foreign keys use ON DELETE CASCADE to ensure data integrity during user deletion.*

### **3.2 Ephemeral Challenge Schema (Amazon DynamoDB)**

**Table: CloakeryKV** (`${service}-${stage}-kv`)

* **Partition Key:** `pk` (String).
  Formatted as `AUTH_CHALLENGE#<email>` (registration), `LOGIN_CHALLENGE#<challengeId>` (discoverable passkey login), or `AUTH_CHALLENGE#<username>` (temporary legacy login compatibility during rollout).  
* **Attributes:** `data` (JSON payload holding the WebAuthn cryptographic challenge and associated registration/login context) and `expires_at` (Unix epoch seconds configured as the DynamoDB TTL attribute for automatic expiration).
  Reads validate `expires_at` explicitly on the application side before DynamoDB's asynchronous TTL reaper runs, and login challenges are consumed atomically via `DeleteItem` (`ReturnValues: "ALL_OLD"`) to enforce single-use replay protection.  
* *Note: UI preferences (such as theme selection) and client caches are persisted in browser `localStorage` rather than DynamoDB.*

## **4\. Authentication & Security**

Cloakery relies exclusively on WebAuthn (Passkeys) via the @simplewebauthn library, omitting traditional passwords entirely.

### **4.1 Registration Flow**

1. **Initiate:** User submits a desired username and their email address via the client. The backend validates RFC 1123 lowercase username syntax (1–50 characters), standard email syntax, and uniqueness.  
2. **Challenge:** Lambda backend generates a WebAuthn registration challenge with `residentKey: "required"`, `userID` bound to `users.id` (UTF-8 bytes), and `userDisplayName` set to `username`, and caches it in DynamoDB under `AUTH_CHALLENGE#<email>` with a 5-minute TTL.  
3. **Prompt:** Client-side application invokes the browser's WebAuthn API (FaceID, TouchID, YubiKey, etc.).  
4. **Verify & Persist:** Lambda cryptographically verifies the signature, provisions the user and passkey records transactionally in Supabase PostgreSQL, and deletes the challenge from DynamoDB.  
5. **Session:** A 7-day JSON Web Token (JWT) is issued and set in the `session` cookie with `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/`.

### **4.2 Login Flow**

1. **Initiate:** User clicks **Sign in with passkey** on `/login` (`POST /auth/login/options` with `{}`).
   No username input is required.  
2. **Challenge:** Backend generates a discoverable assertion challenge (omitting `allowCredentials`), creates a UUID `challengeId`, caches `{ challenge }` in DynamoDB under `LOGIN_CHALLENGE#<challengeId>` with a 5-minute TTL, and returns `{ ...authOptions, challengeId }`.
   During zero-downtime rollout, the backend temporarily retains backward compatibility for legacy `{ username }` requests keyed by `AUTH_CHALLENGE#<username>`.  
3. **Prompt & Verify:** Client opens the browser/OS passkey picker (`startAuthentication` with `challengeId` stripped from `optionsJSON`) and sends `{ challengeId, response }` to `POST /auth/login/verify`.
   Lambda atomically consumes `LOGIN_CHALLENGE#<challengeId>` via `DeleteItem` (`ReturnValues: "ALL_OLD"`), looks up the passkey row by `response.id`, verifies the signature against the stored `public_key` (returning `400` on verification errors), and updates `counter` to the authenticator's new counter.  
4. **Session:** A fresh 7-day JWT `session` cookie (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`) is issued for `passkey.user_id`.

### **4.3 Session Management**

* **`GET /auth/me`:** Verifies the `session` JWT cookie and returns the authenticated user profile `{ id, username, email, emailDomain }`.  
* **`POST /auth/logout`:** Clears the `session` cookie (`Max-Age=0`).

## **5\. Core Email Workflows**

### **5.1 Inbound Routing (Receiving)**

1. **Trigger:** External sender transmits an email to `alias@username.cloakery.io`.  
2. **Ingestion:** The shared SES Inbound Rule (`ScanEnabled: true`) stages the raw email in S3 (`InboundEmailBucket`, `inbound/{messageId}`) and triggers the **Unified Email Processor Lambda** asynchronously (`InvocationType: Event`). On error-free completion, the Lambda deletes the staged S3 object; if an error occurs, the object remains until the 1-day lifecycle rule (`ExpireInboundFailsafe`) expires it.  
3. **Validation & Filtering:**  
   * Lambda queries Supabase PostgreSQL to verify the alias exists and is not expired (`expires_at IS NULL OR expires_at > NOW()`) for the specified username; unknown or expired aliases are dropped silently (without incrementing `spam_blocked`), and encountering an expired alias triggers lazy deletion of all expired aliases for that user.  
   * Direct self-emails from the user's registered `real_email` to `{alias}@{username}.cloakery.io` are blocked, logged, and reported back to `real_email` via a plain-text error notification.  
   * If the alias is paused (`is_active == FALSE`) or SES `spamVerdict` / `virusVerdict` is `FAIL`, the email is dropped and `aliases.spam_blocked` is incremented.  
4. **Transformation:**  
   * Sender's email address is encoded using unpadded lowercase base32.  
   * The `Reply-To` header is set to: `{alias}+{encoded_sender_email}@{username}.cloakery.io`.  
   * The `From` header is rewritten to `"Original Name (sender@example.com)" <{alias}+{encoded_sender_email}@{username}.cloakery.io>` (or `"sender@example.com" <...>` when no distinct display name is present, using RFC 2047 UTF-8 Base64 encoding for non-ASCII display names).  
   * Existing `From`, `Reply-To`, `Return-Path`, `Sender`, `DKIM-Signature`, `DomainKey-Signature`, and `X-SES-*` headers are stripped.  
   * If `{alias}+{encoded_sender_email}` exceeds the 64-character [RFC 3696](https://datatracker.ietf.org/doc/html/rfc3696) local-part guideline, inline forwarding is still attempted with that address, and the Lambda additionally sends a precautionary diagnostic email to `real_email` with the original raw `.eml` attached.  
5. **Dispatch:** Lambda forwards the modified email to the user's `real_email` via SES and increments `aliases.emails_forwarded`.  
6. **Error Handling:** If MIME parsing, transformation, or SES forwarding fails, a try-catch block catches the exception. The Lambda takes the raw inbound `.eml` payload (read from S3), attaches it as `original.eml` to a diagnostic email, and sends it to `real_email` to prevent data loss. Attachments are included for raw emails up to 29 MiB (`MAX_FALLBACK_RAW_BYTES`, leaving headroom for base64 expansion under SES's 40 MB raw email limit); larger messages still receive the diagnostic notice without the attachment.

### **5.2 Outbound Routing (Replying)**

1. **Trigger:** User replies to a forwarded email. The message is sent to `{alias}+{encoded_sender_email}@{username}.cloakery.io` (using unpadded lowercase base32 encoding).  
2. **Ingestion:** The shared SES Inbound Rule stages the message in S3 and triggers the unified Email Processor Lambda, which routes recipients containing `+` in the local-part to the outbound pipeline.  
3. **Extraction & Validation:**  
   * Lambda extracts `alias`, `username`, and strictly stateless `encoded_sender_email` from the recipient address, decoding and validating the external target email (blocking self-loops to the same alias as well as any other encoded reply address `local+...@user.{domain}` on the same domain).  
   * Verifies that the alias exists, is not expired (`expires_at IS NULL OR expires_at > NOW()`), and is active (`is_active == TRUE`), spam/virus verdicts pass, and a single `From` header matches the user's registered `real_email` with passing DMARC or aligned SPF authentication.  
4. **Transformation:**  
   * Applies a strict privacy header allowlist (preserving threading, content, and priority headers: `Subject`, `Date`, `MIME-Version`, `Content-Type`, `Content-Transfer-Encoding`, `Content-Disposition`, `Content-Language`, `Content-Description`, `In-Reply-To`, `References`, `Thread-Topic`, `Thread-Index`, `Importance`, `Priority`, and `X-Priority`) and strips all other routing, client, and provider headers (`Received`, `Return-Path`, `Reply-To`, `Cc`, `Bcc`, `DKIM-Signature`, other `X-*`, etc.).  
   * Sets `From` strictly to `{alias}@{username}.cloakery.io` (no display name), `To` to the decoded external recipient, and generates a fresh `Message-ID` on `{username}.cloakery.io`.  
5. **Dispatch & Error Handling:**  
   * Lambda utilizes SES Outbound to deliver the reply to the external recipient (without modifying inbound forwarding/blocked counters).  
   * Unauthorized/spoofed attempts on `{alias}+{encoded}@{username}.cloakery.io`, direct sends from the user's registered email to `{alias}@{username}.cloakery.io`, and other outbound failures (paused alias, malformed reply address, spam/virus block, SES error) are aborted/dropped externally, logged to CloudWatch, and reported to the user's registered `real_email` via a plain-text notification email. Unknown or expired aliases are dropped and logged silently (without sending an error notification), and encountering an expired alias triggers lazy deletion of all expired aliases for that user.

## **6\. Implementation Phases**

1. **Phase 1: Infrastructure Foundations**  
   * Configure AWS services (API Gateway, SES, Lambda, S3 inbound staging bucket, CloudFront) and shared SES receipt rule set activation (`EnsureSesRuleSet` Custom Resource).  
   * Configure SES domain identity and MX records for cloakery.io.  
2. **Phase 2: CI/CD Pipeline Setup**  
   * Setup GitHub Actions workflows.  
   * Integrate Biome for linting/formatting and define deploy steps.  
   * Establish OIDC trust between GitHub and AWS.  
3. **Phase 3: Passkey Authentication Logic**  
   * Implement WebAuthn Registration/Login endpoints and JWT cookie management.  
4. **Phase 4: Dashboard & Alias Management**  
   * Build S3/CloudFront SPA frontend and Supabase PostgreSQL CRUD APIs.  
5. **Phase 5: Inbound Email Pipeline**  
   * Develop Lambda encoding logic, SES forwarding, and fallback attachment error-handling.  
6. **Phase 6: Outbound Email Pipeline**  
   * Develop stateless Lambda decoding logic, sender anti-spoofing verification, strict privacy header allowlist rewriting, error notifications, and unified SES Lambda routing.  
7. **Phase 7: Initiating New ("Cold") Outbound Emails (Follow-up)**  
   * Add a Dashboard reverse-alias address generator computing `{alias}+{encoded_recipient}@{username}.cloakery.io` so users can initiate new outbound conversations from any alias using their regular mail client.  
8. **Phase 8: One-Step Discoverable Passkey Login**  
   * Replace username-first login with discoverable-credential passkey selection (`LOGIN_CHALLENGE#<challengeId>`, atomic single-use challenge consumption, and `residentKey: "required"` with `userID` bound to `users.id` for new registrations).

## **7\. Development & Operations**

### **7.1 Tooling**

* **Language:** TypeScript (Strict Mode) across frontend and backend.  
* **Linter & Formatter:** **Biome** for instantaneous code quality checks.  
* **Infrastructure as Code:** Serverless framework.  
* **Database Migrations:** Supabase CLI.

### **7.2 CI/CD Pipeline (GitHub Actions)**

* **Validation Checks:** On PRs and pushes to `main`, execution of `npm test` (`biome ci`, backend and frontend `tsc --noEmit`, and `vitest run`) plus AWS OIDC identity verification (`validate-cd`).  
* **Staging & Production Deployment:** A reusable deploy workflow runs automatically on PRs (`dev` stage) and pushes to `main` (`prod` stage), authenticated securely via GitHub OIDC:  
  * Runs Supabase database migrations (`npx supabase link` and `npx supabase db push`).  
  * Deploys backend Lambdas and AWS infrastructure via `serverless deploy`.  
  * Builds the frontend SPA (`npm run build:web`), syncs `./public` to S3 (`--delete`), and invalidates the CloudFront cache (`/*`).
