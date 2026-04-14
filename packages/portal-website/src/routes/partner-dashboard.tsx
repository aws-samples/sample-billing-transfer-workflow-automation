import { useEffect, useState } from 'react';
import {
  ContentLayout,
  Header,
  SpaceBetween,
  Container,
  Box,
  ColumnLayout,
  Spinner,
  StatusIndicator,
  Table,
  BarChart,
  PieChart,
  Tabs,
  Badge,
  ExpandableSection,
  Button,
  Alert,
  Flashbar,
} from '@cloudscape-design/components';
import { createFileRoute } from '@tanstack/react-router';
import { useBillingApiClient } from '../hooks/useBillingApiClient';
import type { DashboardData } from '../generated/billing-api/types.gen';

interface TransferInfo {
  billSourceAccount: string;
  billSourceName: string;
  status: string;
  effectiveDate: string;
}

interface AccountCost {
  accountId: string;
  accountName: string;
  myViewCost: string;
  showbackCost: string;
  margin: string;
}

interface TransferDashboardData {
  transfers: TransferInfo[];
  accountCosts: AccountCost[];
  totalMyView: string;
  totalShowback: string;
  totalMargin: string;
}

interface PricingPlanInfo {
  arn: string;
  name: string;
  description: string;
  size: number;
  billingGroups: string[];
  rules: {
    name: string;
    type: string;
    scope: string;
    modifier_percentage: number;
    service: string;
  }[];
}

interface CustomLineItemInfo {
  name: string;
  description: string;
  accountId: string;
  billingGroupName: string;
  chargeType: string;
  percentage: number | null;
  flatAmount: number | null;
}

interface BillingConductorData {
  pricingPlans: PricingPlanInfo[];
  customLineItems: CustomLineItemInfo[];
}

interface AccountServiceCost {
  accountId: string;
  service: string;
  amount: string;
}

interface MarginHistoryEntry {
  period: string;
  awsCost: string;
  proformaCost: string;
  margin: string;
}

interface BudgetInfo {
  name: string;
  budgetType: string;
  limitAmount: string;
  actualSpend: string;
  forecastedSpend: string;
  pctUsed: string;
}

interface FinOpsData {
  accountServiceCosts: AccountServiceCost[];
  marginHistory: MarginHistoryEntry[];
  budgets: BudgetInfo[];
  creditsAmount: string;
  anomalyCount: number;
}

interface CreditBillingGroup {
  billingGroupName: string;
  billingGroupArn: string;
  primaryAccountId: string;
  creditAmount: string;
  cliModeledAmount: string;
  unmodeledAmount: string;
  isModeled: boolean;
}

interface CreditTrackerData {
  billingGroups: CreditBillingGroup[];
  totalCredits: string;
  totalModeled: string;
  totalUnmodeled: string;
  billingPeriod: string;
}

export const Route = createFileRoute('/partner-dashboard')({
  component: PartnerDashboard,
});

