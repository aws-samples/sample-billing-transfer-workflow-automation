import asyncio
import json as json_mod
import logging
import os
import uuid
from datetime import datetime, timedelta

import uvicorn
from dotenv import load_dotenv
from pydantic import BaseModel

from .init import JsonStreamingResponse, app, tracer

load_dotenv()

logger = logging.getLogger(__name__)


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
    # MCPToolResult has a 'content' list of dicts with 'text' keys
    if hasattr(result, "content"):
        content = result.content
        if isinstance(content, list) and content:
            first = content[0]
            if hasattr(first, "text"):
                return first.text
            if isinstance(first, dict):
                return first.get("text", "{}")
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


def _call_tool(client, name: str, arguments: dict | None = None) -> dict:
    """Call an MCP tool and return parsed JSON."""
    result = client.call_tool_sync(tool_use_id=name, name=name, arguments=arguments or {})
    text = _mcp_text(result)
    return json_mod.loads(text)


def _fetch_dashboard() -> DashboardData:
    client = _build_mcp_client()
    with client:
        billing_groups = _fetch_billing_groups(client)
        account_count = _fetch_account_count(client, len(billing_groups))
        monthly_costs, total_current = _fetch_monthly_costs(client)
        service_costs = _fetch_service_costs(client)

        return DashboardData(
            billing_groups=billing_groups,
            monthly_costs=monthly_costs,
            service_costs=service_costs,
            total_current_month=total_current,
            account_count=account_count,
        )


def _fetch_billing_groups(client) -> list[BillingGroup]:
    try:
        raw = _call_tool(client, "list-billing-groups")
        bg_list = (
            raw.get("data", {}).get("billing_groups")
            or raw.get("BillingGroupList")
            or (raw if isinstance(raw, list) else [])
        )
        return [
            BillingGroup(
                name=bg.get("name", bg.get("Name", "")),
                arn=bg.get("arn", bg.get("Arn", "")),
                status=bg.get("status", bg.get("Status", "")),
                primary_account_id=bg.get("primary_account_id", bg.get("PrimaryAccountId", "")),
                size=bg.get("size", bg.get("Size", 0)),
                computation_preference=str(bg.get("computation_preference", bg.get("ComputationPreference", ""))),
            )
            for bg in bg_list
        ]
    except Exception as e:
        logger.error(f"_fetch_billing_groups error: {e}")
        return []


def _fetch_account_count(client, fallback: int) -> int:
    try:
        raw = _call_tool(client, "list-account-associations")
        items = (
            raw.get("data", {}).get("linked_accounts")
            or raw.get("LinkedAccounts")
            or (raw if isinstance(raw, list) else [])
        )
        return len(items)
    except Exception as e:
        logger.error(f"_fetch_account_count error: {e}")
        return fallback


def _extract_results_by_time(raw: dict) -> list:
    """Extract ResultsByTime from MCP cost-explorer response."""
    data = raw.get("data", raw)
    # Direct format
    if "ResultsByTime" in data:
        return data["ResultsByTime"]
    # Session DB format: data is in preview array as key-value pairs
    for item in data.get("preview", []):
        if item.get("key") == "ResultsByTime":
            val = item.get("value", "[]")
            return json_mod.loads(val) if isinstance(val, str) else val
    return []


def _fetch_monthly_costs(client) -> tuple[list[MonthlyCost], str]:
    try:
        now = datetime.now()
        start = (now.replace(day=1) - timedelta(days=90)).replace(day=1).strftime("%Y-%m-%d")
        end = now.strftime("%Y-%m-%d")
        raw = _call_tool(client, "cost-explorer", {
            "operation": "getCostAndUsage",
            "start_date": start,
            "end_date": end,
            "granularity": "MONTHLY",
            "metrics": '["UnblendedCost"]',
        })
        costs = []
        for period in _extract_results_by_time(raw):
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
    except Exception as e:
        logger.error(f"_fetch_monthly_costs error: {e}")
        return [], "0.00"


