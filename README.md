# Billing Transfer Automation Portal

An operational dashboard for AWS Distributors and Partners managing billing transfers across multiple downstream customers. Replaces manual AWS console workflows with automated tooling for margin analysis, credit visibility, CUR management, and pro forma gap remediation.

## The Problem

When an AWS Partner uses [Billing Transfer](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/orgs_transfer_billing.html) to manage a customer's consolidated bill, several operational challenges emerge:

1. **Credit Invisibility** — Bill-source accounts lose access to the Credits page and MAP 2.0 dashboard. Customers can't see how many credits they've used or what their balance is. (AWS Billing User Guide §334)

2. **Pro Forma Gaps** — Billing Conductor excludes support charges, credits, and refunds from the customer's Showback view by design. Partners must manually create Custom Line Items every month for every customer.

3. **CUR Breakage** — After billing transfer activation, existing Cost and Usage Report configurations go `UNHEALTHY`. Partners must manually reconfigure each one — entering a 113-column SQL query, selecting the correct billing view ARN, and disabling Split Cost Allocation.

4. **No Per-Customer Reports** — CUR files are multi-gigabyte Parquet files covering all customers. A distributor with 1000 customers can't download the raw file and filter in Excel.

5. **No Unified View** — Margin analysis requires cross-referencing My View and Showback data across multiple billing groups in separate console pages.

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        React Frontend (Vite)                        │
│  Cloudscape Design System · TanStack Router · TanStack Query        │
│  Tailwind CSS · OIDC Auth (Cognito)                                 │
├─────────────────────────────────────────────────────────────────────┤
│                        FastAPI Backend                               │
│  /dashboard · /transfer-dashboard · /billing-conductor              │
│  /finops · /gap-analysis · /credit-tracker                          │
│  /cur-manager · /customer-reports · /chat                           │
├──────────────────┬──────────────────┬───────────────────────────────┤
│   MCP Server     │  Strands Agents  │  Direct AWS SDK (boto3)       │
│   (stdio)        │  (Bedrock Claude)│                               │
│                  │                  │  · Billing Conductor API       │
│  · cost-explorer │  · Billing Cost  │  · BCM Data Exports API       │
│  · list-billing- │  · Transfer KB   │  · Athena (CUR queries)       │
│    groups        │  · AWS Knowledge │  · S3 (CUR Parquet files)     │
│  · cost-reports  │                  │                               │
│  · custom-line-  │                  │                               │
│    items         │                  │                               │
│  · cost-anomaly  │                  │                               │
│  · budgets       │                  │                               │
└──────────────────┴──────────────────┴───────────────────────────────┘
```

The backend uses the [AWS Billing & Cost Management MCP Server](https://awslabs.github.io/mcp/) for read operations (cost data, billing groups, pricing plans) and direct boto3 calls for write operations (creating CUR exports, Custom Line Items) and services not yet in MCP (Athena, BCM Data Exports).

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, Vite 7, Cloudscape Design System, TanStack Router + Query, Tailwind CSS 4 |
| Backend | Python 3.12, FastAPI, Pydantic |
| AI | Strands Agents, Amazon Bedrock (Claude / Nova Pro), MCP protocol |
| Infrastructure | AWS CDK (TypeScript), Nx 22 monorepo, pnpm |
| AWS Services | Billing Conductor, Cost Explorer, BCM Data Exports, Athena, S3, Glue, Cognito |

## Features

### Dashboard (`/`)

Executive overview with KPIs (current month spend, pro forma revenue, margin, active transfers), billing group cards, monthly cost trend chart, and spend-by-service breakdown.

### Billing Transfer Overview (`/partner-dashboard`)

**Margin Analysis** — Per-account P&L comparing AWS Cost (My View) vs Pro Forma (Showback) with margin percentages. Grouped bar chart visualization.

**Pro Forma Coverage** — Health check per billing group: are support charges modeled? Credits modeled? CUR configured?

**Credit Tracker** — Solves the MAP 2.0 / credit invisibility problem. Shows per-billing-group credit amounts from the bill-transfer account's My View, which credits have been modeled as Billing Conductor CLIs, and which are still invisible to customers. One-click "Model as CLI" to create the Custom Line Item. Includes demo mode for simulated MAP credits.

**Financial Operations** — Credits applied, cost anomalies, active budgets with utilization alerts, 6-month margin trend.

**Pricing Configuration** — Billing Conductor pricing plans with expandable rules showing markup/discount percentages per service.

**Custom Line Items** — All recurring charges and credits applied via Billing Conductor.

### Pro Forma Gap Analysis (`/gap-analysis`)

**Margin Analysis** — Automated detection of support charges and credits in My View that aren't modeled in Showback. Coverage progress bar, per-billing-group gap details, and one-click fix with a review modal where the distributor can adjust names, descriptions, types, and amounts before creating Custom Line Items. Demo mode available.

**Reseller Commission** — Apply a standard percentage-based commission (5–25%) to selected billing groups. Creates a recurring FEE Custom Line Item in Billing Conductor using percentage-based pricing. Select billing groups from the table, pick a rate, and apply in one click.

### CUR Export Manager (`/cur-manager`)

One-click creation of Cost and Usage Report exports with the correct column list, billing view ARN, Split Cost Allocation disabled, and Parquet format. Health monitoring for existing exports. Batch "Create all missing exports" for billing groups without coverage.

### Customer Reports (`/customer-reports`)

Athena-powered per-customer CSV downloads from CUR 2.0 Parquet data. Searchable, paginated table of customer accounts per billing period. The server never loads raw data — Athena does the filtering, scaling to thousands of customers.

### Billing Assistant (`/chat`)

Natural language queries against real billing data. Floating chat widget on every page plus a full-page view. Three specialist Strands agents: Billing Cost (calls MCP tools), Transfer Billing Knowledge (AWS docs), and AWS Knowledge (general).

## Projects

| Project | Path | Description |
|---------|------|-------------|
| `@billing-partner-portal/portal-website` | `packages/portal-website` | React frontend (Cloudscape, TanStack Router, Cognito auth) |
| `billing_partner_portal.billing_api` | `packages/billing_api` | FastAPI backend (MCP tools, boto3, Athena) |
| `billing_partner_portal.agents` | `packages/agents` | Strands multi-agent orchestrator (Bedrock) |
| `@billing-partner-portal/infra` | `packages/infra` | AWS CDK infrastructure |
| `@billing-partner-portal/common-constructs` | `packages/common/constructs` | Shared CDK constructs |

## Getting Started

### Prerequisites

- [Node.js >= 20](https://nodejs.org/en/download) (we recommend [NVM](https://github.com/nvm-sh/nvm))
- [pnpm >= 9](https://pnpm.io/installation#using-npm)
- [Python >= 3.12](https://www.python.org/downloads/) and [UV](https://docs.astral.sh/uv/getting-started/installation/)
- [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) configured with credentials for your **bill-receiver account**
- [Amazon Bedrock model access](https://console.aws.amazon.com/bedrock/home#/modelaccess) — enable Claude Sonnet or Nova Pro in your deployment region

> **Note:** You only need credentials for your bill-receiver (distributor) account. No downstream customer account IDs or permissions are needed — the portal discovers all billing groups and member accounts automatically via the Billing Conductor API.

### Deployment

#### Step 1: Install Dependencies

```bash
git clone <repository-url>
cd billing-transfer-automation-portal
pnpm install
uv sync
```

#### Step 2: Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your bill-receiver account details:

```bash
AWS_REGION=us-east-1
AWS_ACCOUNT_ID=123456789012
AWS_PROFILE=your-billing-profile
BEDROCK_MODEL_ID=us.anthropic.claude-sonnet-4-20250514-v1:0
```

The remaining values (`ATHENA_*`, `BEDROCK_GUARDRAIL_*`) are populated automatically after CDK deploy.

#### Step 3: Bootstrap CDK (First Time Only)

```bash
pnpm nx run @billing-partner-portal/infra:bootstrap
```

#### Step 4: Deploy Infrastructure

```bash
pnpm nx run @billing-partner-portal/infra:deploy
```

This deploys:
- **Cognito** — User Pool for authentication (self-signup disabled)
- **API Gateway + Lambda** — FastAPI backend
- **CloudFront + S3** — React frontend hosting
- **Bedrock Guardrail** — Content filtering for the billing assistant
- **S3 buckets** — Athena query results and CUR data storage
- **Glue database + crawler** — Auto-catalogs CUR Parquet data for Athena queries

The deploy outputs include the CloudFront URL, Cognito User Pool ID, API Gateway endpoint, Athena results bucket name, CUR data bucket name, and Glue crawler name.

#### Step 5: Update `.env` with Deploy Outputs

After deploy, update `.env` with the output values:

```bash
ATHENA_DATABASE=billing_portal_cur
ATHENA_TABLE=cur_data                    # table name created by the Glue crawler
ATHENA_RESULTS_BUCKET=billing-portal-athena-results-123456789012-us-east-1
BEDROCK_GUARDRAIL_ID=abc123def456        # from CDK output
BEDROCK_GUARDRAIL_VERSION=DRAFT
```

#### Step 6: Create Users

Users are managed via Cognito (self-signup is disabled for security):

1. Open the [Cognito console](https://console.aws.amazon.com/cognito/v2/idp/user-pools)
2. Select the `billing-partner-*` User Pool
3. Create users with temporary passwords

#### Step 7: Run the Glue Crawler (After First CUR Export)

Once you've created CUR exports via the portal's CUR Manager page (`/cur-manager`), run the Glue crawler to catalog the data:

1. Open the [Glue console](https://console.aws.amazon.com/glue/home#/v2/data-catalog/crawlers)
2. Select `billing-portal-cur-crawler`
3. Click **Run** — this creates the Athena table from the CUR Parquet schema
4. Note the table name it creates and update `ATHENA_TABLE` in `.env` if different from `cur_data`

### Local Development

Run the application locally against your AWS account. Requires AWS CLI credentials configured for the bill-receiver account.

#### Additional Prerequisites

- [Docker](https://www.docker.com/) — required for bundling Lambda functions during local CDK builds

#### Start the Application

```bash
pnpm nx run @billing-partner-portal/portal-website:serve-local --skip-nx-cache
```

This starts both the backend and frontend together:

| Service | URL |
|---|---|
| Frontend | http://localhost:4200 |
| Backend API | http://localhost:8000 |

Verify the backend is running: http://localhost:8000/echo?message=hello

#### Frontend Only (Against Deployed APIs)

```bash
pnpm nx run @billing-partner-portal/portal-website:serve
```

#### Backend Only

```bash
cd packages/billing_api
uv run fastapi dev billing_partner_portal_billing_api/main.py --port 8000
```

#### Load Runtime Config (After Deployment)

Download Cognito and API config for local auth:

```bash
pnpm nx run @billing-partner-portal/portal-website:load:runtime-config
```

## Build & Test

```bash
# Build everything
pnpm nx run-many --target build --all

# Test everything
pnpm nx run-many --target test --all

# Lint and fix
pnpm nx run-many --target lint --configuration=fix --all
```

## Infrastructure Targets

```bash
# Synthesize CloudFormation
pnpm nx run @billing-partner-portal/infra:synth

# Deploy
pnpm nx run @billing-partner-portal/infra:deploy

# Destroy
pnpm nx run @billing-partner-portal/infra:destroy

# Run Checkov security scan
pnpm nx run @billing-partner-portal/infra:checkov
```

## API Targets

```bash
# Generate OpenAPI spec
pnpm nx run billing_partner_portal.billing_api:openapi

# Run backend tests
pnpm nx run billing_partner_portal.billing_api:test

# Serve backend locally
pnpm nx run billing_partner_portal.billing_api:serve
```

## Documentation

- [Project Status & Backlog](docs/PROJECT_STATUS.md)
- [Demo Script](docs/DEMO_SCRIPT.md)
- [CUR Export Manager Technical Docs](docs/CUR_EXPORT_MANAGER.md)
- [AWS Billing Transfer Documentation](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/orgs_transfer_billing.html)
