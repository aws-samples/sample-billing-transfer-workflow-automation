# Billing Partner Portal — Project Status

## Overview

A web application for AWS Distributors (bill receivers) to manage billing transfers, monitor margins, and provide billing insights to downstream partners and customers. Built with React (Cloudscape), FastAPI, and Strands AI agents backed by the AWS Billing & Cost Management MCP server.

## Architecture

```
React (Cloudscape UI)  →  FastAPI Backend  →  MCP Server (stdio)  →  AWS APIs
                                           →  Strands Agents (Bedrock Claude)
                                               ├── Billing Cost Agent (MCP tools)
                                               ├── Transfer Billing Agent (AWS Knowledge MCP)
                                               └── AWS Knowledge Agent (AWS Knowledge MCP)
```

### Test Accounts (Two-Level Billing Transfer)

| Role | Account ID | Profile | Description |
|------|-----------|---------|-------------|
| Disti Partner (Bill Receiver) | 793332877332 | `tb-dp-cli` | Top-level payer, manages all downstream billing |
| Disti Seller (Bill Transfer) | 784103257330 | `tb-ds-cli` | Mid-tier reseller, transfers bill up to disti |
| Customer (Bill Source) | 979644188317 | `tb-cust1-cli` | End customer, sees only pro forma data |

---

## What Has Been Done

### Dashboard — Home Page (`/`)
- Executive KPIs: Current Month Spend, Pro Forma Revenue, Margin, Active Transfers
- Billing group cards with status badges
- Monthly cost trend (bar chart, 3+ months)
- Spend by service (pie chart)
- UTC month boundary fallback (auto-queries previous month when current is empty)

### Billing Transfer Page (`/partner-dashboard`)

#### Margin Analysis
- Per-account P&L: AWS Cost vs Pro Forma vs Margin with margin % badges
- Grouped bar chart comparing My View and Showback per billing group
- Data sourced from `list-billing-group-cost-reports` (Billing Conductor)

#### Pro Forma Coverage Health Check
- Per billing group validation:
  - Support charges modeled? (checks for support-related custom line items)
  - Credits modeled? (checks for credit-type custom line items)
  - CUR reconfiguration status
- Action items for billing ops when gaps are detected

#### Financial Operations
- Credits applied (previous month)
- Cost anomaly count (last 30 days)
- Active budgets with limit/actual/forecast/% used
- Historical margin trend chart (6 months, AWS Cost vs Pro Forma vs Margin)
- Budget table with color-coded utilization alerts

#### Usage Breakdown
- Top 20 account + service cost combinations (previous month)
- Sortable table with account IDs in monospace

#### Pricing Configuration
- Pricing plans with expandable rules (auto-expand plans with rules)
- Shows which billing groups each plan is applied to
- Rule details: type (MARKUP/DISCOUNT), scope, modifier %, service

#### Custom Line Items
- All custom charges/credits from Billing Conductor
- Shows billing group, account, charge type (FEE/CREDIT), value

#### Billing Groups
- All active billing groups with status, primary account, member count

### Chat Widget
- Floating chat button (bottom-right) available on every page
- Streams responses from Strands multi-agent orchestrator via Bedrock Claude
- Three specialist agents: Billing Cost, Transfer Billing Knowledge, AWS Knowledge
- Resilient streaming: preserves partial content when MCP connection drops
- Also available as full page at `/chat` with suggestion cards

### Backend (FastAPI)
- `/dashboard` — KPIs, monthly costs, service costs, billing groups
- `/transfer-dashboard` — margin analysis from Billing Conductor cost reports
- `/billing-conductor` — pricing plans with resolved rules, custom line items
- `/finops` — account+service costs, margin history, budgets, credits, anomalies
- `/chat` — streaming chat via Strands agents
- Fixed MCP tool invocation (`client.call_tool_sync` API)
- Fixed response parsing for MCP session DB format (`data.preview` key-value pairs)
- UTC month boundary fallback for all date-sensitive queries

