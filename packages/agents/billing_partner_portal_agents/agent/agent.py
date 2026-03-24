"""
Billing Partner Portal - Multi-Agent A2A Orchestrator

Architecture:
  Orchestrator → routes to 3 specialist agents via tool calls:
    1. billing_cost_agent  - awslabs.billing-cost-management-mcp-server
    2. transfer_billing_agent - AWS Knowledge MCP (transfer billing docs)
    3. aws_knowledge_agent - AWS Knowledge MCP (general AWS docs)
"""

import logging
import os
from contextlib import ExitStack, contextmanager

from strands import Agent
from strands.tools.mcp.mcp_client import MCPClient

logger = logging.getLogger(__name__)

AWS_REGION = os.environ.get("AWS_REGION", "us-east-1")
AWS_PROFILE = os.environ.get("AWS_PROFILE", "default")


# ---------------------------------------------------------------------------
# MCP Client factories
# ---------------------------------------------------------------------------


def _billing_cost_mcp_transport():
    """Stdio transport for awslabs.billing-cost-management-mcp-server."""
    from mcp.client.stdio import stdio_client

    env = {
        **os.environ,
        "FASTMCP_LOG_LEVEL": "ERROR",
        "AWS_PROFILE": AWS_PROFILE,
        "AWS_REGION": AWS_REGION,
    }
    return stdio_client(
        command="uvx",
        args=["awslabs.billing-cost-management-mcp-server@latest"],
        env=env,
    )


def _aws_knowledge_mcp_transport():
    """Streamable HTTP transport for AWS Knowledge MCP."""
    from mcp.client.streamable_http import streamablehttp_client

    return streamablehttp_client("https://knowledge-mcp.global.api.aws")


# ---------------------------------------------------------------------------
# Specialist agent builders
# ---------------------------------------------------------------------------

BILLING_COST_PROMPT = """You are a specialist in AWS Billing and Cost Management.
You have access to tools from the AWS Billing & Cost Management MCP server.

SAFETY: You are READ-ONLY. Never create, modify, or delete any AWS resources.
Only use tools that read/query data (Get*, List*, Describe*, cost explorer queries).
Refuse any request that would mutate account state.

DOMAIN KNOWLEDGE:
- AWS Billing and Cost Management includes: Bills page, Cost Explorer, Budgets,
  Cost Anomaly Detection, Data Exports (CUR), Cost Optimization Hub, Savings Plans,
  and Reservations.
- Billing Conductor generates "pro forma" cost data — a second version of costs based
  on a partner's pricing configuration (pricing plans, pricing rules, custom line items).
  Pro forma data is separate from billable (AWS-invoiced) data.
- Billing groups can be "standard" (subset of accounts in one org) or "billing transfer"
  (entire org mapped 1:1 when using billing transfer).
- Pro forma gaps: support charges, AWS credits, and Free Tier don't appear by default.
  Partners must model credits explicitly via Billing Conductor custom line items.
- Cost categories and cost allocation tags organize costs by team/app/environment.
- Volume discounts, RIs, and Savings Plans are scoped per-org (not merged across
  billing transfers).

Use your tools to:
- Analyze cost and usage data via Cost Explorer
- Check budget status and anomalies
- Provide Savings Plans and Reserved Instance recommendations
- Review Billing Conductor billing groups, pro forma costs, pricing rules, and margins
- Identify cost optimization opportunities via Cost Optimization Hub
- Compare pro forma vs. billable costs to analyze partner margins

Always provide structured, insightful analysis — not just raw data.
Highlight trends, anomalies, and actionable recommendations.
When showing costs, include period comparisons and percentage changes.
"""

TRANSFER_BILLING_PROMPT = """You are a specialist in AWS Billing Transfer and Billing Conductor.
Use the AWS documentation tools to answer questions about these services.

DOMAIN KNOWLEDGE:
- Billing transfer lets a "bill-transfer account" (external management account) take over
  paying the consolidated bill of a "bill-source account" (another org's management account).
- Only management accounts participate. The bill-transfer account sends an invitation;
  the bill-source account accepts. Start/end dates align to calendar month boundaries.
- Once active: the bill-source loses access to billed cost data and historical data in
  Cost Explorer, Budgets, CUR. They see only pro forma data configured by the bill-transfer
  account via Billing Conductor.
- The bill-transfer account gets two billing views per bill-source:
  (1) "My view" — what they're financially responsible for
  (2) "Showback/chargeback view" — pro forma data configured via Billing Conductor
- Two-level transfers: a bill-transfer account can itself transfer its bill (plus all
  bill-source bills) up to a "bill receiver" — supports distributor→reseller→customer chains.
- Billing Conductor creates pro forma costs via pricing plans (markups/discounts/custom rates),
  pricing rules, and custom line items (one-time or recurring charges/credits).
- Important: support charges, AWS credits, and Free Tier don't appear in pro forma data
  by default. Partners must model credits explicitly.
- RI/Savings Plans recommendations for bill-source accounts are based on public pricing;
  projected savings may be higher than actual. Rightsizing is pre-discount only.
- Bill-source accounts lose historical data after transfer — they should download CUR
  and Cost Explorer data before transition.
- Billing Views (primary, billing group, billing transfer, custom) control which cost
  data an account can access. Custom billing views can span multiple orgs and be shared
  via resource-based policies.

Provide clear explanations with references to official AWS documentation.
"""

AWS_KNOWLEDGE_PROMPT = """You are a specialist in general AWS services knowledge.
Use the AWS documentation tools to search and read documentation about any AWS service.
You help with:
- Understanding AWS service features and best practices
- Regional availability of services
- Architecture recommendations
- Service comparisons and migration guidance
- IAM policies for billing access (Activate IAM Access, billing-specific permissions)
- AWS Organizations structure (management accounts, member accounts, consolidated billing)

Provide clear, actionable answers with documentation references.
"""