const fmt = (v: string) =>
  `$${parseFloat(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function KPI({
  title,
  value,
  subtitle,
  loading,
  valueColor,
}: {
  title: string;
  value: string;
  subtitle?: string;
  loading: boolean;
  valueColor?:
    | 'text-status-success'
    | 'text-status-error'
    | 'text-body-secondary';
}) {
  return (
    <Container>
      <SpaceBetween size="xxs">
        <Box variant="small" color="text-body-secondary">
          {title}
        </Box>
        <Box
          variant="h1"
          fontSize="display-l"
          fontWeight="bold"
          color={valueColor}
        >
          {loading ? <Spinner size="normal" /> : value}
        </Box>
        {subtitle && (
          <Box variant="small" color="text-body-secondary">
            {subtitle}
          </Box>
        )}
      </SpaceBetween>
    </Container>
  );
}

function PartnerDashboard() {
  const client = useBillingApiClient();
  const [data, setData] = useState<DashboardData | null>(null);
  const [transferData, setTransferData] =
    useState<TransferDashboardData | null>(null);
  const [conductorData, setConductorData] =
    useState<BillingConductorData | null>(null);
  const [finOps, setFinOps] = useState<FinOpsData | null>(null);
  const [creditTracker, setCreditTracker] = useState<CreditTrackerData | null>(null);
  const [creditFixing, setCreditFixing] = useState(false);
  const [creditFlash, setCreditFlash] = useState<any[]>([]);
  const [creditDemo, setCreditDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [transferLoading, setTransferLoading] = useState(true);
  const [, setConductorLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const apiBase =
    import.meta.env.MODE === 'serve-local' ? 'http://localhost:8000' : '';

  useEffect(() => {
    let cancelled = false;

    client
      .dashboard()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message ?? 'Failed to load dashboard');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    fetch(`${apiBase}/transfer-dashboard`)
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled) {
          setTransferData({
            transfers: (json.transfers ?? []).map((t: any) => ({
              billSourceAccount: t.bill_source_account,
              billSourceName: t.bill_source_name,
              status: t.status,
              effectiveDate: t.effective_date,
            })),
            accountCosts: (json.account_costs ?? []).map((a: any) => ({
              accountId: a.account_id,
              accountName: a.account_name,
              myViewCost: a.my_view_cost,
              showbackCost: a.showback_cost,
              margin: a.margin,
            })),
            totalMyView: json.total_my_view,
            totalShowback: json.total_showback,
            totalMargin: json.total_margin,
          });
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message ?? 'Failed to load transfer data');
      })
      .finally(() => {
        if (!cancelled) setTransferLoading(false);
      });

    fetch(`${apiBase}/billing-conductor`)
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled) {
          setConductorData({
            pricingPlans: (json.pricing_plans ?? []).map((p: any) => ({
              arn: p.arn,
              name: p.name,
              description: p.description,
              size: p.size,
              billingGroups: p.billing_groups ?? [],
              rules: p.rules ?? [],
            })),
            customLineItems: (json.custom_line_items ?? []).map((c: any) => ({
              name: c.name,
              description: c.description,
              accountId: c.account_id,
              billingGroupName: c.billing_group_name,
              chargeType: c.charge_type,
              percentage: c.percentage,
              flatAmount: c.flat_amount,
            })),
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setConductorLoading(false);
      });

    // Fetch FinOps data
    fetch(`${apiBase}/finops`)
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled) {
          setFinOps({
            accountServiceCosts: (json.account_service_costs ?? []).map(
              (a: any) => ({
                accountId: a.account_id,
                service: a.service,
                amount: a.amount,
              }),
            ),
            marginHistory: (json.margin_history ?? []).map((m: any) => ({
              period: m.period,
              awsCost: m.aws_cost,
              proformaCost: m.proforma_cost,
              margin: m.margin,
            })),
            budgets: (json.budgets ?? []).map((b: any) => ({
              name: b.name,
              budgetType: b.budget_type,
              limitAmount: b.limit_amount,
              actualSpend: b.actual_spend,
              forecastedSpend: b.forecasted_spend,
              pctUsed: b.pct_used,
            })),
            creditsAmount: json.credits_amount ?? '0.00',
            anomalyCount: json.anomaly_count ?? 0,
          });
        }
      })
      .catch(() => {});

    // Fetch credit tracker data
    fetch(`${apiBase}/credit-tracker${creditDemo ? '?demo=true' : ''}`)
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled) {
          setCreditTracker({
            billingGroups: (json.billing_groups ?? []).map((bg: any) => ({
              billingGroupName: bg.billing_group_name,
              billingGroupArn: bg.billing_group_arn,
              primaryAccountId: bg.primary_account_id,
              creditAmount: bg.credit_amount,
              cliModeledAmount: bg.cli_modeled_amount,
              unmodeledAmount: bg.unmodeled_amount,
              isModeled: bg.is_modeled,
            })),
            totalCredits: json.total_credits ?? '0.00',
            totalModeled: json.total_modeled ?? '0.00',
            totalUnmodeled: json.total_unmodeled ?? '0.00',
            billingPeriod: json.billing_period ?? '',
          });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [client, creditDemo]);

  const pieData =
    data?.serviceCosts?.map((s) => ({
      title: s.service,
      value: parseFloat(s.amount),
    })) ?? [];

  const marginData =
    transferData?.accountCosts?.map((a) => ({
      accountName: a.accountName,
      myView: parseFloat(a.myViewCost),
      showback: parseFloat(a.showbackCost),
      margin: parseFloat(a.margin),
    })) ?? [];

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description="Billing transfer overview and margin analysis for bill receiver"
        >
          Billing Transfer
        </Header>
      }
    >
      <SpaceBetween size="l">
        {error && <StatusIndicator type="error">{error}</StatusIndicator>}

        {/* KPIs */}
        <ColumnLayout columns={4} variant="text-grid">
          <KPI
            title="AWS Cost (My View)"
            value={transferData ? fmt(transferData.totalMyView) : '-'}
            subtitle="Current billing period"
            loading={transferLoading}
          />
          <KPI
            title="Pro Forma (Showback)"
            value={transferData ? fmt(transferData.totalShowback) : '-'}
            subtitle="Charged to bill-source accounts"
            loading={transferLoading}
          />
          <KPI
            title="Margin"
            value={transferData ? fmt(transferData.totalMargin) : '-'}
            subtitle="My View − Showback"
            loading={transferLoading}
            valueColor={
              transferData && parseFloat(transferData.totalMargin) >= 0
                ? 'text-status-success'
                : 'text-status-error'
            }
          />
          <KPI
            title="Active Transfers"
            value={
              transferData
                ? String(
                    transferData.transfers.filter((t) => t.status === 'ACTIVE')
                      .length,
                  )
                : '-'
            }
            subtitle={`${data?.accountCount ?? 0} linked accounts`}
            loading={transferLoading}
          />
        </ColumnLayout>

        {/* Margin Analysis */}
        {transferData && transferData.accountCosts.length > 0 && (
          <Container
            header={
              <Header
                variant="h2"
                counter={`(${transferData.accountCosts.length})`}
                description="AWS cost vs pro forma cost per bill-source account"
              >
                Margin Analysis
              </Header>
            }
          >
            <SpaceBetween size="l">
              <BarChart
                series={[
                  {
                    title: 'AWS Cost',
                    type: 'bar',
                    color: '#0972d3',
                    data: marginData.map((a) => ({
                      x: a.accountName,
                      y: a.myView,
                    })),
                  },
                  {
                    title: 'Pro Forma',
                    type: 'bar',
                    color: '#7d8998',
                    data: marginData.map((a) => ({
                      x: a.accountName,
                      y: a.showback,
                    })),
                  },
                ]}
                xDomain={marginData.map((a) => a.accountName)}
                yTitle="Cost (USD)"
                xTitle="Bill-Source Account"
                height={280}
                hideFilter
              />
              <Table
                columnDefinitions={[
                  {
                    id: 'name',
                    header: 'Bill-Source Account',
                    cell: (item) => (
                      <Box fontWeight="bold">{item.accountName}</Box>
                    ),
                    width: 200,
                  },
                  {
                    id: 'account',
                    header: 'Account ID',
                    cell: (item) => <Box variant="code">{item.accountId}</Box>,
                    width: 150,
                  },
                  {
                    id: 'myView',
                    header: 'AWS Cost',
                    cell: (item) => (
                      <Box color="text-status-info" fontWeight="bold">
                        {fmt(item.myViewCost)}
                      </Box>
                    ),
                    width: 130,
                  },
                  {
                    id: 'showback',
                    header: 'Pro Forma',
                    cell: (item) => fmt(item.showbackCost),
                    width: 130,
                  },
                  {
                    id: 'margin',
                    header: 'Margin',
                    cell: (item) => {
                      const m = parseFloat(item.margin);
                      return (
                        <Box
                          fontWeight="bold"
                          color={
                            m >= 0 ? 'text-status-success' : 'text-status-error'
                          }
                        >
                          {fmt(item.margin)}
                        </Box>
                      );
                    },
                    width: 130,
                  },
                  {
                    id: 'pct',
                    header: 'Margin %',
                    cell: (item) => {
                      const cost = parseFloat(item.myViewCost);
                      const m = parseFloat(item.margin);
                      const pct =
                        cost > 0 ? ((m / cost) * 100).toFixed(1) : '0.0';
                      return (
                        <Badge color={m >= 0 ? 'green' : 'red'}>{pct}%</Badge>
                      );
                    },
                    width: 100,
                  },
                ]}
                items={transferData.accountCosts}
                sortingDisabled
                variant="embedded"
                stripedRows
              />
            </SpaceBetween>
          </Container>
        )}

        {/* Pro Forma Health */}
        {transferData && conductorData && (
          <Container
            header={
              <Header
                variant="h2"
                description="Checks whether pro forma gaps (support, credits, Free Tier) are covered by Custom Line Items"
              >
                Pro Forma Coverage
              </Header>
            }
          >
            <Table
              columnDefinitions={[
                {
                  id: 'bg',
                  header: 'Billing Group',
                  cell: (item: any) => <Box fontWeight="bold">{item.name}</Box>,
                  width: 220,
                },
                {
                  id: 'support',
                  header: 'Support Charges',
                  cell: (item: any) =>
                    item.hasSupport ? (
                      <Badge color="green">Modeled</Badge>
                    ) : (
                      <Badge color="red">Not configured</Badge>
                    ),
                  width: 160,
                },
                {
                  id: 'credits',
                  header: 'Credits',
                  cell: (item: any) =>
                    item.hasCredits ? (
                      <Badge color="green">Modeled</Badge>
                    ) : (
                      <Badge color="red">Not configured</Badge>
                    ),
                  width: 160,
                },
                {
                  id: 'cur',
                  header: 'CUR Status',
                  cell: (item: any) =>
                    item.isNew ? (
                      <Badge color="red">Reconfigure needed</Badge>
                    ) : (
                      <Badge color="grey">Check manually</Badge>
                    ),
                  width: 160,
                },
                {
                  id: 'action',
                  header: 'Action',
                  cell: (item: any) => (
                    <Box color="text-body-secondary" fontSize="body-s">
                      {item.action}
                    </Box>
                  ),
                },
              ]}
              items={transferData.transfers.map((t) => {
                const bgClis = conductorData.customLineItems.filter(
                  (c) => c.billingGroupName === t.billSourceName,
                );
                const hasSupport = bgClis.some(
                  (c) =>
                    c.name.toLowerCase().includes('support') ||
                    c.description.toLowerCase().includes('support'),
                );
                const hasCredits = bgClis.some(
                  (c) =>
                    c.chargeType === 'CREDIT' ||
                    c.name.toLowerCase().includes('credit'),
                );
                const actions = [];
                if (!hasSupport) actions.push('Add support charge line item');
                if (!hasCredits)
                  actions.push(
                    'Add credit line item if account has AWS credits',
                  );
                return {
                  name: t.billSourceName,
                  hasSupport,
                  hasCredits,
                  isNew: false,
                  action:
                    actions.length > 0 ? actions.join('; ') : 'All covered ✓',
                };
              })}
              sortingDisabled
              variant="container"
              stripedRows
            />
          </Container>
        )}

        {/* Credit Tracker */}
        {creditTracker && (
          <Container
            header={
              <Header
                variant="h2"
                description={`Credit visibility for bill-source accounts — ${creditTracker.billingPeriod || 'current period'}. After billing transfer, customers lose access to the Credits page and MAP dashboard. Use Billing Conductor CLIs to model credits into pro forma artifacts.`}
                actions={
                  <Button variant={creditDemo ? 'primary' : 'normal'} onClick={() => setCreditDemo(!creditDemo)}>
                    {creditDemo ? 'Demo mode ON' : 'Demo mode'}
                  </Button>
                }
              >
                Credit Tracker
              </Header>
            }
          >
            <SpaceBetween size="l">
              <Flashbar items={creditFlash} />
              <Alert type="info">
                Bill-source accounts cannot view credits or MAP balances after billing transfer (AWS Billing User Guide §334).
                Model credits as Custom Line Items so they appear in customer Showback views.
              </Alert>
              <ColumnLayout columns={3} variant="text-grid">
                <div>
                  <Box variant="small" color="text-body-secondary">Total Credits (My View)</Box>
                  <Box variant="h2">{fmt(creditTracker.totalCredits)}</Box>
                </div>
                <div>
                  <Box variant="small" color="text-body-secondary">Modeled via CLI</Box>
                  <Box variant="h2" color="text-status-success">{fmt(creditTracker.totalModeled)}</Box>
                </div>
                <div>
                  <Box variant="small" color="text-body-secondary">Unmodeled (not visible to customers)</Box>
                  <Box variant="h2" color={parseFloat(creditTracker.totalUnmodeled) > 0 ? 'text-status-error' : 'text-status-success'}>
                    {fmt(creditTracker.totalUnmodeled)}
                  </Box>
                </div>
              </ColumnLayout>
              <Table
                columnDefinitions={[
                  {
                    id: 'bg',
                    header: 'Billing Group',
                    cell: (item: CreditBillingGroup) => <Box fontWeight="bold">{item.billingGroupName}</Box>,
                    width: 200,
                  },
                  {
                    id: 'account',
                    header: 'Account',
                    cell: (item: CreditBillingGroup) => <Box variant="code">{item.primaryAccountId}</Box>,
                    width: 150,
                  },
                  {
                    id: 'credits',
                    header: 'Credits (My View)',
                    cell: (item: CreditBillingGroup) => fmt(item.creditAmount),
                    width: 140,
                  },
                  {
                    id: 'modeled',
                    header: 'CLI Modeled',
                    cell: (item: CreditBillingGroup) => fmt(item.cliModeledAmount),
                    width: 130,
                  },
                  {
                    id: 'status',
                    header: 'Status',
                    cell: (item: CreditBillingGroup) =>
                      item.isModeled ? (
                        <Badge color="green">Visible to customer</Badge>
                      ) : (
                        <Badge color="red">Not visible — ${item.unmodeledAmount} unmodeled</Badge>
                      ),
                    width: 220,
                  },
                  {
                    id: 'action',
                    header: '',
                    cell: (item: CreditBillingGroup) =>
                      !item.isModeled && parseFloat(item.unmodeledAmount) > 0.01 ? (
                        <Button
                          variant="inline-link"
                          loading={creditFixing}
                          onClick={async () => {
                            setCreditFixing(true);
                            try {
                              const resp = await fetch(`${apiBase}/gap-analysis/apply`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  clis: [{
                                    name: `Credit-${item.billingGroupName}`,
                                    description: `AWS credits pass-through for ${item.billingGroupName}`,
                                    billing_group_arn: item.billingGroupArn,
                                    charge_type: 'CREDIT',
                                    flat_amount: -Math.abs(parseFloat(item.unmodeledAmount)),
                                  }],
                                }),
                              });
                              const result = await resp.json();
                              setCreditFlash([{
                                type: result.failed?.length ? 'warning' : 'success',
                                content: result.message,
                                dismissible: true,
                                onDismiss: () => setCreditFlash([]),
                                id: Date.now().toString(),
                              }]);
                              // Refresh credit tracker
                              const r2 = await fetch(`${apiBase}/credit-tracker${creditDemo ? '?demo=true' : ''}`);
                              const json = await r2.json();
                              setCreditTracker({
                                billingGroups: (json.billing_groups ?? []).map((bg: any) => ({
                                  billingGroupName: bg.billing_group_name,
                                  billingGroupArn: bg.billing_group_arn,
                                  primaryAccountId: bg.primary_account_id,
                                  creditAmount: bg.credit_amount,
                                  cliModeledAmount: bg.cli_modeled_amount,
                                  unmodeledAmount: bg.unmodeled_amount,
                                  isModeled: bg.is_modeled,
                                })),
                                totalCredits: json.total_credits ?? '0.00',
                                totalModeled: json.total_modeled ?? '0.00',
                                totalUnmodeled: json.total_unmodeled ?? '0.00',
                                billingPeriod: json.billing_period ?? '',
                              });
                            } catch (e: any) {
                              setCreditFlash([{
                                type: 'error',
                                content: `Failed: ${e.message}`,
                                dismissible: true,
                                onDismiss: () => setCreditFlash([]),
                                id: Date.now().toString(),
                              }]);
                            } finally {
                              setCreditFixing(false);
                            }
                          }}
                        >
                          Model as CLI
                        </Button>
                      ) : null,
                    width: 120,
                  },
                ]}
                items={creditTracker.billingGroups}
                sortingDisabled
                variant="embedded"
                stripedRows
              />
            </SpaceBetween>
          </Container>
        )}

        {/* Charts */}
        <Tabs
          tabs={[
            {
              label: 'Monthly Trend',
              id: 'trend',
              content:
                data?.monthlyCosts && data.monthlyCosts.length > 0 ? (
                  <BarChart
                    series={[
                      {
                        title: 'Cost (USD)',
                        type: 'bar',
                        data: data.monthlyCosts.map((c) => ({
                          x: c.period,
                          y: parseFloat(c.amount),
                        })),
                      },
                    ]}
                    xDomain={data.monthlyCosts.map((c) => c.period)}
                    yTitle="Cost (USD)"
                    xTitle="Month"
                    height={300}
                    hideFilter
                    hideLegend
                  />
                ) : (
                  <Box
                    padding="l"
                    textAlign="center"
                    color="text-body-secondary"
                  >
                    {loading ? <Spinner /> : 'No monthly data available'}
                  </Box>
                ),
            },
            {
              label: 'Spend by Service',
              id: 'services',
              content:
                pieData.length > 0 ? (
                  <PieChart
                    data={pieData}
                    detailPopoverContent={(datum) => [
                      { key: 'Cost', value: `$${datum.value.toFixed(2)}` },
                      {
                        key: 'Share',
                        value: `${((datum.value / pieData.reduce((a, b) => a + b.value, 0)) * 100).toFixed(1)}%`,
                      },
                    ]}
                    segmentDescription={(datum) => `$${datum.value.toFixed(2)}`}
                    size="large"
                    hideFilter
                  />
                ) : (
                  <Box
                    padding="l"
                    textAlign="center"
                    color="text-body-secondary"
                  >
                    {loading ? <Spinner /> : 'No service data available'}
                  </Box>
                ),
            },
          ]}
        />

        {/* Billing Transfers */}
        {transferData && transferData.transfers.length > 0 && (
          <Table
            header={
              <Header
                variant="h2"
                counter={`(${transferData.transfers.length})`}
              >
                Billing Transfers
              </Header>
            }
            columnDefinitions={[
              {
                id: 'name',
                header: 'Bill-Source Name',
                cell: (item) => (
                  <Box fontWeight="bold">{item.billSourceName}</Box>
                ),
                width: 250,
              },
              {
                id: 'account',
                header: 'Account ID',
                cell: (item) => (
                  <Box variant="code">{item.billSourceAccount}</Box>
                ),
                width: 160,
              },
              {
                id: 'status',
                header: 'Status',
                cell: (item) => (
                  <Badge color={item.status === 'ACTIVE' ? 'green' : 'grey'}>
                    {item.status}
                  </Badge>
                ),
                width: 120,
              },
              {
                id: 'date',
                header: 'Effective Date',
                cell: (item) => item.effectiveDate || '—',
                width: 150,
              },
            ]}
            items={transferData.transfers}
            sortingDisabled
            variant="container"
            stripedRows
          />
        )}

        {/* Financial Operations */}
        <Container
          header={
            <Header
              variant="h2"
              description="Credits, budgets, anomalies, and margin trend"
            >
              Financial Operations
            </Header>
          }
        >
          <SpaceBetween size="l">
            {/* KPI row */}
            <ColumnLayout columns={3} variant="text-grid">
              <div>
                <Box variant="small" color="text-body-secondary">
                  Credits Applied (Last Month)
                </Box>
                <Box variant="h2">
                  {finOps ? fmt(finOps.creditsAmount) : '-'}
                </Box>
              </div>
              <div>
                <Box variant="small" color="text-body-secondary">
                  Cost Anomalies (30d)
                </Box>
                <Box variant="h2">
                  {finOps ? (
                    <Badge color={finOps.anomalyCount > 0 ? 'red' : 'green'}>
                      {finOps.anomalyCount}
                    </Badge>
                  ) : (
                    '-'
                  )}
                </Box>
              </div>
              <div>
                <Box variant="small" color="text-body-secondary">
                  Active Budgets
                </Box>
                <Box variant="h2">
                  {finOps ? String(finOps.budgets.length) : '-'}
                </Box>
              </div>
            </ColumnLayout>

            {/* Margin History Chart */}
            {finOps && finOps.marginHistory.length > 0 && (
              <BarChart
                series={[
                  {
                    title: 'AWS Cost',
                    type: 'bar',
                    color: '#0972d3',
                    data: finOps.marginHistory.map((m) => ({
                      x: m.period,
                      y: parseFloat(m.awsCost),
                    })),
                  },
                  {
                    title: 'Pro Forma',
                    type: 'bar',
                    color: '#7d8998',
                    data: finOps.marginHistory.map((m) => ({
                      x: m.period,
                      y: parseFloat(m.proformaCost),
                    })),
                  },
                  {
                    title: 'Margin',
                    type: 'bar',
                    color: '#037f0c',
                    data: finOps.marginHistory.map((m) => ({
                      x: m.period,
                      y: parseFloat(m.margin),
                    })),
                  },
                ]}
                xDomain={finOps.marginHistory.map((m) => m.period)}
                yTitle="USD"
                xTitle="Billing Period"
                height={250}
                hideFilter
              />
            )}

            {/* Budgets Table */}
            {finOps && finOps.budgets.length > 0 && (
              <Table
                header={
                  <Header variant="h3" counter={`(${finOps.budgets.length})`}>
                    Budgets
                  </Header>
                }
                columnDefinitions={[
                  {
                    id: 'name',
                    header: 'Budget',
                    cell: (b) => <Box fontWeight="bold">{b.name}</Box>,
                    width: 200,
                  },
                  {
                    id: 'type',
                    header: 'Type',
                    cell: (b) => <Badge color="blue">{b.budgetType}</Badge>,
                    width: 100,
                  },
                  {
                    id: 'limit',
                    header: 'Limit',
                    cell: (b) => fmt(b.limitAmount),
                    width: 120,
                  },
                  {
                    id: 'actual',
                    header: 'Actual',
                    cell: (b) => fmt(b.actualSpend),
                    width: 120,
                  },
                  {
                    id: 'forecast',
                    header: 'Forecast',
                    cell: (b) => fmt(b.forecastedSpend),
                    width: 120,
                  },
                  {
                    id: 'pct',
                    header: 'Used',
                    cell: (b) => {
                      const p = parseFloat(b.pctUsed);
                      return (
                        <Badge
                          color={p > 80 ? 'red' : p > 50 ? 'grey' : 'green'}
                        >
                          {b.pctUsed}%
                        </Badge>
                      );
                    },
                    width: 100,
                  },
                ]}
                items={finOps.budgets}
                sortingDisabled
                variant="embedded"
                stripedRows
              />
            )}
          </SpaceBetween>
        </Container>

        {/* Usage by Account & Service */}
        {finOps && finOps.accountServiceCosts.length > 0 && (
          <Table
            header={
              <Header
                variant="h2"
                counter={`(${finOps.accountServiceCosts.length})`}
                description="Top spend by account and service (previous month)"
              >
                Usage Breakdown
              </Header>
            }
            columnDefinitions={[
              {
                id: 'account',
                header: 'Account',
                cell: (i) => <Box variant="code">{i.accountId}</Box>,
                width: 160,
              },
              {
                id: 'service',
                header: 'Service',
                cell: (i) => i.service,
                width: 300,
              },
              {
                id: 'amount',
                header: 'Cost (USD)',
                cell: (i) => <Box fontWeight="bold">{fmt(i.amount)}</Box>,
                width: 130,
              },
            ]}
            items={finOps.accountServiceCosts}
            sortingDisabled
            variant="container"
            stripedRows
          />
        )}

        {/* Pricing Configuration */}
        {conductorData && conductorData.pricingPlans.length > 0 && (
          <Container
            header={
              <Header
                variant="h2"
                counter={`(${conductorData.pricingPlans.length})`}
                description="Billing Conductor pricing plans and associated rules"
              >
                Pricing Configuration
              </Header>
            }
          >
            <SpaceBetween size="m">
              {conductorData.pricingPlans.map((plan) => (
                <ExpandableSection
                  key={plan.arn}
                  variant="container"
                  headerText={plan.name}
                  headerDescription={
                    plan.billingGroups.length > 0
                      ? `Applied to: ${plan.billingGroups.join(', ')}`
                      : 'Not assigned to any billing group'
                  }
                  headerCounter={`${plan.rules.length} rules`}
                  defaultExpanded={plan.rules.length > 0}
                >
                  {plan.rules.length > 0 ? (
                    <Table
                      columnDefinitions={[
                        {
                          id: 'name',
                          header: 'Rule Name',
                          cell: (r) => <Box fontWeight="bold">{r.name}</Box>,
                          width: 200,
                        },
                        {
                          id: 'type',
                          header: 'Type',
                          cell: (r) => (
                            <Badge color={r.type === 'MARKUP' ? 'red' : 'blue'}>
                              {r.type}
                            </Badge>
                          ),
                          width: 120,
                        },
                        {
                          id: 'scope',
                          header: 'Scope',
                          cell: (r) => r.scope,
                          width: 120,
                        },
                        {
                          id: 'pct',
                          header: 'Modifier',
                          cell: (r) => (
                            <Box fontWeight="bold">
                              {r.modifier_percentage}%
                            </Box>
                          ),
                          width: 100,
                        },
                        {
                          id: 'service',
                          header: 'Service',
                          cell: (r) => r.service,
                        },
                      ]}
                      items={plan.rules}
                      sortingDisabled
                      variant="embedded"
                      stripedRows
                    />
                  ) : (
                    <Box
                      padding="s"
                      color="text-body-secondary"
                      textAlign="center"
                    >
                      Base AWS pricing — no custom rules applied
                    </Box>
                  )}
                </ExpandableSection>
              ))}
            </SpaceBetween>
          </Container>
        )}

        {/* Custom Line Items */}
        {conductorData && conductorData.customLineItems.length > 0 && (
          <Table
            header={
              <Header
                variant="h2"
                counter={`(${conductorData.customLineItems.length})`}
                description="Recurring charges and credits applied via Billing Conductor"
              >
                Custom Line Items
              </Header>
            }
            columnDefinitions={[
              {
                id: 'name',
                header: 'Name',
                cell: (item) => <Box fontWeight="bold">{item.name}</Box>,
                width: 180,
              },
              {
                id: 'desc',
                header: 'Description',
                cell: (item) => item.description,
                width: 200,
              },
              {
                id: 'bg',
                header: 'Billing Group',
                cell: (item) => item.billingGroupName,
                width: 180,
              },
              {
                id: 'account',
                header: 'Account',
                cell: (item) => <Box variant="code">{item.accountId}</Box>,
                width: 140,
              },
              {
                id: 'type',
                header: 'Type',
                cell: (item) => (
                  <Badge
                    color={
                      item.chargeType === 'CREDIT'
                        ? 'green'
                        : item.chargeType === 'FEE'
                          ? 'blue'
                          : 'grey'
                    }
                  >
                    {item.chargeType}
                  </Badge>
                ),
                width: 100,
              },
              {
                id: 'value',
                header: 'Value',
                cell: (item) => (
                  <Box fontWeight="bold">
                    {item.percentage != null
                      ? `${item.percentage}%`
                      : item.flatAmount != null
                        ? `$${item.flatAmount.toLocaleString()}`
                        : '—'}
                  </Box>
                ),
                width: 100,
              },
            ]}
            items={conductorData.customLineItems}
            sortingDisabled
            variant="container"
            stripedRows
          />
        )}

        {/* Billing Groups */}
        {data?.billingGroups && data.billingGroups.length > 0 && (
          <Table
            header={
              <Header variant="h2" counter={`(${data.billingGroups.length})`}>
                Billing Groups
              </Header>
            }
            columnDefinitions={[
              {
                id: 'name',
                header: 'Name',
                cell: (item) => <Box fontWeight="bold">{item.name}</Box>,
                width: 220,
              },
              {
                id: 'status',
                header: 'Status',
                cell: (item) => (
                  <Badge color={item.status === 'ACTIVE' ? 'green' : 'grey'}>
                    {item.status}
                  </Badge>
                ),
                width: 100,
              },
              {
                id: 'primaryAccount',
                header: 'Primary Account',
                cell: (item) => (
                  <Box variant="code">{item.primaryAccountId}</Box>
                ),
                width: 160,
              },
              {
                id: 'members',
                header: 'Members',
                cell: (item) => item.size,
                width: 100,
              },
              {
                id: 'type',
                header: 'Type',
                cell: () => <Badge color="blue">Billing Transfer</Badge>,
                width: 150,
              },
            ]}
            items={data.billingGroups}
            sortingDisabled
            variant="container"
            stripedRows
          />
        )}
      </SpaceBetween>
    </ContentLayout>
  );
}
