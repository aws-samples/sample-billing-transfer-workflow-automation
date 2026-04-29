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

**Lambda networking:** The Lambda functions are intentionally **not deployed in a VPC**. They communicate exclusively with public AWS service endpoints (Billing Conductor, Cost Explorer, Athena, Bedrock, S3) over HTTPS using IAM authentication. VPC placement would add cold start latency and NAT Gateway costs with no security benefit, since there are no private resources (databases, caches, internal services) to access.

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, Vite 7, Cloudscape Design System, TanStack Router + Query, Tailwind CSS 4 |
| Backend | Python 3.12, FastAPI, Pydantic |
| AI | Strands Agents, Amazon Bedrock (Claude / Nova Pro), MCP protocol |
| Infrastructure | AWS CDK (TypeScript), Nx 22 monorepo, pnpm |
| AWS Services | Billing Conductor, Cost Explorer, BCM Data Exports, Athena, S3, Cognito |

## Technology Stack & Dependencies

This section documents every major tool and framework in the project, why it was chosen, and whether it runs in production or only at build/dev time.

### Production Runtime

| Technology | Purpose | Why This Choice |
|---|---|---|
| **React 19 + Vite 7** | Frontend framework and bundler | Fast HMR, ESM-native builds. Only React and its dependencies ship to CloudFront. |
| **Cloudscape Design System** | UI component library | AWS's own design system — consistent with AWS Console UX, accessible (WCAG 2.1 AA), and purpose-built for data-heavy operational dashboards. |
| **TanStack Router** | Client-side routing | Type-safe file-based routing with built-in search param validation. Replaces React Router with better TypeScript integration and code-splitting. |
| **TanStack Query** | Server state management | Automatic caching, background refetching, and deduplication of API calls. Eliminates manual loading/error state management. |
| **Tailwind CSS 4** | Utility-first CSS | Complements Cloudscape for layout and spacing. Zero runtime CSS — purged at build time. |
| **Python 3.12 + FastAPI** | Backend API framework | Async-native, auto-generated OpenAPI docs, Pydantic validation. Runs on Lambda via Lambda Web Adapter. |
| **Lambda Web Adapter (LWA)** | Lambda runtime adapter | Runs the FastAPI app on Lambda without code changes. Supports response streaming (`AWS_LWA_INVOKE_MODE=response_stream`) for the chat endpoint. Allows local development with `uvicorn` and production deployment on Lambda using the same code. |
| **AppConfig (Runtime Config)** | Dynamic configuration delivery | CDK constructs register their outputs (API URLs, Cognito pool IDs) into AppConfig at deploy time. The backend reads config from AppConfig at startup; the frontend reads a `runtime-config.json` from S3. No hardcoded endpoints. |
| **Strands Agents + Bedrock** | AI-powered billing assistant | Multi-agent orchestration with MCP tool use for natural language queries against live billing data. |
| **AWS CDK (TypeScript)** | Infrastructure as Code | Type-safe infrastructure definitions, L2/L3 constructs for Cognito, API Gateway, Lambda, CloudFront, S3, Athena. |

### Build / Dev Tooling (not shipped to production)

| Technology | Purpose | Why This Choice |
|---|---|---|
| **pnpm** | Package manager | Strict dependency resolution, disk-efficient via content-addressable store, native workspace support for the monorepo. |
| **@aws/nx-plugin** | Project scaffolding and build orchestration | Generates the monorepo structure, provides CDK deploy targets, Python packaging, and React build configurations. Brings in `nx`, `@nx/react`, `@nx/vite`, `@nxlv/python`, and related plugins. **Note:** This plugin's transitive dependencies account for all npm audit findings — see [Security Note](#security-note-transitive-dependencies) below. |
| **Nx 22** | Monorepo task runner | Dependency-aware build graph, caching, and parallel execution across TypeScript and Python packages. Used via `@aws/nx-plugin`. |
| **@nxlv/python** | Python support for Nx | Integrates Python packaging (uv/pip), linting (ruff), and testing (pytest) into the Nx build graph. Transitive dependency of `@aws/nx-plugin`. |
| **Checkov** | IaC security scanner | Scans CDK-generated CloudFormation for security misconfigurations (open S3 buckets, missing encryption, overly permissive IAM). Run as part of security review, not in CI yet. |
| **Vitest + Testing Library** | Frontend testing | Fast Vite-native test runner with React Testing Library for component tests. |
| **pytest + coverage** | Python testing | Standard Python test framework with coverage reporting for billing_api and agents packages. |
| **ESLint + Prettier + Ruff** | Linting and formatting | Consistent code style across TypeScript (ESLint/Prettier) and Python (Ruff). |

### Security Note: Transitive Dependencies

All npm audit vulnerabilities in this project trace to transitive dependencies of `@aws/nx-plugin` and `@swc/cli` — build-time tooling that is **never bundled into production artifacts**. The production frontend ships only React, Cloudscape, and TanStack libraries (built by Vite). The production backend is Python (FastAPI + boto3) running on Lambda.

Where patched versions exist, we force them via `pnpm.overrides` in `package.json`.

---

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

## Project Structure

```
packages/
├── portal-website/     React frontend (Cloudscape, TanStack Router)
├── billing_api/        FastAPI backend (MCP tools, boto3, Athena)
├── agents/             Strands multi-agent orchestrator (Bedrock)
├── infra/              AWS CDK infrastructure
└── common/             Shared CDK constructs
```

## Running Locally

### Prerequisites

- **Node.js 20+** and **pnpm** (`npm install -g pnpm`)
- **Python 3.12+** and **uv** (`pip install uv`)
- **AWS CLI** configured with credentials for a bill-receiver account
- **AWS services access**: Billing Conductor, Cost Explorer, BCM Data Exports, Athena, S3

