# Automate Billing Transfer Operations for AWS Partners Using the AWS Billing & Cost Management MCP Server

*Author Name, Role, AWS Partner Solutions*

---

When an AWS Distributor or Reseller manages hundreds of downstream customer accounts through [AWS Billing Transfer](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/orgs_transfer_billing.html), the operational overhead compounds rapidly. What starts as a manageable process for a handful of accounts becomes a significant engineering burden at scale — particularly for partners managing 500 to 1,000 or more customer billing groups.

This post demonstrates how to build an automated billing operations portal that integrates the [AWS Billing & Cost Management MCP Server](https://awslabs.github.io/mcp/servers/aws-billing-and-cost-management-mcp-server/) with a FastAPI backend and React frontend. The solution replaces manual, repetitive console workflows with programmatic automation — enabling partners to embed billing intelligence directly into their existing customer management platforms.

## The operational challenge at scale

AWS Billing Transfer enables partners to consolidate billing for their downstream customers. However, once billing transfer is activated, several operational gaps emerge that require manual intervention — gaps that multiply with every additional customer:

- **Credit invisibility** — Bill-source accounts lose access to the AWS Credits page and the MAP 2.0 dashboard. Customers cannot see how many credits they have consumed or what their remaining balance is. For a partner managing 800 customers, this generates hundreds of monthly support inquiries.

- **Pro forma gaps** — [AWS Billing Conductor](https://docs.aws.amazon.com/billingconductor/latest/userguide/what-is-billingconductor.html) excludes support charges, credits, and refunds from the customer's Showback view by design. Partners must manually create Custom Line Items (CLIs) every billing period for every affected billing group — a process that does not scale beyond a few dozen customers.

- **CUR export breakage** — After billing transfer activation, existing [Cost and Usage Report](https://docs.aws.amazon.com/cur/latest/userguide/what-is-cur.html) (CUR) configurations transition to an `UNHEALTHY` state. Reconfiguring each export requires entering a 113-column SQL definition, selecting the correct billing view ARN, and disabling Split Cost Allocation — a tedious, error-prone process when repeated across hundreds of billing groups.

- **No per-customer reporting** — CUR 2.0 files are multi-gigabyte Parquet datasets covering all customers. A distributor cannot simply download the raw file and filter in a spreadsheet. Generating individual customer reports requires Athena queries, S3 access, and custom tooling.

- **Fragmented margin visibility** — Comparing the partner's AWS cost (My View) against the customer's pro forma invoice (Showback) requires cross-referencing multiple console pages across separate billing groups. At scale, this makes margin analysis impractical without automation.

These challenges are not theoretical. Partners consistently report that billing transfer operations consume disproportionate engineering time relative to the value they deliver — time that could be spent on customer-facing innovation.

## Solution overview

The Billing Transfer Automation Portal addresses these operational gaps through a unified dashboard that combines the AWS Billing & Cost Management MCP Server for read operations with direct AWS SDK calls for write operations and services not yet available through MCP.

The [Model Context Protocol (MCP)](https://modelcontextprotocol.io/introduction) provides a standardized interface for AI applications to interact with external data sources and tools. The [AWS Billing & Cost Management MCP Server](https://awslabs.github.io/mcp/servers/aws-billing-and-cost-management-mcp-server/) exposes approximately 50 tools across nine AWS service areas — including Cost Explorer, Billing Conductor, Budgets, Cost Optimization Hub, and Compute Optimizer — through a single, consistent protocol.

This architecture is significant for partners because it means a single MCP server connection provides access to billing data that would otherwise require integrating with nine separate AWS service APIs, each with its own authentication patterns, pagination logic, and response formats.

The following diagram illustrates the solution architecture:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Partner's Existing Billing Portal                    │
│              (or the reference React frontend provided)                  │
├─────────────────────────────────────────────────────────────────────────┤
│                          FastAPI Backend                                 │
│                                                                         │
│  ┌─────────────────────┐  ┌──────────────────┐  ┌───────────────────┐  │
│  │   MCP Client         │  │  Strands Agent   │  │  Direct boto3     │  │
│  │   (stdio transport)  │  │  (Bedrock)       │  │                   │  │
│  │                      │  │                  │  │  · Billing        │  │
│  │  READ operations:    │  │  Natural language │  │    Conductor      │  │
│  │  · cost-explorer     │  │  queries against  │  │    (write CLIs)   │  │
│  │  · list-billing-     │  │  billing data     │  │  · BCM Data       │  │
│  │    groups            │  │                  │  │    Exports         │  │
│  │  · cost-reports      │  │  6 billing tools  │  │    (create CUR)   │  │
│  │  · pricing-plans     │  │  via boto3        │  │  · Athena         │  │
│  │  · custom-line-items │  │                  │  │    (CUR queries)   │  │
│  │  · budgets           │  │                  │  │  · S3 (downloads)  │  │
│  │  · cost-anomaly      │  │                  │  │  · Billing Views   │  │
│  │  · account-assoc.    │  │                  │  │                   │  │
│  └─────────┬────────────┘  └────────┬─────────┘  └─────────┬─────────┘  │
│            │                        │                       │            │
└────────────┼────────────────────────┼───────────────────────┼────────────┘
             │ stdio                  │ Bedrock API           │ AWS SDK
             ▼                        ▼                       ▼
┌────────────────────────┐  ┌──────────────────┐  ┌───────────────────────┐
│  AWS Billing & Cost    │  │  Amazon Bedrock   │  │  AWS Billing APIs     │
│  Management MCP Server │  │  (Claude/Nova)    │  │  (Conductor, BCM,     │
│  (~50 tools, 9 areas)  │  │                  │  │   Athena, S3, etc.)   │
└────────────────────────┘  └──────────────────┘  └───────────────────────┘
```

**Why this architecture?** The MCP server handles all read operations through a unified interface — cost queries, billing group enumeration, pricing plan inspection, and custom line item listing all flow through the same protocol. Write operations (creating Custom Line Items, provisioning CUR exports) and services not yet available in MCP (Athena, BCM Data Exports) use direct boto3 calls. This separation keeps the read path simple and standardized while retaining full control over mutating operations.

## What the AWS Billing & Cost Management MCP Server provides

The MCP server is the backbone of the read layer. It exposes tools across nine AWS service areas through a single stdio connection:

| Service Area | Tools | What Partners Can Access |
|-------------|-------|--------------------------|
| **Cost Explorer** | 17 | Cost and usage data, forecasts, dimension values, reservation and Savings Plans utilization, cost anomalies |
| **Billing Conductor** | 11 | Billing groups, cost reports (My View vs Showback), pricing plans and rules, custom line items, account associations |
| **Budgets** | 1 | Budget definitions, actual and forecasted spend |
| **Cost Optimization Hub** | 3 | Cost optimization recommendations and summaries |
| **Compute Optimizer** | 8 | Right-sizing recommendations for EC2, ECS, Lambda, RDS, EBS, Auto Scaling |
| **Pricing** | 4 | Service pricing data, product attributes |
| **Pricing Calculator** | 4 | Workload estimates and preferences |
| **Free Tier** | 1 | Free tier usage tracking |
| **S3 Storage Lens** | 1 | Storage analytics queries |

**Total: ~50 tools across 9 service areas**

The reference implementation uses 10 of these tools. The remaining 40 represent expansion opportunities — partners can add cost forecasting, reservation optimization, right-sizing recommendations, and Savings Plans analysis without integrating additional AWS service clients.

### Key MCP tools used in this solution

The following tools power the core billing operations:

**`cost-explorer`** — The most versatile tool, called with six distinct parameter patterns:

```python
# Monthly cost trend (last 3 months, ungrouped)
result = call_tool(client, "cost-explorer", {
    "operation": "getCostAndUsage",
    "start_date": "2025-01-01",
    "end_date": "2025-04-01",
    "granularity": "MONTHLY",
    "metrics": '["UnblendedCost"]'
})

# Credit detection (filtered by record type)
result = call_tool(client, "cost-explorer", {
    "operation": "getCostAndUsage",
    "start_date": "2025-03-01",
    "end_date": "2025-04-01",
    "granularity": "MONTHLY",
    "metrics": '["UnblendedCost"]',
    "filter": '{"Dimensions": {"Key": "RECORD_TYPE", "Values": ["Credit", "Refund"]}}'
})

# Per-account margin analysis (grouped by linked account)
result = call_tool(client, "cost-explorer", {
    "operation": "getCostAndUsage",
    "start_date": "2025-03-01",
    "end_date": "2025-04-01",
    "granularity": "MONTHLY",
    "metrics": '["UnblendedCost"]',
    "group_by": '[{"Type": "DIMENSION", "Key": "LINKED_ACCOUNT"}]'
})
```

**`list-billing-group-cost-reports`** — Returns per-billing-group cost data with both My View (what the partner pays AWS) and Showback (what the customer sees) amounts, enabling margin calculation:

```python
result = call_tool(client, "list-billing-group-cost-reports", {
    "billing_period": "2025-03"
})
# Returns: aws_cost (My View), proforma_cost (Showback), margin per billing group
```

**`list-custom-line-items`** — Enumerates all Custom Line Items to determine which support charges and credits have already been modeled in Showback:

```python
result = call_tool(client, "list-custom-line-items", {})
# Returns: name, description, billing_group_arn, charge_details (FEE/CREDIT, flat/percentage)
```

## Feature walkthrough

The following sections describe each operational capability and how it addresses the challenges outlined earlier.

### Credit tracker — Solving MAP 2.0 credit invisibility

When billing transfer is active, the bill-receiver account retains visibility into credits through its My View, but individual customers lose access entirely. The credit tracker solves this by:

1. **Querying total credits** from the bill-receiver's My View using the MCP `cost-explorer` tool with a `RECORD_TYPE` filter for Credits and Refunds
2. **Proportionally allocating credits** to each billing group based on their share of total AWS cost (retrieved via `list-billing-group-cost-reports`)
3. **Comparing against existing CLIs** fetched via `list-custom-line-items` to identify which credits have already been modeled as Billing Conductor Custom Line Items
4. **Surfacing unmodeled amounts** so the partner can create CLIs with a single action

For a partner with 500 billing groups, this replaces 500 manual credit calculations per billing period with a single API-driven workflow.

### Pro forma gap analysis — Automated detection and remediation

The gap analysis engine detects two categories of Showback gaps:

- **Support charges** — Identified by querying `cost-explorer` grouped by SERVICE and filtering for service names containing "support." Allocated proportionally to billing groups.
- **Credits and refunds** — Identified by querying `cost-explorer` with a `RECORD_TYPE` filter. Allocated proportionally.

For each detected gap, the system generates a suggested Custom Line Item with pre-populated name, description, charge type, and amount. The partner reviews and applies these in bulk — the backend creates CLIs via direct boto3 calls to `billingconductor.create_custom_line_item()`.

Additionally, partners can apply a standard reseller commission (5–25%) across selected billing groups. This creates percentage-based FEE Custom Line Items in Billing Conductor, automating what would otherwise require manual CLI creation for each billing group every period.

### CUR export manager — One-click CUR provisioning

After billing transfer activation, the CUR export manager:

1. **Inventories existing exports** via `bcm-data-exports.list_exports()` and matches them to billing groups
2. **Identifies billing groups without CUR coverage** by comparing against the full billing group list from MCP
3. **Creates properly configured exports** with the correct 113-column CUR 2.0 schema, the appropriate billing view ARN (Showback or My View), Split Cost Allocation disabled, and Parquet output format
4. **Supports batch provisioning** — a single "Create all missing exports" action provisions both Showback and My View exports for every uncovered billing group

The billing view ARN resolution uses `billing.list_billing_views()` to dynamically discover `BILLING_TRANSFER_SHOWBACK` and `BILLING_TRANSFER_MY_VIEW` ARNs rather than hardcoding them.

### Customer reports — Athena-powered per-customer downloads

Rather than loading multi-gigabyte CUR Parquet files into memory, the customer reports feature delegates all filtering to [Amazon Athena](https://aws.amazon.com/athena/):

```sql
-- Parameterized query (prevents SQL injection)
SELECT * FROM cur_data
WHERE "BILLING_PERIOD" = ?
AND line_item_usage_account_id = ?
```

Athena writes the filtered results to S3 as CSV, which the backend streams directly to the client. This approach scales to thousands of customers without increasing server memory requirements — Athena handles the heavy lifting at the storage layer.

### AI-powered billing assistant

A [Strands Agent](https://strandsagents.com/) backed by Amazon Bedrock provides natural language access to billing data. The agent is equipped with six billing-specific tools that call AWS APIs directly:

| Agent Tool | AWS API | Purpose |
|-----------|---------|---------|
| `list_billing_groups` | Billing Conductor | Enumerate billing groups |
| `get_billing_group_cost_reports` | Billing Conductor | My View vs Showback costs |
| `get_cost_and_usage` | Cost Explorer | Cost queries with filters |
| `list_pricing_plans` | Billing Conductor | Pricing configuration |
| `list_custom_line_items` | Billing Conductor | CLI inventory |
| `list_budgets` | AWS Budgets | Budget utilization |

Partners can ask questions like *"Which billing groups have the highest margin this month?"* or *"Show me all custom line items for the Acme Corp billing group"* and receive structured, data-backed responses.

## Prerequisites

To implement this solution, you need:

- An **AWS account** configured as a bill-receiver with billing transfer active for at least one customer
- **AWS CLI** configured with credentials that have access to Billing Conductor, Cost Explorer, BCM Data Exports, Athena, and S3
- **Python 3.12+** with [uv](https://docs.astral.sh/uv/) for dependency management
- **Node.js 20+** with pnpm for the frontend (optional — partners can integrate the backend with their existing portal)
- **Amazon Bedrock** access with Claude or Nova Pro model enabled (for the AI assistant feature)

### Install the AWS Billing & Cost Management MCP Server

The MCP server runs as a subprocess via stdio transport. No separate installation is required — the backend launches it automatically using `uvx`:

```json
{
  "mcpServers": {
    "awslabs.billing-cost-management-mcp-server": {
      "command": "uvx",
      "args": ["awslabs.billing-cost-management-mcp-server@latest"],
      "env": {
        "FASTMCP_LOG_LEVEL": "ERROR"
      }
    }
  }
}
```

Ensure `uvx` is available in your PATH (`pip install uv`).

## Integrating with your existing billing portal

The reference implementation provides a complete React frontend, but the real value for partners is the **FastAPI backend** — a set of REST endpoints that can be integrated into any existing billing portal or customer management platform.

### API endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/dashboard` | Executive KPIs: total spend, margin, active transfers, billing group summary |
| GET | `/transfer-dashboard` | Per-billing-group margin analysis (My View vs Showback) |
| GET | `/billing-conductor` | Pricing plans, rules, and custom line items |
| GET | `/finops` | Credits, anomalies, budgets, 6-month margin trend |
| GET | `/gap-analysis` | Detected pro forma gaps with suggested CLIs |
| POST | `/gap-analysis/apply` | Create CLIs to close detected gaps |
| POST | `/commission/apply` | Apply percentage-based reseller commission |
| GET | `/credit-tracker` | Per-billing-group credit visibility and modeling status |
| GET | `/cur-manager` | CUR export inventory and coverage gaps |
| POST | `/cur-manager/create` | Provision a new CUR export |
| POST | `/cur-manager/create-all-missing` | Batch provision all missing CUR exports |
| GET | `/customer-reports` | List available billing periods and customer accounts |
| GET | `/customer-reports/download` | Download per-customer CUR data as CSV |
| POST | `/chat` | Natural language billing queries (streaming JSON Lines) |

Partners with existing Node.js, Java, or .NET billing portals can call these endpoints directly or adapt the Python implementation to their preferred language — the MCP server is language-agnostic and communicates over stdio.

### Scaling considerations for 500–1,000 customers

The architecture is designed for partner-scale operations:

- **MCP calls are paginated** — Billing group enumeration and cost report retrieval handle pagination automatically, supporting hundreds of billing groups per query
- **Athena-based reporting** — Customer report generation offloads filtering to Athena rather than loading data into application memory, scaling linearly with customer count
- **Batch operations** — CUR export creation and CLI application support bulk operations, reducing the number of API round-trips from O(n) manual actions to a single batch request
- **Proportional allocation** — Credit and support charge allocation uses cost-share ratios from `list-billing-group-cost-reports`, avoiding per-customer API calls for credit lookups

## Getting started

```bash
# Clone the repository
git clone <repository-url>
cd billing-partner-portal

# Install dependencies
pnpm install  # Frontend
uv sync       # Backend

# Configure AWS credentials (bill-receiver account)
export AWS_PROFILE=your-billing-profile
export AWS_REGION=us-east-1

# Start the backend (launches MCP server automatically)
cd packages/billing_api
uvicorn billing_partner_portal_billing_api.main:app --reload --port 8000

# Start the frontend (optional)
cd packages/portal-website
pnpm dev
```

The backend will establish an MCP connection on the first API request and maintain it for the duration of the request lifecycle.

## Cleaning up

To avoid incurring future charges:

1. Delete any CUR exports created during testing via the `/cur-manager/delete` endpoint or the [AWS Data Exports console](https://console.aws.amazon.com/costmanagement/home#/bcm-data-exports)
2. Remove any Custom Line Items created during testing via the [Billing Conductor console](https://console.aws.amazon.com/billingconductor/home)
3. If you provisioned Athena workgroups or S3 buckets for customer reports, delete those resources
4. Remove the MCP server configuration from your `mcp.json` if no longer needed

## Conclusion

AWS Billing Transfer provides partners with powerful capabilities for managing customer billing at scale. The operational overhead that accompanies these capabilities — credit tracking, pro forma gap remediation, CUR provisioning, and per-customer reporting — can be substantially reduced through automation built on the AWS Billing & Cost Management MCP Server.

The MCP server's unified interface to approximately 50 billing tools across nine service areas means partners can start with the 10 tools demonstrated in this post and progressively add cost forecasting, reservation optimization, right-sizing recommendations, and Savings Plans analysis as their operational needs evolve — all through the same protocol and connection pattern.

We encourage partners to explore the [full MCP server documentation](https://awslabs.github.io/mcp/servers/aws-billing-and-cost-management-mcp-server/), review the [AWS Billing Conductor documentation](https://docs.aws.amazon.com/billingconductor/latest/userguide/what-is-billingconductor.html), and adapt this reference implementation to their existing billing workflows.

---

### About the Author

**[Author Name]** is a [Role] at Amazon Web Services. [Two to three sentences about experience, focus areas, and a personal note.]

**Tags:** AWS Billing, Billing Transfer, MCP, Model Context Protocol, AWS Partners, Billing Conductor, Cost Management, FinOps, Generative AI