### Infrastructure
- IAM policy (`billing-portal-policy.json`) covering all MCP tool permissions + Bedrock
- Role creation script for `BillingPortalRole`
- Policy added to existing `billing_user_*_role` roles in all 3 accounts

### UI/UX
- Enterprise Cloudscape design: striped tables, column widths, badges, expandable sections
- Consistent color scheme: blue (AWS cost), grey (pro forma), green/red (margin)
- Account IDs in monospace, names in bold, counters on all table headers
- Organized sidebar navigation with sections (Overview, Billing Management, Tools)
- Removed breadcrumbs (sidebar-only navigation)

---

## What Needs To Be Done

### High Priority

#### Transfer Invitation Lifecycle
- Show pending/accepted/declined/withdrawn invitations
- Requires Organizations Billing Transfer API (`billing:ListBillingTransfers`) — not in MCP
- Implementation: direct boto3 calls from backend

#### Multi-Level Transfer View
- Hierarchical visualization: Disti → Partner → Customer
- Use all 3 test accounts to show the chain
- Drill-down from disti view to partner view to customer view

#### Per-Customer Drill-Down
- Click a billing group to see individual customer account costs within it
- Group the usage breakdown table by billing group

#### Downloadable Reports
- CUR replacement: CSV/Excel export of pro forma data per billing group
- Monthly chargeback report per downstream account
- Replaces the manual CUR-to-S3 workflow partners use today

### Medium Priority

#### Transfer Validation Pre-Check
- Before sending invitations, check for blockers:
  - `ACTIVE_ADVANCE_PAY_BALANCE`
  - `ACTIVE_PREPAYMENT_CONTRACT`
  - `INVOICES_PAST_DUE`
- Requires TB Validation API — not in MCP

#### Invoice Reconciliation
- Compare AWS invoice (My View) vs pro forma invoice (Showback) line by line
- Flag discrepancies where custom line items or pricing rules didn't apply correctly
- Invoice API not in MCP tools

#### Real-Time CUR Health Check
- Query CUR configuration status per account
- Show Healthy/Unhealthy with reconfiguration guidance
- CUR API not in MCP tools

#### Onboarding Automation
- Auto-create billing group + pricing plan when new downstream account is added
- Requires write access (currently read-only app)

### Low Priority

#### CUDOS Dashboard Integration
- Deploy Cloud Intelligence Dashboards (CUDOS/CID/KPI) on top of the CUR data in Athena
- Provides executive-level QuickSight dashboards for cost optimization, RI/SP tracking
- Architecture already in place: CUR 2.0 → S3 → Glue → Athena — just needs QuickSight layer
- Reference: https://docs.aws.amazon.com/guidance/latest/cloud-intelligence-dashboards/cudos-cid-kpi.html

#### Data Caching
- Cost Explorer API costs $0.01/request — cache responses for 5-10 minutes
- Reduce MCP server spin-up overhead (currently starts new process per request)

#### RI/SP Optimization Dashboard
- Reserved Instance and Savings Plans utilization/coverage
- MCP tools ready (`ri-performance`, `sp-performance`) — no data in test accounts
- Will populate when accounts have active reservations

#### Cost Forecasting
- Projected spend using `getCostForecast`
- Requires 36-60 days of data after transfer for accurate forecasts

#### Notifications
- Email/Slack alerts for: budget threshold breaches, cost anomalies, margin drops
- Would need SNS/EventBridge integration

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
| `packages/billing_api/.../main.py` | FastAPI backend with all endpoints and MCP tool calls |
| `packages/portal-website/src/routes/index.tsx` | Home dashboard |
| `packages/portal-website/src/routes/partner-dashboard.tsx` | Billing Transfer dashboard |
| `packages/portal-website/src/components/ChatWidget/index.tsx` | Floating chat widget |
| `packages/agents/.../agent/agent.py` | Strands multi-agent orchestrator |
| `packages/infra/billing-portal-policy.json` | IAM policy for all MCP tools + Bedrock |
