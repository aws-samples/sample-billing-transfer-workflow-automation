# Billing Partner Portal — Project Status

## Overview

A web application for AWS Distributors (bill receivers) to manage billing transfers, monitor margins, and provide billing insights to downstream partners and customers. Built with React (Cloudscape), FastAPI, and Strands AI agents backed by the AWS Billing & Cost Management MCP server.

---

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
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
     Bill Receiver     Bill Transfer     Bill Source
     (Disti Partner)   (Disti Seller)    (Customer)
     793332877332      784103257330      979644188317
```

### Test Accounts (Two-Level Billing Transfer)

| Role | Account ID | Profile | Description |
|------|-----------|---------|-------------|
| Disti Partner (Bill Receiver) | 793332877332 | `tb-dp-cli` | Top-level payer, manages all downstream billing |
| Disti Seller (Bill Transfer) | 784103257330 | `tb-ds-cli` | Mid-tier reseller, transfers bill up to disti |
| Customer (Bill Source) | 979644188317 | `tb-cust1-cli` | End customer, sees only pro forma data |

### Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, Vite 7, Cloudscape Design System, TanStack Router + Query, Tailwind CSS 4 |
| Backend | Python 3.12, FastAPI, Pydantic |
| AI | Strands Agents, Amazon Bedrock (Claude/Nova Pro), MCP protocol |
| Infrastructure | AWS CDK (TypeScript), Nx 22 monorepo |
| AWS Services | Billing Conductor, Cost Explorer, BCM Data Exports, Athena, S3, Cognito |

---

## Features & Partner Problem Mapping

### 1. Dashboard — Home Page (`/`)

**Partner Problem:** Distributors managing 50+ billing transfer relationships have no single view of their financial position. They log into the AWS console and manually check each billing group.

**What It Does:**
- Executive KPIs: Current Month Spend, Pro Forma Revenue, Margin, Active Transfers
- Billing group cards with status badges
- Monthly cost trend (bar chart, 3+ months)
- Spend by service (pie chart)
- UTC month boundary fallback (auto-queries previous month when current is empty)

**How It Works:**
- `GET /dashboard` → MCP `cost-explorer` (getCostAndUsage) + `list-billing-groups`
- Aggregates monthly costs, service breakdown, and billing group metadata in a single API call

---

### 2. Billing Transfer Overview (`/partner-dashboard`)

**Partner Problem:** After billing transfer, the distributor needs to understand their margin per customer — what they pay AWS vs what the customer sees. This requires cross-referencing My View and Showback data across multiple billing groups.

**What It Does:**

#### Margin Analysis
- Per-account P&L: AWS Cost vs Pro Forma vs Margin with margin % badges
- Grouped bar chart comparing My View and Showback per billing group
- Data sourced from `list-billing-group-cost-reports` (Billing Conductor)

#### Pro Forma Coverage Health Check
- Per billing group validation: Support charges modeled? Credits modeled? CUR status?
- Action items when gaps are detected

#### Credit Tracker ← NEW
- See [Credit Tracker](#5-credit-tracker) section below

#### Financial Operations
- Credits applied (previous month), cost anomaly count (30d), active budgets
- Historical margin trend chart (6 months)
- Budget table with color-coded utilization alerts

#### Usage Breakdown
- Top 20 account + service cost combinations (previous month)

#### Pricing Configuration
- Billing Conductor pricing plans with expandable rules
- Shows which billing groups each plan is applied to

#### Custom Line Items
- All custom charges/credits from Billing Conductor

#### Billing Groups
- All active billing groups with status, primary account, member count

**How It Works:**
- `GET /transfer-dashboard` → MCP `list-billing-group-cost-reports` for margin data
- `GET /billing-conductor` → MCP `list-pricing-plans`, `list-pricing-rules`, `list-custom-line-items`
- `GET /finops` → MCP `cost-explorer` (usage breakdown, credits, anomalies) + `list-budgets`

---

### 3. Pro Forma Gap Analysis (`/gap-analysis`)

**Partner Problem:** AWS Billing Conductor excludes support charges, credits, and refunds from the customer's Showback view by design. Distributors must manually create Custom Line Items every month for every customer to close these gaps. For 50 customers, that's 100+ manual console operations.

**What It Does:**
- Detects support charges and credits in My View that aren't modeled in Showback
- KPI cards: Coverage progress bar, groups with gaps, total uncovered amount
- Per-billing-group table with gap details and suggested fixes
- One-click "Fix selected" or "Fix all" to create Custom Line Items
- Review modal with editable fields (name, description, type, amount) before confirming
- **Reseller Commission**: Apply a standard percentage-based commission (5–25%) to selected billing groups. Creates a recurring FEE CLI using Billing Conductor's percentage pricing (`ChargeDetails.Percentage.PercentageValue`). Select groups, pick a rate, apply in one click.
- Demo mode toggle for simulated gaps

**How It Works:**
- `GET /gap-analysis` → MCP `list-billing-group-cost-reports` + `cost-explorer` (support/credit detection) + `list-custom-line-items` (existing CLIs)
- Compares My View amounts vs existing CLI coverage per billing group
- `POST /gap-analysis/apply` → boto3 `billingconductor.create_custom_line_item()` for each suggested fix
- `POST /commission/apply` → boto3 `billingconductor.create_custom_line_item()` with `ChargeDetails.Percentage` for commission fees

---

### 4. CUR Export Manager (`/cur-manager`)

**Partner Problem:** Every billing transfer relationship needs a Cost and Usage Report configured. After transfer activation, existing CUR configs go `UNHEALTHY`. Distributors must manually reconfigure in the AWS console — entering a 113-column SQL query, selecting the right billing view ARN, disabling Split Cost Allocation — one at a time per customer.

**What It Does:**
- KPI cards: Total exports, Healthy, Unhealthy, Missing coverage
- Warns when billing groups have no CUR export
- One-click "Create all missing exports" with correct column list, billing view ARN, Parquet format
- Health status monitoring per export

**How It Works:**
- `GET /cur-manager` → boto3 `bcm-data-exports.list_exports()` + cross-references with billing groups
- `POST /cur-manager/create` → boto3 `bcm-data-exports.create_export()` with pre-configured SQL, billing view ARN, S3 destination
- `POST /cur-manager/create-all-missing` → batch creates exports for all uncovered billing groups

---

### 5. Credit Tracker (section on `/partner-dashboard`)

**Partner Problem:** After billing transfer, the bill-source account (customer) cannot see credit balances on the AWS Credits page or the MAP 2.0 Customer Facing Dashboard. This is a known limitation documented in the AWS Billing User Guide §334: *"The bill source account cannot view contractual credits in the Credits page (for example, MAP)."* The CFD is permanently disabled for any CMA on Billing Transfer. Partners call in asking "where are my MAP credits?"

**AWS Recommended Solution:** The bill-transfer account should model credits in pro forma billing artifacts using AWS Billing Conductor Custom Line Items.

**What It Does:**
- Shows total credits visible to the bill-transfer account (My View)
- Per-billing-group breakdown: credit amount, CLI modeled amount, unmodeled amount
- Status badges: "Visible to customer" (green) or "Not visible — $X unmodeled" (red)
- One-click "Model as CLI" button to create a CREDIT Custom Line Item in Billing Conductor
- Auto-refreshes after fix
- Demo mode toggle simulates 25% MAP 2.0 credits per billing group

**How It Works:**
- `GET /credit-tracker` → MCP `cost-explorer` (RECORD_TYPE=Credit/Refund) + `list-billing-group-cost-reports` + `list-custom-line-items`
- Credits allocated proportionally per billing group by AWS cost share
- Compares allocated credits vs existing credit-type CLIs to determine modeling status
- Fix action reuses `POST /gap-analysis/apply` → boto3 `billingconductor.create_custom_line_item()`

---

### 6. Customer Reports (`/customer-reports`)

**Partner Problem:** CUR files are multi-gigabyte Parquet files covering all customers. A distributor with 1000 customers can't download the raw file and manually filter in Excel. They need per-customer extracts for chargeback.

**What It Does:**
- KPI cards: Billing periods, customer accounts, total line items
- Searchable, paginated table of customer accounts per billing period
- One-click "Download for customer" — runs an Athena query filtered to that customer's line items
- CSV download without loading raw data server-side

**How It Works:**
- `GET /customer-reports` → boto3 Athena query against CUR 2.0 Parquet data in S3
- `GET /customer-reports/download` → Athena query with account filter → S3 result → streamed CSV
- Scales to thousands of customers — Athena does the heavy lifting

---

### 7. Billing Assistant Chat (`/chat` + floating widget)

**Partner Problem:** Distributors need quick answers about billing data without navigating multiple console pages. "What's my margin on account X?" "How does billing transfer work?" "List my billing groups."

**What It Does:**
- Floating chat button (bottom-right) available on every page
- Full-page chat at `/chat` with suggestion cards
- Streams responses from Strands multi-agent orchestrator via Bedrock
- Three specialist agents: Billing Cost (MCP tools), Transfer Billing Knowledge, AWS Knowledge
- Resilient streaming: preserves partial content when MCP connection drops

**How It Works:**
- `POST /chat` → Strands agent orchestrator → routes to specialist agent based on query
- Billing Cost Agent: calls MCP tools (cost-explorer, list-billing-groups, etc.)
- Transfer Billing Agent: retrieves from AWS Knowledge MCP for billing transfer docs
- AWS Knowledge Agent: general AWS documentation queries

---

## What Needs To Be Done

### High Priority

| Feature | Problem | Blocker |
|---------|---------|---------|
| Transfer Invitation Lifecycle | Can't see pending/accepted/declined invitations | Organizations Billing Transfer API not in MCP — needs direct boto3 |
| Multi-Level Transfer View | No hierarchical visualization of Disti → Partner → Customer chain | Needs all 3 test accounts wired up |
| Per-Customer Drill-Down | Can't click a billing group to see individual account costs | Group usage breakdown table by billing group |
| Downloadable Reports | Partners need CSV/Excel chargeback reports per customer | CUR replacement workflow |

### Medium Priority

| Feature | Problem | Blocker |
|---------|---------|---------|
| Transfer Validation Pre-Check | No way to check for blockers before sending invitations | TB Validation API not in MCP |
| Invoice Reconciliation | Can't compare AWS invoice vs pro forma line by line | Invoice API not in MCP |
| Real-Time CUR Health Check | CUR configs go UNHEALTHY after transfer — no monitoring | CUR API not in MCP |
| Onboarding Automation | Manual billing group + pricing plan creation for new customers | Requires write access |

### Low Priority

| Feature | Problem | Blocker |
|---------|---------|---------|
| CUDOS Dashboard Integration | No executive QuickSight dashboards | Needs QuickSight layer on existing CUR → Athena pipeline |
| Data Caching | Cost Explorer API costs $0.01/request | Cache responses 5-10 min |
| RI/SP Optimization | No reservation utilization/coverage view | MCP tools ready, no data in test accounts |
| Cost Forecasting | No projected spend | Requires 36-60 days of data post-transfer |

---

## Running Locally

```bash
# Federate credentials
ada credentials update --profile tb-dp-cli --account 793332877332 --role Admin --provider isengard