def _fetch_service_costs(client) -> list[ServiceCost]:
    try:
        now = datetime.now()
        start = now.replace(day=1).strftime("%Y-%m-%d")
        end = now.strftime("%Y-%m-%d")
        # Fall back to previous month if current month has no data (UTC boundary)
        if start == end:
            prev = now.replace(day=1) - timedelta(days=1)
            start = prev.replace(day=1).strftime("%Y-%m-%d")
            end = (prev.replace(day=1) + timedelta(days=32)).replace(day=1).strftime("%Y-%m-%d")
        raw = _call_tool(client, "cost-explorer", {
            "operation": "getCostAndUsage",
            "start_date": start,
            "end_date": end,
            "granularity": "MONTHLY",
            "metrics": '["UnblendedCost"]',
            "group_by": '[{"Type": "DIMENSION", "Key": "SERVICE"}]',
        })
        services = []
        results = _extract_results_by_time(raw)
        if results:
            for group in results[0].get("Groups", []):
                svc = group.get("Keys", ["Unknown"])[0]
                amt = group.get("Metrics", {}).get("UnblendedCost", {}).get("Amount", "0")
                if float(amt) > 0.001:
                    services.append(ServiceCost(service=svc, amount=f"{float(amt):.2f}"))
        # If empty, retry with previous month
        if not services:
            prev = now.replace(day=1) - timedelta(days=1)
            ps = prev.replace(day=1).strftime("%Y-%m-%d")
            pe = now.replace(day=1).strftime("%Y-%m-%d")
            raw = _call_tool(client, "cost-explorer", {
                "operation": "getCostAndUsage",
                "start_date": ps, "end_date": pe,
                "granularity": "MONTHLY", "metrics": '["UnblendedCost"]',
                "group_by": '[{"Type": "DIMENSION", "Key": "SERVICE"}]',
            })
            results = _extract_results_by_time(raw)
            if results:
                for group in results[0].get("Groups", []):
                    svc = group.get("Keys", ["Unknown"])[0]
                    amt = group.get("Metrics", {}).get("UnblendedCost", {}).get("Amount", "0")
                    if float(amt) > 0.001:
                        services.append(ServiceCost(service=svc, amount=f"{float(amt):.2f}"))
        services.sort(key=lambda s: float(s.amount), reverse=True)
        return services
    except Exception as e:
        logger.error(f"_fetch_service_costs error: {e}")
        return []


class TransferInfo(BaseModel):
    bill_source_account: str
    bill_source_name: str
    status: str
    effective_date: str


class AccountCost(BaseModel):
    account_id: str
    account_name: str
    my_view_cost: str
    showback_cost: str
    margin: str


class TransferDashboardData(BaseModel):
    transfers: list[TransferInfo]
    account_costs: list[AccountCost]
    total_my_view: str
    total_showback: str
    total_margin: str


class PricingPlanInfo(BaseModel):
    arn: str
    name: str
    description: str
    size: int
    rules: list[dict]
    billing_groups: list[str]


class CustomLineItemInfo(BaseModel):
    name: str
    description: str
    account_id: str
    billing_group_name: str
    charge_type: str
    percentage: float | None
    flat_amount: float | None


class BillingConductorData(BaseModel):
    pricing_plans: list[PricingPlanInfo]
    custom_line_items: list[CustomLineItemInfo]


class AccountServiceCost(BaseModel):
    account_id: str
    service: str
    amount: str


class MarginHistoryEntry(BaseModel):
    period: str
    aws_cost: str
    proforma_cost: str
    margin: str


class BudgetInfo(BaseModel):
    name: str
    budget_type: str
    limit_amount: str
    actual_spend: str
    forecasted_spend: str
    pct_used: str


class FinOpsData(BaseModel):
    account_service_costs: list[AccountServiceCost]
    margin_history: list[MarginHistoryEntry]
    budgets: list[BudgetInfo]
    credits_amount: str
    anomaly_count: int


def _fetch_transfer_dashboard() -> TransferDashboardData:
    client = _build_mcp_client()
    with client:
        billing_groups = _fetch_billing_groups(client)
        bg_map = {bg.arn: bg for bg in billing_groups}

        # Get margin data — try current period, fall back to previous month if empty
        cost_reports = _call_tool(client, "list-billing-group-cost-reports")
        reports = cost_reports.get("data", {}).get("billing_group_cost_reports", [])
        all_zero = all(float(r.get("aws_cost", 0)) == 0 for r in reports)
        if all_zero and reports:
            prev = (datetime.now() - timedelta(days=1)).strftime("%Y-%m")
            cost_reports = _call_tool(client, "list-billing-group-cost-reports", {"billing_period": prev})
            reports = cost_reports.get("data", {}).get("billing_group_cost_reports", [])

        transfers = []
        account_costs = []
        total_my = 0.0
        total_show = 0.0

        for r in reports:
            arn = r.get("arn", "")
            bg = bg_map.get(arn)
            name = bg.name if bg else arn
            account_id = bg.primary_account_id if bg else ""
            status = bg.status if bg else "UNKNOWN"

            aws_cost = float(r.get("aws_cost", 0))
            proforma = float(r.get("proforma_cost", 0))
            margin = float(r.get("margin", 0))

            total_my += aws_cost
            total_show += proforma

            transfers.append(TransferInfo(
                bill_source_account=account_id,
                bill_source_name=name,
                status=status,
                effective_date="",
            ))
            account_costs.append(AccountCost(
                account_id=account_id,
                account_name=name,
                my_view_cost=f"{aws_cost:.2f}",
                showback_cost=f"{proforma:.2f}",
                margin=f"{margin:.2f}",
            ))

        return TransferDashboardData(
            transfers=transfers,
            account_costs=account_costs,
            total_my_view=f"{total_my:.2f}",
            total_showback=f"{total_show:.2f}",
            total_margin=f"{total_my - total_show:.2f}",
        )


