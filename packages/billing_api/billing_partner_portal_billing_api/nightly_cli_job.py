"""Nightly job: reads pass-through config from DynamoDB, queries Cost Explorer
for latest amounts, deletes previous CLIs, and creates new flat CLIs."""

import json
import logging
import os
import time
from datetime import datetime, timedelta

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

REGION = os.environ.get("DEPLOY_REGION", os.environ.get("AWS_REGION", "us-east-1"))
TABLE_NAME = os.environ.get("PASSTHROUGH_CONFIG_TABLE_NAME", "billing-portal-passthrough-config")
CROSS_ACCOUNT_ROLE = "BillingPortalCrossAccountRole"
EXTERNAL_ID = "billing-portal-cross-account"


def get_session_for_account(account_id: str):
    """Assume cross-account role if account differs from Lambda's account."""
    sts = boto3.client("sts", region_name=REGION)
    local_account = sts.get_caller_identity()["Account"]
    if account_id == local_account:
        return boto3.Session(region_name=REGION)
    role_arn = f"arn:aws:iam::{account_id}:role/{CROSS_ACCOUNT_ROLE}"
    creds = sts.assume_role(
        RoleArn=role_arn,
        RoleSessionName="nightly-cli-job",
        ExternalId=EXTERNAL_ID,
    )["Credentials"]
    return boto3.Session(
        aws_access_key_id=creds["AccessKeyId"],
        aws_secret_access_key=creds["SecretAccessKey"],
        aws_session_token=creds["SessionToken"],
        region_name=REGION,
    )


def get_configs():
    """Scan DynamoDB for all pass-through configurations."""
    table = boto3.resource("dynamodb", region_name=REGION).Table(TABLE_NAME)
    return table.scan().get("Items", [])


def get_transfer_view_arn(session, source_account_id: str) -> str | None:
    """Find the BILLING_TRANSFER view ARN for a given source account."""
    billing = session.client("billing", region_name="us-east-1")
    resp = billing.list_billing_views(billingViewTypes=["BILLING_TRANSFER"])
    for v in resp.get("billingViews", []):
        if v.get("sourceAccountId") == source_account_id:
            return v["arn"]
    return None


def get_costs_by_record_type_service(session, view_arn: str, period_start: str, period_end: str):
    """Query Cost Explorer for RECORD_TYPE + SERVICE breakdown."""
    ce = session.client("ce", region_name="us-east-1")
    result = {}
    try:
        resp = ce.get_cost_and_usage(
            BillingViewArn=view_arn,
            TimePeriod={"Start": period_start, "End": period_end},
            Granularity="MONTHLY",
            Metrics=["UnblendedCost"],
            GroupBy=[
                {"Type": "DIMENSION", "Key": "RECORD_TYPE"},
                {"Type": "DIMENSION", "Key": "SERVICE"},
            ],
        )
        for period in resp.get("ResultsByTime", []):
            for g in period.get("Groups", []):
                rt = g["Keys"][0]
                svc = g["Keys"][1]
                amt = float(g["Metrics"]["UnblendedCost"]["Amount"])
                if abs(amt) > 0.001:
                    result.setdefault(rt, {})[svc] = amt
    except Exception as e:
        logger.error(f"Cost Explorer query failed: {e}")
    return result


def delete_old_clis(session, billing_group_arn: str, name_prefix: str):
    """Delete CLIs created by this job (identified by name prefix)."""
    bc = session.client("billingconductor", region_name=REGION)
    deleted = 0
    try:
        paginator = bc.get_paginator("list_custom_line_items")
        for page in paginator.paginate():
            for cli in page.get("CustomLineItems", []):
                if cli.get("BillingGroupArn") == billing_group_arn and cli.get("Name", "").startswith(name_prefix):
                    try:
                        bc.delete_custom_line_item(Arn=cli["Arn"])
                        deleted += 1
                        time.sleep(0.5)
                    except Exception as e:
                        logger.warning(f"Failed to delete CLI {cli['Arn']}: {e}")
    except Exception as e:
        logger.error(f"List CLIs failed: {e}")
    return deleted