# Start both backend + frontend
cd /Users/sriyer/Documents/PSA/wither-bills
pnpm nx run @billing-partner-portal/portal-website:serve-local --skip-nx-cache

# Open http://localhost:4200
```

## Key Files

| File | Purpose |
|------|---------|
| `packages/billing_api/.../main.py` | FastAPI backend — all endpoints and MCP tool calls |
| `packages/portal-website/src/routes/index.tsx` | Home dashboard |
| `packages/portal-website/src/routes/partner-dashboard.tsx` | Billing Transfer dashboard (includes Credit Tracker) |
| `packages/portal-website/src/routes/gap-analysis.tsx` | Pro Forma Gap Analysis |
| `packages/portal-website/src/routes/cur-manager.tsx` | CUR Export Manager |
| `packages/portal-website/src/routes/customer-reports.tsx` | Per-customer report downloads |
| `packages/portal-website/src/routes/chat.tsx` | Full-page chat |
| `packages/portal-website/src/components/ChatWidget/index.tsx` | Floating chat widget |
| `packages/agents/.../agent/agent.py` | Strands multi-agent orchestrator |
| `packages/infra/billing-portal-policy.json` | IAM policy for all MCP tools + Bedrock |
| `docs/DEMO_SCRIPT.md` | Demo walkthrough script |
| `docs/CUR_EXPORT_MANAGER.md` | CUR Export Manager technical docs |