def _fetch_billing_conductor() -> BillingConductorData:
    client = _build_mcp_client()
    with client:
        bg_map = {bg.arn: bg.name for bg in _fetch_billing_groups(client)}

        # Map pricing plan ARN -> list of billing group names
        bgs = _fetch_billing_groups(client)
        plan_to_bgs: dict[str, list[str]] = {}
        for bg in bgs:
            # computation_preference is a stringified dict like "{'pricing_plan_arn': '...'}"
            cp = bg.computation_preference
            plan_arn = ""
            if "pricing_plan_arn" in cp:
                try:
                    import ast
                    plan_arn = ast.literal_eval(cp).get("pricing_plan_arn", "")
                except Exception:
                    pass
            if plan_arn:
                plan_to_bgs.setdefault(plan_arn, []).append(f"{bg.name} ({bg.primary_account_id})")

        # Get all pricing rules indexed by ARN
        rules_raw = _call_tool(client, "list-pricing-rules")
        all_rules = {
            r.get("arn", ""): r
            for r in rules_raw.get("data", {}).get("pricing_rules", [])
        }

        # Pricing plans + resolve rule ARNs to full rule objects
        plans_raw = _call_tool(client, "list-pricing-plans")
        plans = []
        for p in plans_raw.get("data", {}).get("pricing_plans", []):
            arn = p.get("arn", "")
            rules = []
            try:
                refs = _call_tool(client, "list-pricing-rules-for-plan", {"pricing_plan_arn": arn})
                for rule_arn in refs.get("data", {}).get("pricing_rule_arns", []):
                    r = all_rules.get(rule_arn, {})
                    if r:
                        rules.append({
                            "name": r.get("name", ""),
                            "type": r.get("type", ""),
                            "scope": r.get("scope", ""),
                            "modifier_percentage": r.get("modifier_percentage", 0),
                            "service": r.get("service") or "All",
                        })
            except Exception:
                pass
            plans.append(PricingPlanInfo(
                arn=arn,
                name=p.get("name", ""),
                description=p.get("description") or "",
                size=p.get("size", 0),
                rules=rules,
                billing_groups=plan_to_bgs.get(arn, []),
            ))

        # Custom line items
        bg_name_map = {bg.arn: bg.name for bg in bgs}
        cli_raw = _call_tool(client, "list-custom-line-items")
        items = []
        for c in cli_raw.get("data", {}).get("custom_line_items", []):
            charge = c.get("charge_details", {})
            pct = charge.get("percentage", {}).get("percentage_value") if charge.get("percentage") else None
            flat = charge.get("flat", {}).get("charge_value") if charge.get("flat") else None
            items.append(CustomLineItemInfo(
                name=c.get("name", ""),
                description=c.get("description", ""),
                account_id=c.get("account_id", ""),
                billing_group_name=bg_name_map.get(c.get("billing_group_arn", ""), c.get("billing_group_arn", "")),
                charge_type=charge.get("type", ""),
                percentage=pct,
                flat_amount=flat,
            ))

        return BillingConductorData(pricing_plans=plans, custom_line_items=items)