def create_cli(session, billing_group_arn: str, name: str, description: str, amount: float):
    """Create a flat CLI for the current billing period."""
    bc = session.client("billingconductor", region_name=REGION)
    now = datetime.now()
    billing_period = now.strftime("%Y-%m")
    charge_type = "CREDIT" if amount < 0 else "FEE"
    try:
        bc.create_custom_line_item(
            Name=name,
            Description=description,
            BillingGroupArn=billing_group_arn,
            BillingPeriodRange={
                "InclusiveStartBillingPeriod": billing_period,
                "ExclusiveEndBillingPeriod": (
                    f"{now.year + 1}-01" if now.month == 12 else f"{now.year}-{now.month + 1:02d}"
                ),
            },
            ChargeDetails={"Type": charge_type, "Flat": {"ChargeValue": abs(amount)}},
        )
        return True
    except Exception as e:
        logger.error(f"Create CLI failed ({name}): {e}")
        return False


def handler(event, context):
    """Lambda handler — runs nightly via EventBridge."""
    logger.info("Nightly CLI job starting")

    configs = get_configs()
    if not configs:
        logger.info("No pass-through configurations found. Exiting.")
        return {"status": "no_configs"}

    now = datetime.now()
    period_start = now.replace(day=1).strftime("%Y-%m-%d")
    period_end = (now + timedelta(days=1)).strftime("%Y-%m-%d")

    results = []
    for cfg in configs:
        bg_arn = cfg["billing_group_arn"]
        bg_name = cfg.get("billing_group_name", "unknown")
        account_id = cfg.get("primary_account_id", "")
        pass_through_rules = cfg.get("pass_through", [])

        if not pass_through_rules:
            continue

        logger.info(f"Processing {bg_name} ({account_id})")

        # Get session (cross-account if needed)
        session = get_session_for_account(account_id) if account_id else boto3.Session(region_name=REGION)

        # Find the billing transfer view for this customer
        view_arn = get_transfer_view_arn(session, account_id)
        if not view_arn:
            logger.warning(f"No BILLING_TRANSFER view found for {account_id}")
            results.append({"bg": bg_name, "status": "no_view"})
            continue

        # Get latest costs
        costs = get_costs_by_record_type_service(session, view_arn, period_start, period_end)

        # Delete old CLIs from previous run
        prefix = "NightlyCLI-"
        deleted = delete_old_clis(session, bg_arn, prefix)
        logger.info(f"  Deleted {deleted} old CLIs")

        # Create new CLIs based on config
        created = 0
        for rule in pass_through_rules:
            rt = rule["record_type"]
            rt_pct = int(rule.get("pass_through_pct", 0))
            services = rule.get("services", [])
            rt_costs = costs.get(rt, {})

            if rt_pct == 0 and not services:
                continue

            for svc_rule in services:
                svc_name = svc_rule["service"]
                svc_pct = int(svc_rule.get("pass_through_pct", rt_pct))
                if svc_pct == 0:
                    continue
                svc_cost = rt_costs.get(svc_name, 0.0)
                if abs(svc_cost) < 0.01:
                    continue
                cli_amount = svc_cost * svc_pct / 100
                name = f"{prefix}{rt}-{svc_name[:40]}-{bg_name[:20]}".replace(" ", "")[:128]
                desc = f"Nightly {rt} pass-through ({svc_pct}%) for {svc_name}"
                if create_cli(session, bg_arn, name, desc, cli_amount):
                    created += 1
                time.sleep(0.5)

            # If no per-service rules, apply at record type level
            if not services and rt_pct > 0:
                for svc_name, svc_cost in rt_costs.items():
                    if abs(svc_cost) < 0.01:
                        continue
                    cli_amount = svc_cost * rt_pct / 100
                    name = f"{prefix}{rt}-{svc_name[:40]}-{bg_name[:20]}".replace(" ", "")[:128]
                    desc = f"Nightly {rt} pass-through ({rt_pct}%) for {svc_name}"
                    if create_cli(session, bg_arn, name, desc, cli_amount):
                        created += 1
                    time.sleep(0.5)

        results.append({"bg": bg_name, "deleted": deleted, "created": created})
        logger.info(f"  Created {created} CLIs")

    logger.info(f"Nightly job complete: {json.dumps(results)}")
    return {"status": "complete", "results": results}