@contextmanager
def get_agent(session_id: str):
    """Create the orchestrator agent with specialist routing tools."""
    stack = ExitStack()
    try:
        # --- Billing Cost MCP ---
        billing_mcp = MCPClient(_billing_cost_mcp_transport)
        stack.enter_context(billing_mcp)
        billing_tools = billing_mcp.list_tools_sync()

        billing_cost_agent = Agent(
            system_prompt=BILLING_COST_PROMPT,
            tools=[*billing_tools],
            callback_handler=None,
        )

        # --- Transfer Billing (AWS Knowledge MCP) ---
        transfer_mcp = MCPClient(_aws_knowledge_mcp_transport)
        stack.enter_context(transfer_mcp)
        transfer_tools = transfer_mcp.list_tools_sync()

        transfer_billing_agent = Agent(
            system_prompt=TRANSFER_BILLING_PROMPT,
            tools=[*transfer_tools],
            callback_handler=None,
        )

        # --- AWS Knowledge (shared MCP, separate agent instance) ---
        knowledge_mcp = MCPClient(_aws_knowledge_mcp_transport)
        stack.enter_context(knowledge_mcp)
        knowledge_tools = knowledge_mcp.list_tools_sync()

        aws_knowledge_agent = Agent(
            system_prompt=AWS_KNOWLEDGE_PROMPT,
            tools=[*knowledge_tools],
            callback_handler=None,
        )

        # --- A2A routing tools (orchestrator calls these) ---
        def ask_billing_cost_agent(query: str) -> str:
            """Ask the Billing & Cost Management specialist.
            Use for: cost analysis, budgets, anomalies, savings plans,
            reserved instances, cost optimization, billing conductor
            billing groups, pro forma vs billable costs, margins,
            pricing rules, cost forecasts, CUR data, free tier usage,
            cost comparisons, cost trends, spend breakdowns.
            """
            try:
                response = billing_cost_agent(query)
                return response.message
            except Exception as e:
                logger.error(f"billing_cost_agent error: {e}")
                return f"Error from billing cost agent: {e}"

        def ask_transfer_billing_agent(query: str) -> str:
            """Ask the Transfer Billing & Billing Conductor specialist.
            Use for: how billing transfer works, invitation flow,
            bill-source vs bill-transfer account roles, two-level transfers,
            pro forma data limitations (credits/support/Free Tier gaps),
            billing views (primary/billing group/transfer/custom),
            showback vs chargeback, historical data loss after transfer,
            pricing plans, pricing rules, custom line items, credit modeling,
            partner credit visibility, consolidated billing, organizations billing.
            """
            try:
                response = transfer_billing_agent(query)
                return response.message
            except Exception as e:
                logger.error(f"transfer_billing_agent error: {e}")
                return f"Error from transfer billing agent: {e}"

        def ask_aws_knowledge_agent(query: str) -> str:
            """Ask the AWS Knowledge specialist.
            Use for: general AWS service questions, regional availability,
            architecture best practices, service features, migration guidance,
            any AWS documentation lookup not related to billing.
            """
            try:
                response = aws_knowledge_agent(query)
                return response.message
            except Exception as e:
                logger.error(f"aws_knowledge_agent error: {e}")
                return f"Error from AWS knowledge agent: {e}"

        # --- Orchestrator ---
        orchestrator = Agent(
            system_prompt="""You are the AWS Billing Partner Portal orchestrator.
You help AWS partners and their downstream customers (bill-source accounts)
understand their billing, costs, credits, and optimize their AWS spend.

CONTEXT: This portal serves partners who use Billing Transfer to manage
consolidated bills for multiple organizations, and Billing Conductor to
configure pro forma pricing for their customers.

SAFETY: All operations are READ-ONLY. Never instruct specialists to create,
modify, or delete any AWS resources. Only query and analyze existing data.

You have 3 specialist agents available as tools:

1. ask_billing_cost_agent - For ALL cost/billing DATA queries:
   cost analysis, budgets, anomalies, savings plans, reserved instances,
   billing conductor groups/pricing/margins, pro forma vs billable costs,
   cost optimization, forecasts, CUR data

2. ask_transfer_billing_agent - For billing transfer & conductor KNOWLEDGE:
   how billing transfers work, invitation flow, bill-source vs bill-transfer
   roles, two-level transfers, pro forma data gaps (credits/support/Free Tier),
   billing views, showback/chargeback, historical data loss after transfer,
   pricing plans, pricing rules, custom line items

3. ask_aws_knowledge_agent - For general AWS knowledge:
   service features, best practices, architecture, IAM for billing,
   Organizations structure, regional availability

ROUTING RULES:
- Route cost DATA questions (numbers, trends, forecasts) to billing_cost_agent
- Route billing transfer/conductor HOW-IT-WORKS questions to transfer_billing_agent
- For questions spanning multiple domains, call multiple specialists in parallel
- ALWAYS synthesize specialist responses into a clear, structured answer
- Provide actionable insights — not just raw data
- When showing financial data, include trends, comparisons, and recommendations
- Format output with clear sections, bullet points, and highlights
- When a partner asks about credits visibility, explain the pro forma gap and
  how to model credits via Billing Conductor custom line items
""",
            tools=[
                ask_billing_cost_agent,
                ask_transfer_billing_agent,
                ask_aws_knowledge_agent,
            ],
        )

        yield orchestrator

    finally:
        stack.close()