def _fetch_finops() -> FinOpsData:
    client = _build_mcp_client()
    with client:
        now = datetime.now()
        month_start = now.replace(day=1).strftime("%Y-%m-%d")
        prev_start = (now.replace(day=1) - timedelta(days=1)).replace(day=1).strftime("%Y-%m-%d")

        # 1. Top account+service costs (previous month for complete data)
        account_service_costs = []
        try:
            r = _call_tool(client, "cost-explorer", {
                "operation": "getCostAndUsage",
                "start_date": prev_start,
                "end_date": month_start,
                "granularity": "MONTHLY",
                "metrics": '["UnblendedCost"]',
                "group_by": '[{"Type": "DIMENSION", "Key": "LINKED_ACCOUNT"}, {"Type": "DIMENSION", "Key": "SERVICE"}]',
            })
            results = _extract_results_by_time(r)
            if results:
                for g in results[0].get("Groups", []):
                    amt = float(g.get("Metrics", {}).get("UnblendedCost", {}).get("Amount", "0"))
                    if amt > 0.01:
                        keys = g.get("Keys", ["", ""])
                        account_service_costs.append(AccountServiceCost(
                            account_id=keys[0], service=keys[1], amount=f"{amt:.2f}",
                        ))
                account_service_costs.sort(key=lambda x: float(x.amount), reverse=True)
                account_service_costs = account_service_costs[:20]
        except Exception as e:
            logger.error(f"_fetch_finops account_service error: {e}")

        # 2. Historical margin (last 6 months)
        margin_history = []
        try:
            for i in range(6, 0, -1):
                d = now.replace(day=1) - timedelta(days=30 * i)
                period = d.strftime("%Y-%m")
                r = _call_tool(client, "list-billing-group-cost-reports", {"billing_period": period})
                reports = r.get("data", {}).get("billing_group_cost_reports", [])
                aws = sum(float(x.get("aws_cost", 0)) for x in reports)
                pf = sum(float(x.get("proforma_cost", 0)) for x in reports)
                if aws > 0 or pf > 0:
                    margin_history.append(MarginHistoryEntry(
                        period=period, aws_cost=f"{aws:.2f}",
                        proforma_cost=f"{pf:.2f}", margin=f"{pf - aws:.2f}",
                    ))
        except Exception as e:
            logger.error(f"_fetch_finops margin_history error: {e}")

        # 3. Budgets
        budgets = []
        try:
            r = _call_tool(client, "budgets", {})
            data = r.get("data", r)
            for b in data.get("budgets", []):
                limit = float(b.get("budget_limit", {}).get("amount", "0"))
                actual = float(b.get("calculated_spend", {}).get("actual_spend", {}).get("amount", "0"))
                forecast = float(b.get("calculated_spend", {}).get("forecasted_spend", {}).get("amount", "0"))
                pct = (actual / limit * 100) if limit > 0 else 0
                budgets.append(BudgetInfo(
                    name=b.get("budget_name", ""),
                    budget_type=b.get("budget_type", ""),
                    limit_amount=f"{limit:.2f}",
                    actual_spend=f"{actual:.2f}",
                    forecasted_spend=f"{forecast:.2f}",
                    pct_used=f"{pct:.1f}",
                ))
        except Exception as e:
            logger.error(f"_fetch_finops budgets error: {e}")

        # 4. Credits
        credits_amount = "0.00"
        try:
            r = _call_tool(client, "cost-explorer", {
                "operation": "getCostAndUsage",
                "start_date": prev_start,
                "end_date": month_start,
                "granularity": "MONTHLY",
                "metrics": '["UnblendedCost"]',
                "filter": '{"Dimensions": {"Key": "RECORD_TYPE", "Values": ["Credit", "Refund"]}}',
            })
            results = _extract_results_by_time(r)
            if results:
                amt = results[0].get("Total", {}).get("UnblendedCost", {}).get("Amount", "0")
                credits_amount = f"{abs(float(amt)):.2f}"
        except Exception as e:
            logger.error(f"_fetch_finops credits error: {e}")

        # 5. Anomalies
        anomaly_count = 0
        try:
            r = _call_tool(client, "cost-anomaly", {
                "start_date": (now - timedelta(days=30)).strftime("%Y-%m-%d"),
                "end_date": now.strftime("%Y-%m-%d"),
            })
            data = r.get("data", r)
            anomalies = data.get("anomalies", [])
            anomaly_count = len(anomalies)
        except Exception as e:
            logger.error(f"_fetch_finops anomalies error: {e}")

        return FinOpsData(
            account_service_costs=account_service_costs,
            margin_history=margin_history,
            budgets=budgets,
            credits_amount=credits_amount,
            anomaly_count=anomaly_count,
        )


@app.get("/dashboard")
@tracer.capture_method
async def dashboard() -> DashboardData:
    """Fetch key billing metrics for the home page dashboard."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _fetch_dashboard)


@app.get("/transfer-dashboard")
@tracer.capture_method
async def transfer_dashboard() -> TransferDashboardData:
    """Fetch billing transfer overview with per-account margin analysis."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _fetch_transfer_dashboard)


@app.get("/billing-conductor")
@tracer.capture_method
async def billing_conductor() -> BillingConductorData:
    """Fetch pricing plans, rules, and custom line items from Billing Conductor."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _fetch_billing_conductor)


@app.get("/finops")
@tracer.capture_method
async def finops() -> FinOpsData:
    """Fetch financial operations data: usage breakdown, margin history, budgets, credits, anomalies."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _fetch_finops)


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
