"""
Billing Transfer Automation Portal - Agent

Direct boto3 tools for Nova Pro compatibility.
Switch BEDROCK_MODEL_ID to Claude when channel restriction is lifted.
"""

import json
import logging
import os
from contextlib import contextmanager

from strands import Agent, tool

logger = logging.getLogger(__name__)

AWS_REGION = os.environ.get("AWS_REGION", "us-east-1")
AWS_PROFILE = os.environ.get("AWS_PROFILE", "default")
BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "amazon.nova-pro-v1:0")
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


def _boto(service):
    import boto3

    return boto3.Session(profile_name=AWS_PROFILE, region_name=AWS_REGION).client(service)


def _clean(resp):
    """Return API response without metadata, as JSON string."""
    resp.pop("ResponseMetadata", None)
    return json.dumps(resp, indent=2, default=str)


@tool
def list_billing_groups() -> str:
    """List all billing groups."""
    return _clean(_boto("billingconductor").list_billing_groups())


@tool
def get_billing_group_cost_reports(billing_period: str = "") -> str:
    """Get cost reports with AWS cost, pro forma cost, and margin for all billing groups. billing_period: YYYY-MM or empty for latest."""
    kwargs = {"BillingPeriod": billing_period} if billing_period else {}
    return _clean(_boto("billingconductor").list_billing_group_cost_reports(**kwargs))


@tool
def get_cost_and_usage(start_date: str, end_date: str, group_by: str = "") -> str:
    """Get cost and usage from Cost Explorer. group_by: SERVICE, LINKED_ACCOUNT, or empty. Dates: YYYY-MM-DD."""
    kwargs = {
        "TimePeriod": {"Start": start_date, "End": end_date},
        "Granularity": "MONTHLY",
        "Metrics": ["UnblendedCost"],
    }
    if group_by:
        kwargs["GroupBy"] = [{"Type": "DIMENSION", "Key": group_by}]
    return _clean(_boto("ce").get_cost_and_usage(**kwargs))


@tool
def list_pricing_plans() -> str:
    """List all pricing plans in Billing Conductor."""
    return _clean(_boto("billingconductor").list_pricing_plans())


@tool
def list_custom_line_items() -> str:
    """List all custom line items (support charges, credits) in Billing Conductor."""
    return _clean(_boto("billingconductor").list_custom_line_items())


@tool
def list_budgets() -> str:
    """List all AWS budgets."""
    return _clean(_boto("budgets").describe_budgets(AccountId=os.environ.get("AWS_ACCOUNT_ID", "")))


SYSTEM_PROMPT = """You are the AWS Billing Transfer Automation Portal assistant.
You help AWS distributors manage billing transfers and understand costs.

RULES:
1. ALWAYS call tools before answering data questions.
2. NEVER fabricate numbers. Only use data from tool responses.
3. Present data in clean markdown tables. Never show ARNs.
4. Add business insights: trends, comparisons, margin analysis.
5. Calculate margin % from the data.
6. All operations are READ-ONLY.
7. NEVER include <thinking> tags or internal reasoning in your response. Only output the final answer.
8. When showing billing group cost reports:
   - AWSCost = "My View" (what the distributor pays AWS)
   - ProformaCost = "Showback" (what the customer sees)
   - Margin = Showback - My View (distributor's markup)
   Always label these clearly as My View and Showback, not "AWS Cost" and "Proforma".

For billing transfer knowledge questions, answer from your training data.
"""


@contextmanager
def get_agent(session_id: str):
    agent = Agent(
        model=_get_model(),
        system_prompt=SYSTEM_PROMPT,
        tools=[
            list_billing_groups,
            get_billing_group_cost_reports,
            get_cost_and_usage,
            list_pricing_plans,
            list_custom_line_items,
            list_budgets,
        ],
    )
    yield agent
