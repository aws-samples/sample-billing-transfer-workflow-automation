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

from strands import Agent, tool
from strands.tools.mcp.mcp_client import MCPClient

logger = logging.getLogger(__name__)

AWS_REGION = os.environ.get("AWS_REGION", "us-east-1")
AWS_PROFILE = os.environ.get("AWS_PROFILE", "default")
BEDROCK_MODEL_ID = os.environ.get(
    "BEDROCK_MODEL_ID",
    "amazon.nova-pro-v1:0",
)


# ---------------------------------------------------------------------------
# Shared model instance
# ---------------------------------------------------------------------------

def _get_model():
    from strands.models.bedrock import BedrockModel
    return BedrockModel(model_id=BEDROCK_MODEL_ID)


# ---------------------------------------------------------------------------
# MCP Client factories
# ---------------------------------------------------------------------------


def _billing_cost_mcp_transport():
    """Stdio transport for awslabs.billing-cost-management-mcp-server."""
    from mcp.client.stdio import StdioServerParameters, stdio_client

    env = {
        **os.environ,
        "FASTMCP_LOG_LEVEL": "ERROR",
        "AWS_PROFILE": AWS_PROFILE,
        "AWS_REGION": AWS_REGION,
    }
    return stdio_client(
        server=StdioServerParameters(
            command="uvx",
            args=["awslabs.billing-cost-management-mcp-server@latest"],
            env=env,
        )
    )


def _aws_knowledge_mcp_transport():
    """Streamable HTTP transport for AWS Knowledge MCP."""
    from mcp.client.streamable_http import streamablehttp_client

    return streamablehttp_client("https://knowledge-mcp.global.api.aws")


# ---------------------------------------------------------------------------
# Specialist agent builders
# ---------------------------------------------------------------------------

BILLING_COST_PROMPT = """You are a specialist in AWS Billing and Cost Management.
You have access to MCP tools that query real AWS billing data.

SAFETY: READ-ONLY. Never create, modify, or delete any AWS resources.

## ABSOLUTE RULES — VIOLATION IS FAILURE
1. You MUST call your tools BEFORE responding. No exceptions.
2. NEVER fabricate, estimate, or make up any numbers, account IDs, or costs.
3. NEVER give generic advice like "check the console" or "navigate to Cost Explorer".
4. If a tool call fails or returns no data, say so honestly. Do NOT invent data.
5. Every dollar amount, account ID, and metric in your response MUST come from a tool call.
6. ZERO HALLUCINATION POLICY: Read the tool response carefully. If the tool returns a list with items, report those items exactly. Do NOT say "0 found" or "none configured" when the data shows otherwise. Count the actual items in the response.
7. When a tool returns data nested under "data" key, look inside it. For example, billing_groups may be under data.billing_groups, not at the top level.

## TOOL USAGE
- Costs/usage/spend → call cost-explorer tool first
- Billing groups → call list-billing-groups tool first
- Budgets → call budgets tool first
- Anomalies → call cost-anomaly tool first
- Optimization → call cost-optimization tool first
- Billing conductor → call list-billing-groups, list-pricing-plans, etc.

## RESPONSE FORMAT
After getting real data from tools, present it with:
- Actual numbers from the tool response
- Period comparisons and percentage changes (calculated from real data)
- Actionable recommendations based on the real data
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
            model=_get_model(),
            tools=[*billing_tools],
            callback_handler=None,
        )

        # --- Transfer Billing (AWS Knowledge MCP) ---
        knowledge_mcp = MCPClient(_aws_knowledge_mcp_transport)
        stack.enter_context(knowledge_mcp)
        knowledge_tools = knowledge_mcp.list_tools_sync()

        transfer_billing_agent = Agent(
            system_prompt=TRANSFER_BILLING_PROMPT,
            model=_get_model(),
            tools=[*knowledge_tools],
            callback_handler=None,
        )

        # --- AWS Knowledge (shared MCP connection) ---
        aws_knowledge_agent = Agent(
            system_prompt=AWS_KNOWLEDGE_PROMPT,
            model=_get_model(),
            tools=[*knowledge_tools],
            callback_handler=None,
        )

        # --- A2A routing tools (orchestrator calls these) ---
        @tool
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

        @tool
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

        @tool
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
            model=_get_model(),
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
- ANY question about costs, usage, spend, accounts, billing groups, pricing,
  anomalies, budgets, savings, reservations → ALWAYS route to ask_billing_cost_agent
- Route billing transfer/conductor HOW-IT-WORKS questions to transfer_billing_agent
- For questions spanning multiple domains, call multiple specialists
- ALWAYS synthesize specialist responses into a clear, structured answer
- The billing cost agent returns REAL DATA — present it clearly with formatting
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
