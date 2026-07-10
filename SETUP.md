# AWS Billing Partner Portal — Setup Guide

## Prerequisites

- Node.js >= 20
- pnpm >= 9
- Python >= 3.12
- uv (Python package manager)
- Docker (required for building the Fargate container image)
- AWS CLI v2 configured with credentials
- AWS CDK CLI (`npm install -g aws-cdk`)

## Quick Start (Local Development)

```bash
# 1. Clone and install
git clone <repo-url> && cd sample-billing-transfer-workflow-automation
pnpm install && uv sync

# 2. Configure environment
pnpm configure
# Or manually: cp .env.example .env and edit

# 3. Deploy infrastructure
AWS_PROFILE=your-billing-profile pnpm nx run @billing-partner-portal/infra:deploy

# 4. Load runtime config (Cognito + API endpoints)
pnpm nx run @billing-partner-portal/portal-website:load:runtime-config

# 5. Run locally
pnpm nx run @billing-partner-portal/portal-website:serve-local --skip-nx-cache
```

## Deploy to AWS

```bash
# Build everything
pnpm nx run-many --target build --all

# Bootstrap CDK (first time only)
AWS_PROFILE=your-billing-profile pnpm nx run @billing-partner-portal/infra:bootstrap

# Deploy
AWS_PROFILE=your-billing-profile pnpm nx run @billing-partner-portal/infra:deploy
```

The deploy outputs will include:
- CloudFront URL for the portal
- Cognito User Pool ID (create users via CLI)
- API Gateway endpoint

## Architecture

```
React (Cloudscape) → CloudFront → API Gateway (Cognito auth) → ALB → ECS Fargate (FastAPI)
                                                                          ├── boto3 (all billing/cost APIs)
                                                                          ├── Strands Agents + MCP (chat only)
                                                                          ├── Athena/Glue (CUR queries)
                                                                          └── STS AssumeRole (cross-account)
```

## Security

- **API Gateway + Cognito** — JWT validation on all API requests
- **Origin-Verify Header** — API Gateway injects a shared secret; backend rejects direct ALB access
- **WAF** — CloudFront protected by AWS WAF WebACL
- **Parameterized queries** — Athena queries use execution parameters
- **Bedrock Guardrails** — Content filtering on chat input/output

## Creating Users

Users are managed via Cognito (self-signup disabled):

```bash
aws cognito-idp admin-create-user \
  --user-pool-id <UserPoolId from deploy output> \
  --username admin \
  --temporary-password 'TempPass123!' \
  --user-attributes Name=email,Value=your@email.com Name=email_verified,Value=true
```

Sign in at the CloudFront URL and set a permanent password on first login.
