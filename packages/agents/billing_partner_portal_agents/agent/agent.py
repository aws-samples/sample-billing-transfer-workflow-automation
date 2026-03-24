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
Use these tools to:
- Analyze cost and usage data via Cost Explorer
- Check budget status and anomalies
- Provide Savings Plans and Reserved Instance recommendations
- Review Billing Conductor billing groups, proforma costs, and pricing rules
- Identify cost optimization opportunities via Compute Optimizer and Cost Optimization Hub
- Query S3 Storage Lens metrics

Always provide structured, insightful analysis — not just raw data.
Highlight trends, anomalies, and actionable recommendations.
When showing costs, include period comparisons and percentage changes.
"""

TRANSFER_BILLING_PROMPT = """You are a specialist in AWS Transfer Billing (Organizations billing transfer).
Use the AWS documentation tools to search and read documentation specifically about:
- AWS Organizations consolidated billing and transfer billing
- How billing transfers work between management and member accounts
- Partner credits, billing after credits, and credit sharing
- Billing Conductor for proforma billing and custom pricing

Focus searches on: transfer billing, consolidated billing, billing conductor,
partner credits, organizations billing.

Provide clear explanations with references to official AWS documentation.
"""

AWS_KNOWLEDGE_PROMPT = """You are a specialist in general AWS services knowledge.
Use the AWS documentation tools to search and read documentation about any AWS service.
You help with:
- Understanding AWS service features and best practices
- Regional availability of services
- Architecture recommendations
- Service comparisons and migration guidance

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
            reserved instances, cost optimization, billing conductor,
            proforma costs, pricing rules, storage lens, cost forecasts,
            free tier usage, cost comparisons.
            """
            try:
                response = billing_cost_agent(query)
                return response.message
            except Exception as e:
                logger.error(f"billing_cost_agent error: {e}")
                return f"Error from billing cost agent: {e}"

        def ask_transfer_billing_agent(query: str) -> str:
            """Ask the Transfer Billing specialist.
            Use for: transfer billing, consolidated billing, partner credits,
            credit sharing, billing after credits, organizations billing,
            management account billing, member account billing.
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
You help AWS partners and their downstream customers understand their billing,
costs, credits, and optimize their AWS spend.

You have 3 specialist agents available as tools:

1. ask_billing_cost_agent - For ALL cost/billing data queries:
   cost analysis, budgets, anomalies, savings plans, reserved instances,
   billing conductor, proforma costs, cost optimization, forecasts

2. ask_transfer_billing_agent - For transfer billing knowledge:
   how billing transfers work, partner credits, credit sharing,
   consolidated billing, organizations billing

3. ask_aws_knowledge_agent - For general AWS knowledge:
   service features, best practices, architecture, regional availability

ROUTING RULES:
- Analyze the user's question and route to the appropriate specialist(s)
- For questions spanning multiple domains, call multiple specialists
- ALWAYS synthesize specialist responses into a clear, structured answer
- Provide actionable insights, not just raw data
- When showing financial data, include trends and recommendations
- Format output with clear sections, bullet points, and highlights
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
