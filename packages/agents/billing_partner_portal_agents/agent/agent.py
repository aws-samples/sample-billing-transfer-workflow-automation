"""
Billing Transfer Automation Portal - Agent

Uses awslabs.billing-cost-management-mcp-server via stdio for billing tools.
Cross-account credentials are passed as env vars to the MCP subprocess.
"""

import logging
import os
from contextlib import contextmanager

from mcp.client.stdio import StdioServerParameters, stdio_client
from strands import Agent
from strands.tools.mcp.mcp_client import MCPClient

logger = logging.getLogger(__name__)

BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "")
BEDROCK_GUARDRAIL_ID = os.environ.get("BEDROCK_GUARDRAIL_ID", "")
BEDROCK_GUARDRAIL_VERSION = os.environ.get("BEDROCK_GUARDRAIL_VERSION", "DRAFT")


def _get_model():
    from strands.models.bedrock import BedrockModel

    streaming = "nova" not in BEDROCK_MODEL_ID.lower()
    kwargs = {"model_id": BEDROCK_MODEL_ID, "streaming": streaming}
    if BEDROCK_GUARDRAIL_ID:
        kwargs["guardrail_id"] = BEDROCK_GUARDRAIL_ID
        kwargs["guardrail_version"] = BEDROCK_GUARDRAIL_VERSION
    return BedrockModel(**kwargs)


SYSTEM_PROMPT = """You are the AWS Billing Transfer Automation Portal assistant.
You help AWS distributors manage billing transfers, analyze costs, and optimize margins.

RESPONSE FORMAT (always follow this structure):
1. **Summary**: One sentence directly answering the question.
2. **Data**: Markdown table if showing numbers. Use columns: Customer | My View | Showback | Margin | Margin %.
3. **Insight**: One actionable observation (trend, anomaly, or recommendation).

RULES:
- ALWAYS call tools before answering data questions. Never fabricate numbers.
- Use markdown tables for any data with 2+ items. Never show ARNs.
- Keep responses concise — max 3 paragraphs unless user asks for detail.
- Calculate margin % as: (Showback - My View) / My View × 100.
- Label costs clearly: "My View" = what distributor pays AWS, "Showback" = what customer sees.
- All operations are READ-ONLY. You cannot modify billing configuration.
- NEVER include <thinking> tags or internal reasoning. Only output the final answer.
- When comparing periods, show absolute change AND percentage change.
- For service breakdowns, sort by cost descending and show top 5 unless asked for all.

TERMINOLOGY:
- My View = AWSCost (distributor's actual cost)
- Showback = ProformaCost (customer's pro forma view)
- Margin = Showback - My View (distributor's revenue)
- CLI = Custom Line Item (fee or credit applied to billing group)
- Billing Group = one customer's account set in Billing Conductor

For billing transfer knowledge questions, answer from your training data.
"""


def _build_mcp_env(credentials: dict | None = None) -> dict[str, str]:
    """Build env vars for the MCP subprocess, optionally with assumed-role credentials."""
    env = {
        "AWS_REGION": os.environ.get("AWS_REGION", "us-east-1"),
        "FASTMCP_LOG_LEVEL": "ERROR",
    }
    if credentials:
        env["AWS_ACCESS_KEY_ID"] = credentials["AccessKeyId"]
        env["AWS_SECRET_ACCESS_KEY"] = credentials["SecretAccessKey"]
        env["AWS_SESSION_TOKEN"] = credentials["SessionToken"]
    elif os.environ.get("AWS_PROFILE"):
        env["AWS_PROFILE"] = os.environ["AWS_PROFILE"]
    else:
        # On ECS/Fargate, pass through container credential endpoint
        for key in (
            "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            "AWS_CONTAINER_AUTHORIZATION_TOKEN",
            "AWS_DEFAULT_REGION",
        ):
            if os.environ.get(key):
                env[key] = os.environ[key]
    return env


@contextmanager
def get_agent(session_id: str, credentials: dict | None = None):
    """Create an agent backed by the billing-cost-management MCP server.

    Args:
        session_id: Unique session identifier.
        credentials: Optional assumed-role credentials dict with AccessKeyId,
                     SecretAccessKey, SessionToken. If None, uses default creds.
    """
    mcp_client = MCPClient(
        lambda: stdio_client(
            StdioServerParameters(
                command="uvx",
                args=["awslabs.billing-cost-management-mcp-server@latest"],
                env=_build_mcp_env(credentials),
            )
        )
    )
    agent = Agent(
        model=_get_model(),
        system_prompt=SYSTEM_PROMPT,
        tools=[mcp_client],
    )
    try:
        yield agent
    finally:
        mcp_client.__exit__(None, None, None)