### IAM Permissions

**Admin access is not required.** The project uses least-privilege IAM policies.

**For deployment (one-time CDK bootstrap + deploy):**

The deploying user/role needs permissions to create CloudFormation stacks and the following resources: Lambda, API Gateway, CloudFront, S3, Cognito, AppConfig, WAF, KMS, SQS, and IAM roles. If your organization uses CDK, run `cdk bootstrap` once in the target account/region. The CDK bootstrap roles handle subsequent deployments.

**For runtime (Lambda execution role):**

The Lambda function's IAM policy is defined in [`packages/infra/billing-portal-policy.json`](packages/infra/billing-portal-policy.json). It grants only the permissions the application needs:

| Service | Access Level | Purpose |
|---|---|---|
| Cost Explorer | Read | Dashboard KPIs, cost trends, anomalies, forecasts |
| Billing Conductor | Read + Write (CLIs only) | Billing groups, pricing plans, create/update custom line items |
| BCM Data Exports | Read + Write | List, create, and manage CUR exports |
| Athena + Glue | Read + Execute | Query CUR Parquet data for per-customer reports |
| S3 | Read + Write (scoped buckets) | CUR delivery and Athena query results |
| Bedrock | Invoke | AI billing assistant (Claude / Nova Pro) |
| Organizations | Read | List accounts, describe organization |
| Budgets | Read | Budget utilization alerts |
| Pricing | Read | Service pricing lookups |
| Compute Optimizer | Read | Rightsizing recommendations |

The policy uses scoped S3 resources (`billing-portal-cur-*`, `billing-portal-athena-results-*`) rather than `*` for write operations.

### 1. Clone and install

```bash
git clone <repository-url>
cd billing-transfer-automation-portal

# Install frontend dependencies
pnpm install

# Install Python dependencies
uv sync
```

### 2. Configure AWS credentials

You need credentials for a **bill-receiver account** — the AWS account that receives transferred billing from customer accounts via [Billing Transfer](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/orgs_transfer_billing.html). This account must have:

- **Billing Conductor** — billing groups, pricing plans, custom line items
- **Cost Explorer** — cost and usage data
- **BCM Data Exports** — CUR export management
- **Athena + S3** — querying CUR Parquet data for per-customer reports
- **Cognito** — user authentication (created by CDK)

```bash
# Configure your AWS CLI profile for the bill-receiver account
aws configure --profile my-billing-profile

export AWS_PROFILE=my-billing-profile
export AWS_REGION=us-east-1
```

Copy and edit the environment file:

```bash
cp .env.example .env
# Fill in:
#   AWS_PROFILE       — your CLI profile name from above
#   AWS_ACCOUNT_ID    — your 12-digit bill-receiver account ID
#   ATHENA_RESULTS_BUCKET — S3 bucket for Athena query results
#   ATHENA_DATABASE / ATHENA_TABLE — update if your CUR Glue table differs
```

### 3. Start the backend

```bash
cd packages/billing_api
uvicorn billing_partner_portal_billing_api.main:app --reload --port 8000
```

The backend launches the MCP server automatically on first request. Verify at http://localhost:8000/echo?message=hello

### 4. Start the frontend

```bash
# In a separate terminal, from the project root
pnpm nx run @billing-partner-portal/portal-website:serve-local --skip-nx-cache
```

Open http://localhost:4200

### 5. (Optional) Run both with one command

```bash
pnpm nx run @billing-partner-portal/portal-website:serve-local --skip-nx-cache
```

This starts both the backend (port 8000) and frontend (port 4200) together.

## Deploying to AWS

### 1. Bootstrap CDK (one-time per account/region)

```bash
pnpm nx run @billing-partner-portal/infra:bootstrap
```

This creates the CDK toolkit stack (S3 bucket, IAM roles) in your account. Required once per account/region combination.

### 2. Synthesize the CloudFormation template

```bash
pnpm nx run @billing-partner-portal/infra:synth --configuration=skip-lint
```

This generates the CloudFormation template in `dist/packages/infra/cdk.out/`. Review the output to verify resources before deploying.

### 3. Deploy

```bash
pnpm nx run @billing-partner-portal/infra:deploy
```

This deploys the full stack: Lambda (FastAPI backend via Lambda Web Adapter), API Gateway, CloudFront, S3, Cognito, AppConfig, WAF, KMS, and Bedrock Guardrail.

After deployment, CDK outputs the CloudFront URL and API endpoint. Update your `.env` with:
- `BEDROCK_GUARDRAIL_ID` — from the CDK output

### 4. Verify

```bash
# Check the CloudFront URL from CDK output
curl https://<cloudfront-domain>/api/echo?message=hello

# Verify the guardrail was created
aws bedrock list-guardrails --region us-east-1
```

## Known Limitations & Roadmap

- **IAM policy not yet in CDK** — The Lambda runtime permissions (`billing-portal-policy.json`) must be attached manually. A future update will wire these into the CDK stack so `cdk deploy` handles IAM end-to-end with no manual steps.
- **Wildcard CORS in agents** — The Bedrock AgentCore FastAPI app uses `allow_origins=["*"]`. Should be scoped to the CloudFront domain before production.
- **Local-only deployment** — Currently runs from a developer laptop. Target state is a full `cdk deploy` that provisions everything (Lambda, API Gateway, CloudFront, Cognito, IAM) in one command.

## Documentation

- [CUR Export Manager Technical Docs](docs/CUR_EXPORT_MANAGER.md)
- [Setup Guide](SETUP.md)
- [AWS Billing Transfer Documentation](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/orgs_transfer_billing.html)
