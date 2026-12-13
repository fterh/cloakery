# cloakery
privacy-first email relay service

## Architecture
- **Backend Compute**: AWS Lambda (Node.js 24)
- **API**: Amazon API Gateway (HTTP API)
- **Database**: Supabase Postgres (managed)
- **KV Store**: Amazon DynamoDB
- **Email**: Amazon SES
- **Storage**: Amazon S3
- **Frontend**: React (TypeScript) + Vite
- **CDN**: Amazon CloudFront

## Setup

### Prerequisites & Self-Hosting Notes
- **Runtime & Tools**: **Node.js 24**, **AWS CLI**, and **Serverless Framework v4** credentials (`SERVERLESS_ACCESS_KEY` or `npx serverless login` locally).
- **Supabase Projects**: Provision two Supabase projects (`dev` and `prod`).
- **Unique S3 Bucket Names**: `serverless.yml` names S3 buckets `${self:service}-${sls:stage}-inbound-email` and `${self:service}-${sls:stage}-static-site`.
  Because S3 bucket names are globally unique, self-hosters must change `service:` in `serverless.yml` to a unique name and update `STACK_NAME` in `.github/workflows/reusable-deploy.yml` to match.
- **AWS Region**: `us-west-1` is hardcoded in `serverless.yml`, `.github/workflows/pipeline.yml`, and `.github/workflows/reusable-deploy.yml`.
  Changing regions requires updating all three files, selecting a region that supports Amazon SES inbound email receiving, and updating the MX endpoint below.

### Local development

1. Install dependencies:
   ```bash
   npm ci
   ```
2. Copy `.env.example` to `.env` (`cp .env.example .env`) and populate:
   - `DATABASE_URL`: Supabase `dev` **Transaction Pooler** connection string.
   - `JWT_SECRET`: Same value as `JWT_SECRET_DEV` for local/dev session compatibility.
   - `TABLE_NAME_LOCAL_DEV`: Deployed `dev` DynamoDB table name (e.g., `<service>-dev-kv`).
3. Ensure your local AWS CLI is configured for `us-west-1` with read/write access to that DynamoDB table, and that the `dev` stage and database migrations have already been deployed.
4. Start the local dev servers:
   ```bash
   npm run dev
   ```
   This starts Vite on `http://localhost:5173` (proxying `/auth`, `/aliases`, and `/test` to `serverless-offline` on `:3000`) against your `dev` DynamoDB table and Supabase instance.
   - Always open **`http://localhost:5173`** (exact hostname and port) — offline WebAuthn origin/RP ID verification and `Secure` session cookies depend on `localhost:5173`.
   - `npm run dev` runs HTTP APIs only; the SES email pipeline is tested via `npm test` or on a deployed AWS stage.
5. Run checks and tests (`biome ci`, backend/frontend `tsc --noEmit`, `vitest run`) with `npm test`, or build the SPA bundle with `npm run build:web`.

### Domain

Assuming that your domain was not registered and configured through AWS:

1. Use AWS Certificate Manager in **`us-east-1`** (required by CloudFront) to request SSL certificates for `domain.tld` and `*.domain.tld` (e.g., `domain.tld` for `prod` and `dev.domain.tld` for `dev`).
   Complete DNS validation so the certificates reach `Issued` status before deploying.
2. Copy the certificate ARNs into your GitHub repository variables (`DOMAIN_DEV_CERTIFICATE_ARN`, `DOMAIN_PROD_CERTIFICATE_ARN`).
3. After deploying each stage, create DNS `CNAME` / `ALIAS` records pointing `domain.tld` (and `dev.domain.tld`) to the deployed CloudFront distribution domain (`*.cloudfront.net`).

