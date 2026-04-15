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
  KeyValuePairs,
  ProgressBar,
  Link,
  Modal,
  FormField,
  Input,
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

function PartnerDashboard() {
  const client = useBillingApiClient();
  const [data, setData] = useState<DashboardData | null>(null);
  const [transferData, setTransferData] =
    useState<TransferDashboardData | null>(null);
  const [conductorData, setConductorData] =
    useState<BillingConductorData | null>(null);
  const [finOps, setFinOps] = useState<FinOpsData | null>(null);
  const [creditTracker, setCreditTracker] = useState<CreditTrackerData | null>(
    null,
  );
  const [creditFixing, setCreditFixing] = useState(false);
  const [creditFlash, setCreditFlash] = useState<any[]>([]);
  const [creditDemo, setCreditDemo] = useState(false);
  const [creditFormVisible, setCreditFormVisible] = useState(false);
  const [creditFormItem, setCreditFormItem] =
    useState<CreditBillingGroup | null>(null);
  const [creditFormName, setCreditFormName] = useState('');
  const [creditFormDesc, setCreditFormDesc] = useState('');
  const [creditFormAmount, setCreditFormAmount] = useState('');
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
        <Container>
          <ColumnLayout columns={4} variant="text-grid">
            <KeyValuePairs
              items={[
                {
                  label: 'AWS cost (My View)',
                  value: transferLoading ? (
                    <Spinner />
                  ) : (
                    <Box variant="h1" fontSize="display-l" fontWeight="bold">
                      {transferData ? fmt(transferData.totalMyView) : '—'}
                    </Box>
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Pro forma (Showback)',
                  value: transferLoading ? (
                    <Spinner />
                  ) : (
                    <Box variant="h1" fontSize="display-l" fontWeight="bold">
                      {transferData ? fmt(transferData.totalShowback) : '—'}
                    </Box>
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Margin',
                  value: transferLoading ? (
                    <Spinner />
                  ) : (
                    <SpaceBetween size="xxs" direction="vertical">
                      <Box
                        variant="h1"
                        fontSize="display-l"
                        fontWeight="bold"
                        color={
                          transferData &&
                          parseFloat(transferData.totalMargin) >= 0
                            ? 'text-status-success'
                            : 'text-status-error'
                        }
                      >
                        {transferData ? fmt(transferData.totalMargin) : '—'}
                      </Box>
                      {transferData &&
                        parseFloat(transferData.totalMyView) > 0 && (
                          <StatusIndicator
                            type={
                              parseFloat(transferData.totalMargin) >= 0
                                ? 'success'
                                : 'error'
                            }
                          >
                            {(
                              (parseFloat(transferData.totalMargin) /
                                parseFloat(transferData.totalMyView)) *
                              100
                            ).toFixed(1)}
                            % margin rate
                          </StatusIndicator>
                        )}
                    </SpaceBetween>
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Active transfers',
                  value: transferLoading ? (
                    <Spinner />
                  ) : (
                    <SpaceBetween size="xxs" direction="vertical">
                      <Box variant="h1" fontSize="display-l" fontWeight="bold">
                        {transferData
                          ? String(
                              transferData.transfers.filter(
                                (t) => t.status === 'ACTIVE',
                              ).length,
                            )
                          : '—'}
                      </Box>
                      <Box variant="small" color="text-body-secondary">
                        {data?.accountCount ?? 0} linked accounts
                      </Box>
                    </SpaceBetween>
                  ),
                },
              ]}
            />
          </ColumnLayout>
        </Container>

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
                    header: 'Billing group',
                    cell: (item) => (
                      <Box fontWeight="bold">{item.accountName}</Box>
                    ),
                    width: 200,
                  },
                  {
                    id: 'account',
                    header: 'Account',
                    cell: (item) => (
                      <Box variant="code" fontSize="body-s">
                        {item.accountId}
                      </Box>
                    ),
                    width: 140,
                  },
                  {
                    id: 'myView',
                    header: <Box textAlign="right">AWS cost</Box>,
                    cell: (item) => (
                      <Box textAlign="right">{fmt(item.myViewCost)}</Box>
                    ),
                    width: 130,
                  },
                  {
                    id: 'showback',
                    header: <Box textAlign="right">Pro forma</Box>,
                    cell: (item) => (
                      <Box textAlign="right">{fmt(item.showbackCost)}</Box>
                    ),
                    width: 130,
                  },
                  {
                    id: 'margin',
                    header: <Box textAlign="right">Margin</Box>,
                    cell: (item) => {
                      const m = parseFloat(item.margin);
                      return (
                        <Box
                          textAlign="right"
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
                    header: <Box textAlign="right">Margin %</Box>,
                    cell: (item) => {
                      const cost = parseFloat(item.myViewCost);
                      const m = parseFloat(item.margin);
                      const pct =
                        cost > 0 ? ((m / cost) * 100).toFixed(1) : '0.0';
                      return (
                        <Box
                          textAlign="right"
                          color={
                            m >= 0 ? 'text-status-success' : 'text-status-error'
                          }
                        >
                          {pct}%
                        </Box>
                      );
                    },
                    width: 100,
                  },
                ]}
                items={transferData.accountCosts}
                sortingDisabled
                variant="embedded"
                stripedRows
                footer={
                  <Box textAlign="right" padding={{ right: 'l' }}>
                    <SpaceBetween direction="horizontal" size="xl">
                      <Box color="text-body-secondary">
                        <b>Total AWS cost:</b> {fmt(transferData.totalMyView)}
                      </Box>
                      <Box color="text-body-secondary">
                        <b>Total pro forma:</b>{' '}
                        {fmt(transferData.totalShowback)}
                      </Box>
                      <Box
                        fontWeight="heavy"
                        color={
                          parseFloat(transferData.totalMargin) >= 0
                            ? 'text-status-success'
                            : 'text-status-error'
                        }
                      >
                        Total margin: {fmt(transferData.totalMargin)}
                      </Box>
                    </SpaceBetween>
                  </Box>
                }
              />
            </SpaceBetween>
          </Container>
        )}

        {/* Pro Forma Coverage */}
        {transferData && conductorData && (
          <Container
            header={
              <Header
                variant="h2"
                description="Checks whether support charges, credits, and refunds are modeled as Custom Line Items"
                actions={<Link href="/gap-analysis">View gap analysis →</Link>}
              >
                Pro forma coverage
              </Header>
            }
          >
            <Table
              columnDefinitions={[
                {
                  id: 'bg',
                  header: 'Billing group',
                  cell: (item: any) => <Box fontWeight="bold">{item.name}</Box>,
                  width: 200,
                },
                {
                  id: 'support',
                  header: 'Support charges',
                  cell: (item: any) =>
                    item.hasSupport ? (
                      <StatusIndicator type="success">Modeled</StatusIndicator>
                    ) : (
                      <StatusIndicator type="error">
                        Not configured
                      </StatusIndicator>
                    ),
                  width: 160,
                },
                {
                  id: 'credits',
                  header: 'Credits',
                  cell: (item: any) =>
                    item.hasCredits ? (
                      <StatusIndicator type="success">Modeled</StatusIndicator>
                    ) : (
                      <StatusIndicator type="warning">
                        Not configured
                      </StatusIndicator>
                    ),
                  width: 160,
                },
                {
                  id: 'coverage',
                  header: 'Coverage',
                  cell: (item: any) => {
                    const checks = [item.hasSupport, item.hasCredits];
                    const covered = checks.filter(Boolean).length;
                    const pct = Math.round((covered / checks.length) * 100);
                    return (
                      <ProgressBar
                        value={pct}
                        status={pct === 100 ? 'success' : 'in-progress'}
                      />
                    );
                  },
                  width: 160,
                },
                {
                  id: 'action',
                  header: 'Action needed',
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
                if (!hasSupport) actions.push('Add support charge CLI');
                if (!hasCredits) actions.push('Add credit CLI');
                return {
                  name: t.billSourceName,
                  hasSupport,
                  hasCredits,
                  action: actions.length > 0 ? actions.join('; ') : '—',
                };
              })}
              sortingDisabled
              variant="embedded"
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
                  <Button
                    variant={creditDemo ? 'primary' : 'normal'}
                    onClick={() => setCreditDemo(!creditDemo)}
                  >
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
                Bill-source accounts cannot view credits or MAP balances after
                billing transfer (AWS Billing User Guide §334). Model credits as
                Custom Line Items so they appear in customer Showback views.
              </Alert>
              <ColumnLayout columns={3} variant="text-grid">
                <KeyValuePairs
                  items={[
                    {
                      label: 'Total credits (My View)',
                      value: (
                        <Box variant="h2">
                          {fmt(creditTracker.totalCredits)}
                        </Box>
                      ),
                    },
                  ]}
                />
                <KeyValuePairs
                  items={[
                    {
                      label: 'Modeled via CLI',
                      value: (
                        <Box variant="h2" color="text-status-success">
                          {fmt(creditTracker.totalModeled)}
                        </Box>
                      ),
                    },
                  ]}
                />
                <KeyValuePairs
                  items={[
                    {
                      label: 'Unmodeled (not visible to customers)',
                      value: (
                        <Box
                          variant="h2"
                          color={
                            parseFloat(creditTracker.totalUnmodeled) > 0
                              ? 'text-status-error'
                              : 'text-status-success'
                          }
                        >
                          {fmt(creditTracker.totalUnmodeled)}
                        </Box>
                      ),
                    },
                  ]}
                />
              </ColumnLayout>
              <Table
                columnDefinitions={[
                  {
                    id: 'bg',
                    header: 'Billing Group',
                    cell: (item: CreditBillingGroup) => (
                      <Box fontWeight="bold">{item.billingGroupName}</Box>
                    ),
                    width: 200,
                  },
                  {
                    id: 'account',
                    header: 'Account',
                    cell: (item: CreditBillingGroup) => (
                      <Box variant="code">{item.primaryAccountId}</Box>
                    ),
                    width: 150,
                  },
                  {
                    id: 'credits',
                    header: <Box textAlign="right">Credits (My View)</Box>,
                    cell: (item: CreditBillingGroup) => (
                      <Box textAlign="right">{fmt(item.creditAmount)}</Box>
                    ),
                    width: 140,
                  },
                  {
                    id: 'modeled',
                    header: <Box textAlign="right">CLI modeled</Box>,
                    cell: (item: CreditBillingGroup) => (
                      <Box textAlign="right">{fmt(item.cliModeledAmount)}</Box>
                    ),
                    width: 130,
                  },
                  {
                    id: 'status',
                    header: 'Status',
                    cell: (item: CreditBillingGroup) =>
                      item.isModeled ? (
                        <Badge color="green">Visible to customer</Badge>
                      ) : (
                        <Badge color="red">
                          Not visible — ${item.unmodeledAmount} unmodeled
                        </Badge>
                      ),
                    width: 220,
                  },
                  {
                    id: 'action',
                    header: '',
                    cell: (item: CreditBillingGroup) =>
                      !item.isModeled &&
                      parseFloat(item.unmodeledAmount) > 0.01 ? (
                        <Button
                          variant="inline-link"
                          onClick={() => {
                            setCreditFormItem(item);
                            setCreditFormName(
                              `Credit-${item.billingGroupName}`,
                            );
                            setCreditFormDesc(
                              `AWS credits pass-through for ${item.billingGroupName}`,
                            );
                            setCreditFormAmount(
                              Math.abs(
                                parseFloat(item.unmodeledAmount),
                              ).toFixed(2),
                            );
                            setCreditFormVisible(true);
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

        {/* Credit CLI Form Modal */}
        <Modal
          visible={creditFormVisible}
          onDismiss={() => setCreditFormVisible(false)}
          header={`Model credit as Custom Line Item`}
          footer={
            <Box float="right">
              <SpaceBetween direction="horizontal" size="xs">
                <Button
                  variant="link"
                  onClick={() => setCreditFormVisible(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  loading={creditFixing}
                  disabled={
                    !creditFormAmount || parseFloat(creditFormAmount) <= 0
                  }
                  onClick={async () => {
                    if (!creditFormItem) return;
                    setCreditFixing(true);
                    try {
                      const resp = await fetch(
                        `${apiBase}/gap-analysis/apply`,
                        {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            clis: [
                              {
                                name: creditFormName,
                                description: creditFormDesc,
                                billing_group_arn:
                                  creditFormItem.billingGroupArn,
                                charge_type: 'CREDIT',
                                flat_amount: -Math.abs(
                                  parseFloat(creditFormAmount),
                                ),
                              },
                            ],
                          }),
                        },
                      );
                      const result = await resp.json();
                      setCreditFlash([
                        {
                          type: result.failed?.length ? 'warning' : 'success',
                          content: result.message,
                          dismissible: true,
                          onDismiss: () => setCreditFlash([]),
                          id: Date.now().toString(),
                        },
                      ]);
                      setCreditFormVisible(false);
                      // Refresh
                      const r2 = await fetch(
                        `${apiBase}/credit-tracker${creditDemo ? '?demo=true' : ''}`,
                      );
                      const json = await r2.json();
                      setCreditTracker({
                        billingGroups: (json.billing_groups ?? []).map(
                          (bg: any) => ({
                            billingGroupName: bg.billing_group_name,
                            billingGroupArn: bg.billing_group_arn,
                            primaryAccountId: bg.primary_account_id,
                            creditAmount: bg.credit_amount,
                            cliModeledAmount: bg.cli_modeled_amount,
                            unmodeledAmount: bg.unmodeled_amount,
                            isModeled: bg.is_modeled,
                          }),
                        ),
                        totalCredits: json.total_credits ?? '0.00',
                        totalModeled: json.total_modeled ?? '0.00',
                        totalUnmodeled: json.total_unmodeled ?? '0.00',
                        billingPeriod: json.billing_period ?? '',
                      });
                    } catch (e: any) {
                      setCreditFlash([
                        {
                          type: 'error',
                          content: `Failed: ${e.message}`,
                          dismissible: true,
                          onDismiss: () => setCreditFlash([]),
                          id: Date.now().toString(),
                        },
                      ]);
                    } finally {
                      setCreditFixing(false);
                    }
                  }}
                >
                  Create credit CLI
                </Button>
              </SpaceBetween>
            </Box>
          }
        >
          <SpaceBetween size="m">
            {creditFormItem && (
              <Alert type="info">
                Billing group: <b>{creditFormItem.billingGroupName}</b> —
                Account {creditFormItem.primaryAccountId}
              </Alert>
            )}
            <FormField label="Name">
              <Input
                value={creditFormName}
                onChange={({ detail }) => setCreditFormName(detail.value)}
              />
            </FormField>
            <FormField label="Description">
              <Input
                value={creditFormDesc}
                onChange={({ detail }) => setCreditFormDesc(detail.value)}
              />
            </FormField>
            <FormField
              label="Credit amount ($)"
              description="The amount that will appear as a credit on the customer's Showback view"
            >
              <Input
                type="number"
                value={creditFormAmount}
                onChange={({ detail }) => setCreditFormAmount(detail.value)}
                step={0.01}
              />
            </FormField>
          </SpaceBetween>
        </Modal>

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
                Billing transfers
              </Header>
            }
            columnDefinitions={[
              {
                id: 'name',
                header: 'Bill-source name',
                cell: (item) => (
                  <Box fontWeight="bold">{item.billSourceName}</Box>
                ),
                width: 250,
              },
              {
                id: 'account',
                header: 'Account',
                cell: (item) => (
                  <Box variant="code" fontSize="body-s">
                    {item.billSourceAccount}
                  </Box>
                ),
                width: 150,
              },
              {
                id: 'status',
                header: 'Status',
                cell: (item) => (
                  <StatusIndicator
                    type={item.status === 'ACTIVE' ? 'success' : 'stopped'}
                  >
                    {item.status}
                  </StatusIndicator>
                ),
                width: 130,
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
              <KeyValuePairs
                items={[
                  {
                    label: 'Credits applied (last month)',
                    value: (
                      <Box variant="h2">
                        {finOps ? fmt(finOps.creditsAmount) : '—'}
                      </Box>
                    ),
                  },
                ]}
              />
              <KeyValuePairs
                items={[
                  {
                    label: 'Cost anomalies (30d)',
                    value: finOps ? (
                      <StatusIndicator
                        type={finOps.anomalyCount > 0 ? 'warning' : 'success'}
                      >
                        {finOps.anomalyCount} detected
                      </StatusIndicator>
                    ) : (
                      <Box>—</Box>
                    ),
                  },
                ]}
              />
              <KeyValuePairs
                items={[
                  {
                    label: 'Active budgets',
                    value: (
                      <Box variant="h2">
                        {finOps ? String(finOps.budgets.length) : '—'}
                      </Box>
                    ),
                  },
                ]}
              />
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
                    header: <Box textAlign="right">Limit</Box>,
                    cell: (b) => (
                      <Box textAlign="right">{fmt(b.limitAmount)}</Box>
                    ),
                    width: 120,
                  },
                  {
                    id: 'actual',
                    header: <Box textAlign="right">Actual</Box>,
                    cell: (b) => (
                      <Box textAlign="right">{fmt(b.actualSpend)}</Box>
                    ),
                    width: 120,
                  },
                  {
                    id: 'forecast',
                    header: <Box textAlign="right">Forecast</Box>,
                    cell: (b) => (
                      <Box textAlign="right">{fmt(b.forecastedSpend)}</Box>
                    ),
                    width: 120,
                  },
                  {
                    id: 'pct',
                    header: 'Utilization',
                    cell: (b) => {
                      const p = parseFloat(b.pctUsed);
                      return (
                        <ProgressBar
                          value={Math.min(p, 100)}
                          status={
                            p > 80
                              ? 'error'
                              : p > 50
                                ? 'in-progress'
                                : 'success'
                          }
                          additionalInfo={`${b.pctUsed}%`}
                        />
                      );
                    },
                    width: 160,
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
