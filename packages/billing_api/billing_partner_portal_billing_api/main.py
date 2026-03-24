import asyncio
import json as json_mod
import os
import uuid
from datetime import datetime, timedelta

import uvicorn
from dotenv import load_dotenv
from pydantic import BaseModel

from .init import JsonStreamingResponse, app, tracer

load_dotenv()


class EchoOutput(BaseModel):
    message: str


class ChatInput(BaseModel):
    message: str
    session_id: str | None = None


class StreamChunk(BaseModel):
    content: str
    chunk_type: str = "text"


class BillingGroup(BaseModel):
    name: str
    arn: str
    status: str
    primary_account_id: str
    size: int
    computation_preference: str


class MonthlyCost(BaseModel):
    period: str
    amount: str
    currency: str
    unit: str


class ServiceCost(BaseModel):
    service: str
    amount: str


class DashboardData(BaseModel):
    billing_groups: list[BillingGroup]
    monthly_costs: list[MonthlyCost]
    service_costs: list[ServiceCost]
    total_current_month: str
    account_count: int


def _mcp_env():
    return {
        **os.environ,
        "FASTMCP_LOG_LEVEL": "ERROR",
        "AWS_PROFILE": os.environ.get("AWS_PROFILE", "default"),
        "AWS_REGION": os.environ.get("AWS_REGION", "us-east-1"),
    }


def _mcp_text(result) -> str:
    """Extract text from MCP tool result."""
    if isinstance(result, dict):
        content = result.get("content", [{}])
        if isinstance(content, list) and content:
            return content[0].get("text", "{}")
    return str(result)


def _build_mcp_client():
    from mcp.client.stdio import StdioServerParameters, stdio_client
    from strands.tools.mcp.mcp_client import MCPClient

    def transport():
        return stdio_client(
            server=StdioServerParameters(
                command="uvx",
                args=["awslabs.billing-cost-management-mcp-server@latest"],
                env=_mcp_env(),
            )
        )

    return MCPClient(transport)


def _fetch_dashboard() -> DashboardData:
    client = _build_mcp_client()
    with client:
        tools = {t.tool_name: t for t in client.list_tools_sync()}

        billing_groups = _fetch_billing_groups(tools)
        account_count = _fetch_account_count(tools, len(billing_groups))
        monthly_costs, total_current = _fetch_monthly_costs(tools)
        service_costs = _fetch_service_costs(tools)

        return DashboardData(
            billing_groups=billing_groups,
            monthly_costs=monthly_costs,
            service_costs=service_costs,
            total_current_month=total_current,
            account_count=account_count,
        )


def _fetch_billing_groups(tools) -> list[BillingGroup]:
    try:
        raw = json_mod.loads(_mcp_text(tools["list-billing-groups"].invoke_sync({})))
        return [
            BillingGroup(
                name=bg.get("Name", ""),
                arn=bg.get("Arn", ""),
                status=bg.get("Status", ""),
                primary_account_id=bg.get("PrimaryAccountId", ""),
                size=bg.get("Size", 0),
                computation_preference=bg.get("ComputationPreference", ""),
            )
            for bg in raw.get("BillingGroupList", raw if isinstance(raw, list) else [])
        ]
    except Exception:
        return []


def _fetch_account_count(tools, fallback: int) -> int:
    try:
        raw = json_mod.loads(_mcp_text(tools["list-account-associations"].invoke_sync({})))
        items = raw.get("LinkedAccounts", raw if isinstance(raw, list) else [])
        return len(items)
    except Exception:
        return fallback


def _fetch_monthly_costs(tools) -> tuple[list[MonthlyCost], str]:
    try:
        now = datetime.now()
        start = (now.replace(day=1) - timedelta(days=90)).replace(day=1).strftime("%Y-%m-%d")
        end = now.strftime("%Y-%m-%d")
        prompt = f"Get monthly costs from {start} to {end} grouped by MONTHLY granularity using UnblendedCost metric"
        raw = json_mod.loads(_mcp_text(tools["cost-explorer"].invoke_sync({"prompt": prompt})))
        costs = []
        for period in raw.get("ResultsByTime", []):
            uc = period.get("Total", {}).get("UnblendedCost", {})
            amt = uc.get("Amount", "0")
            unit = uc.get("Unit", "USD")
            start_date = period.get("TimePeriod", {}).get("Start", "")
            costs.append(
                MonthlyCost(
                    period=start_date[:7],
                    amount=f"{float(amt):.2f}",
                    currency=unit,
                    unit=unit,
                )
            )
        total = costs[-1].amount if costs else "0.00"
        return costs, total
    except Exception:
        return [], "0.00"


def _fetch_service_costs(tools) -> list[ServiceCost]:
    try:
        now = datetime.now()
        start = now.replace(day=1).strftime("%Y-%m-%d")
        end = now.strftime("%Y-%m-%d")
        prompt = f"Get costs from {start} to {end} grouped by SERVICE using UnblendedCost metric"
        raw = json_mod.loads(_mcp_text(tools["cost-explorer"].invoke_sync({"prompt": prompt})))
        services = []
        for group in raw.get("ResultsByTime", [{}])[0].get("Groups", []):
            svc = group.get("Keys", ["Unknown"])[0]
            amt = group.get("Metrics", {}).get("UnblendedCost", {}).get("Amount", "0")
            if float(amt) > 0.001:
                services.append(ServiceCost(service=svc, amount=f"{float(amt):.2f}"))
        services.sort(key=lambda s: float(s.amount), reverse=True)
        return services
    except Exception:
        return []


@app.get("/dashboard")
@tracer.capture_method
async def dashboard() -> DashboardData:
    """Fetch key billing metrics for the home page dashboard."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _fetch_dashboard)


@app.get("/echo")
@tracer.capture_method
def echo(message: str) -> EchoOutput:
    return EchoOutput(message=f"{message}")


@app.post(
    "/chat",
    response_class=JsonStreamingResponse,
    responses={
        200: JsonStreamingResponse.openapi_response(StreamChunk, "Streaming chat response"),
    },
    openapi_extra={"x-mutation": True},
)
async def chat(input: ChatInput) -> JsonStreamingResponse:
    """Stream orchestrator agent response to the client."""
    session_id = input.session_id or uuid.uuid4().hex

    async def generate():
        from billing_partner_portal_agents.agent.agent import get_agent

        try:
            yield StreamChunk(content="", chunk_type="thinking")

            loop = asyncio.get_event_loop()
            with get_agent(session_id) as orchestrator:
                response = await loop.run_in_executor(None, orchestrator, input.message)
                msg = getattr(response, "message", response)
                if isinstance(msg, dict):
                    content = msg.get("content", msg)
                    if isinstance(content, list):
                        text = "".join(
                            item.get("text", "") if isinstance(item, dict) else str(item) for item in content
                        )
                    else:
                        text = str(content)
                elif isinstance(msg, list):
                    text = "".join(item.get("text", "") if isinstance(item, dict) else str(item) for item in msg)
                else:
                    text = str(msg)
                yield StreamChunk(content=text, chunk_type="text")

            yield StreamChunk(content="", chunk_type="done")
        except Exception as e:
            import traceback

            traceback.print_exc()
            yield StreamChunk(content=str(e), chunk_type="error")

    return JsonStreamingResponse(generate())


if __name__ == "__main__":
    uvicorn.run("billing_partner_portal_billing_api.main:app", port=8000)