See [Serverless Domain Guide](https://www.serverless.com/framework/docs/providers/aws/guide/domains#configuration-options-for-third-party-registrars).

### GitHub Secrets & Variables

`.env` is used only for local development (`npm run dev` / `serverless-offline` via `${env:...}` fallbacks) and never affects deployed AWS stages.
GitHub repository Variables (`vars.*`) and Secrets (`secrets.*`) are used only for CI/CD deployments (`--param` overrides to `serverless deploy` plus CI/CD migration and auth steps).
Only `DATABASE_URL` and `JWT_SECRET` overlap (set `.env` to match `DATABASE_URL_DEV` and `JWT_SECRET_DEV` for local/dev compatibility); `TABLE_NAME_LOCAL_DEV` is local-only (deployed Lambdas use `!Ref CloakeryKV`), while domains, ACM certs, SES rule set, OIDC role, Serverless key, and Supabase migration credentials live only in GitHub Actions.

Provision the following GitHub Actions variables and secrets:

#### Variables
- `DOMAIN_DEV`
- `DOMAIN_PROD`
- `DOMAIN_DEV_CERTIFICATE_ARN` (must be `us-east-1`)
- `DOMAIN_PROD_CERTIFICATE_ARN` (must be `us-east-1`)
- `SES_RULE_SET_NAME` (optional, defaults to `cloakery-inbound`)

#### Secrets
- `AWS_ROLE_ARN`: IAM Role for GitHub Actions OIDC authentication.
  Its trust policy must allow both `pull_request` and `refs/heads/main`, and its permissions must cover CloudFormation, Lambda, API Gateway v2, IAM role creation/`PassRole`, S3, CloudFront, DynamoDB, CloudWatch Logs, ACM read, and SES receipt rules.
- `SERVERLESS_ACCESS_KEY`: Required for Serverless Framework v4 authentication in CI/CD.
- `DATABASE_URL_DEV`: Supabase Transaction Pooler connection string for the `dev` stage.
- `DATABASE_URL_PROD`: Supabase Transaction Pooler connection string for the `prod` stage.
- `JWT_SECRET_DEV`: JWT Secret for the `dev` environment.
- `JWT_SECRET_PROD`: JWT Secret for the `prod` environment.
- `SUPABASE_ACCESS_TOKEN`: Required for Supabase CLI migrations in CI/CD.
- `SUPABASE_PROJECT_ID_DEV`: Project ID for the `dev` Supabase project.
- `SUPABASE_PROJECT_ID_PROD`: Project ID for the `prod` Supabase project.
- `SUPABASE_DB_PASSWORD_DEV`: Database password for the `dev` Supabase project (required for CLI migrations).
- `SUPABASE_DB_PASSWORD_PROD`: Database password for the `prod` Supabase project (required for CLI migrations).

### Database (Supabase)

Cloakery uses separate `dev` and `prod` Supabase Postgres projects.
- Use the **Transaction Pooler** connection string (typically port `6543`) — this is required both for Lambda connection pooling and IPv4 connectivity (Supabase direct connections on port `5432` are IPv6-only by default).
- **Free-tier auto-pause**: Supabase free-tier projects pause after 7 days of inactivity, which breaks email forwarding and replies until manually resumed.

### Email (Amazon SES in `us-west-1`)

> **Existing SES users:** AWS SES allows **only one active receipt rule set per region per AWS account**.
> `EnsureSesRuleSet` activates `cloakery-inbound` (or `SES_RULE_SET_NAME`) unconditionally; if your account already receives email in `us-west-1` for another project, set `SES_RULE_SET_NAME` to your existing active rule set so Cloakery adds its rules there instead of deactivating yours.

Serverless (`serverless.yml`) automatically creates/activates the shared SES Receipt Rule Set and manages separate receipt rules for `dev` and `prod` via `EnsureSesRuleSet` and `InboundReceiptRule`.
Both stages can be deployed in any order, and tearing down one stage does not delete or deactivate the shared rule set.

Remaining external/IAM prerequisites in `us-west-1`:
1. Verify your domain identity (e.g., `domain.tld`, and `dev.domain.tld` if verified separately) in **Amazon SES (`us-west-1`)** with Easy DKIM, plus SPF/DMARC DNS records, and request **SES production access** (SES Sandbox restricts sending to verified addresses only, blocking forwarding/replies to arbitrary addresses).
2. Add wildcard MX records at your DNS provider pointing to SES's `us-west-1` inbound endpoint:
   - `*.domain.tld` → `10 inbound-smtp.us-west-1.amazonaws.com`
   - `*.dev.domain.tld` → `10 inbound-smtp.us-west-1.amazonaws.com`
3. Ensure `AWS_ROLE_ARN` allows SES receipt rule management (`ses:CreateReceiptRule`, `ses:UpdateReceiptRule`, `ses:DeleteReceiptRule`, `ses:DescribeReceiptRule`, `ses:DescribeReceiptRuleSet`).

### Generating Secrets

#### JWT Secret
For `JWT_SECRET_*`, use a cryptographically secure random string:
```bash
# Generates a 256-bit secret encoded as a 64-character hex string
openssl rand -hex 32
```

## Deployment

### GitHub Actions (Automated)
- **PRs targeting `main`**: Validates (`npm test` + OIDC check) and deploys to the `dev` stage.
- **Pushes to `main`**: Validates and deploys to the `prod` stage.
- **Manual `workflow_dispatch`**: Runs validation checks only (`deploy-stage` and `deploy-prod` do not run on manual dispatch).

### Manual CLI Deployment
1. Push database migrations to the target Supabase project:
   ```bash
   npx supabase link --project-ref <project-id> --password <db-password>
   npx supabase db push
   ```
2. Deploy the backend and AWS resources:
   ```bash
   npx serverless deploy --stage <dev|prod> \
     --param="domain=<domain>" \
     --param="domain_certificate_arn=<acm-arn>" \
     --param="database_url=<supabase-pooler-url>" \
     --param="jwt_secret=<jwt-secret>" \
     --param="ses_rule_set_name=<rule-set-name>"
   ```
3. Build and deploy the frontend to S3 and invalidate CloudFront (using the `StaticSiteBucketName` and `CloudFrontDistributionId` stack outputs):
   ```bash
   npm run build:web
   aws s3 sync ./public s3://<bucket-name> --delete
   aws cloudfront create-invalidation --distribution-id <distribution-id> --paths "/*"
   ```

## Operational Notes & Limitations
- **Ephemeral email staging**: Raw emails are temporarily staged in an AES256-encrypted S3 bucket (`InboundEmailBucket`), deleted immediately after error-free Lambda processing, and expired after 1 day via lifecycle rule if retained after an error.
- **Passkey-only authentication**: There are no passwords, no multi-passkey management UI, and no self-service account recovery; losing your registered passkey locks out the account.
- **Outbound email requirements**: Replying from an alias requires your real email provider to pass DMARC or aligned SPF checks.
  Initiating brand-new ("cold") outbound emails from an alias in the Dashboard is not yet implemented.
- **Costs & licensing**: Low-volume usage typically fits within AWS and Supabase free tiers, though CloudFront, SES, S3, DynamoDB, Supabase Pro (to avoid auto-pause), and Serverless Framework v4 licensing (for larger commercial organizations) can incur costs.
