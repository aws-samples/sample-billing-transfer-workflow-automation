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
  BarChart,
  PieChart,
  Grid,
  Table,
  Link,
  KeyValuePairs,
} from '@cloudscape-design/components';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useBillingApiClient } from '../hooks/useBillingApiClient';
import type { DashboardData } from '../generated/billing-api/types.gen';

export const Route = createFileRoute('/')({
  component: HomePage,
});

interface TransferSummary {
  totalMyView: string;
  totalShowback: string;
  totalMargin: string;
  transfers: {
    billSourceName: string;
    billSourceAccount: string;
    status: string;
    myViewCost: string;
    showbackCost: string;
    margin: string;
  }[];
}

const fmt = (v: string | number) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const pctChange = (current: string, previous: string) => {
  const c = parseFloat(current);
  const p = parseFloat(previous);
  if (p === 0) return null;
  return ((c - p) / Math.abs(p)) * 100;
};

function HomePage() {
  const client = useBillingApiClient();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [transfer, setTransfer] = useState<TransferSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [transferLoading, setTransferLoading] = useState(true);

  const apiBase =
    import.meta.env.MODE === 'serve-local' ? 'http://localhost:8000' : '';

  useEffect(() => {
    let cancelled = false;
    client
      .dashboard()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    fetch(`${apiBase}/transfer-dashboard`)
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled) {
          setTransfer({
            totalMyView: json.total_my_view,
            totalShowback: json.total_showback,
            totalMargin: json.total_margin,
            transfers: (json.account_costs ?? []).map((a: any) => ({
              billSourceName: a.account_name,
              billSourceAccount: a.account_id,
              status: 'ACTIVE',
              myViewCost: a.my_view_cost,
              showbackCost: a.showback_cost,
              margin: a.margin,
            })),
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setTransferLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [client]);

  const monthlyCosts = data?.monthlyCosts ?? [];
  const prevMonth =
    monthlyCosts.length >= 2 ? monthlyCosts[monthlyCosts.length - 2] : null;
  const spendChange = prevMonth
    ? pctChange(data?.totalCurrentMonth ?? '0', prevMonth.amount)
    : null;

  const marginPct =
    transfer && parseFloat(transfer.totalMyView) > 0
      ? (
          (parseFloat(transfer.totalMargin) /
            parseFloat(transfer.totalMyView)) *
          100
        ).toFixed(1)
      : null;

  const pieData =
    data?.serviceCosts?.map((s) => ({
      title: s.service,
      value: parseFloat(s.amount),
    })) ?? [];

  const activeTransfers =
    transfer?.transfers.filter((t) => t.status === 'ACTIVE').length ?? 0;

  const isLoading = loading || transferLoading;

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={
            monthlyCosts.length > 0
              ? `Billing period: ${monthlyCosts[monthlyCosts.length - 1]?.period}`
              : 'Consolidated billing overview'
          }
        >
          Dashboard
        </Header>
      }
    >
      <SpaceBetween size="l">
        {/* ── Tier 1: Executive KPIs ── */}
        <Container>
          <ColumnLayout columns={4} variant="text-grid">
            <KeyValuePairs
              items={[
                {
                  label: 'Current month spend',
                  value: isLoading ? (
                    <Spinner />
                  ) : (
                    <SpaceBetween size="xxs" direction="vertical">
                      <Box variant="h1" fontSize="display-l" fontWeight="bold">
                        {data ? fmt(data.totalCurrentMonth) : '—'}
                      </Box>
                      {spendChange !== null && (
                        <StatusIndicator
                          type={spendChange > 0 ? 'warning' : 'success'}
                        >
                          {spendChange > 0 ? '▲' : '▼'}{' '}
                          {Math.abs(spendChange).toFixed(1)}% vs prior month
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
                  label: 'Pro forma revenue',
                  value: isLoading ? (
                    <Spinner />
                  ) : (
                    <SpaceBetween size="xxs" direction="vertical">
                      <Box variant="h1" fontSize="display-l" fontWeight="bold">
                        {transfer ? fmt(transfer.totalShowback) : '—'}
                      </Box>
                      <Box variant="small" color="text-body-secondary">
                        Billed to downstream accounts
                      </Box>
                    </SpaceBetween>
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Margin',
                  value: isLoading ? (
                    <Spinner />
                  ) : (
                    <SpaceBetween size="xxs" direction="vertical">
                      <Box
                        variant="h1"
                        fontSize="display-l"
                        fontWeight="bold"
                        color={
                          transfer && parseFloat(transfer.totalMargin) >= 0
                            ? 'text-status-success'
                            : 'text-status-error'
                        }
                      >
                        {transfer ? fmt(transfer.totalMargin) : '—'}
                      </Box>
                      {marginPct && (
                        <StatusIndicator
                          type={
                            parseFloat(marginPct) >= 0 ? 'success' : 'error'
                          }
                        >
                          {marginPct}% margin rate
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
                  value: isLoading ? (
                    <Spinner />
                  ) : (
                    <SpaceBetween size="xxs" direction="vertical">
                      <Box variant="h1" fontSize="display-l" fontWeight="bold">
                        {activeTransfers}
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

        {/* ── Tier 2: Charts ── */}
        <Grid gridDefinition={[{ colspan: 8 }, { colspan: 4 }]}>
          <Container
            header={
              <Header
                variant="h2"
                description="Unblended cost by billing period"
              >
                Monthly cost trend
              </Header>
            }
          >
            {monthlyCosts.length > 0 ? (
              <BarChart
                series={[
                  {
                    title: 'Cost (USD)',
                    type: 'bar',
                    data: monthlyCosts.map((c) => ({
                      x: c.period,
                      y: parseFloat(c.amount),
                    })),
                  },
                ]}
                xDomain={monthlyCosts.map((c) => c.period)}
                yTitle="Cost (USD)"
                xTitle=""
                height={300}
                hideFilter
                hideLegend
                yScaleType="linear"
                statusType={loading ? 'loading' : 'finished'}
              />
            ) : (
              <Box padding="l" textAlign="center" color="text-body-secondary">
                {loading ? <Spinner /> : 'No cost data available'}
              </Box>
            )}
          </Container>

          <Container
            header={
              <Header variant="h2" description="Current billing period">
                Spend by service
              </Header>
            }
          >
            {pieData.length > 0 ? (
              <PieChart
                data={pieData}
                detailPopoverContent={(datum) => [
                  { key: 'Cost', value: fmt(datum.value) },
                  {
                    key: 'Share',
                    value: `${((datum.value / pieData.reduce((a, b) => a + b.value, 0)) * 100).toFixed(1)}%`,
                  },
                ]}
                segmentDescription={(datum) => fmt(datum.value)}
                size="medium"
                hideFilter
                variant="donut"
                innerMetricDescription="total"
                innerMetricValue={fmt(pieData.reduce((a, b) => a + b.value, 0))}
                statusType={loading ? 'loading' : 'finished'}
              />
            ) : (
              <Box padding="l" textAlign="center" color="text-body-secondary">
                {loading ? <Spinner /> : 'No service data available'}
              </Box>
            )}
          </Container>
        </Grid>

        {/* ── Tier 3: Billing group detail table ── */}
        <Table
          header={
            <Header
              variant="h2"
              counter={transfer ? `(${transfer.transfers.length})` : undefined}
              description="Per-account P&L for the current billing period"
              actions={
                <Link
                  onFollow={(e) => {
                    e.preventDefault();
                    navigate({ to: '/partner-dashboard' });
                  }}
                  href="/partner-dashboard"
                >
                  View full analysis →
                </Link>
              }
            >
              Billing group margin
            </Header>
          }
          loading={transferLoading}
          loadingText="Loading billing data..."
          items={transfer?.transfers ?? []}
          sortingDisabled
          variant="container"
          stripedRows
          empty={
            <Box textAlign="center" padding="l" color="text-body-secondary">
              <SpaceBetween size="s">
                <b>No billing transfers found</b>
                <Box>
                  Configure billing transfers in the AWS console to see margin
                  analysis here.
                </Box>
              </SpaceBetween>
            </Box>
          }
          columnDefinitions={[
            {
              id: 'name',
              header: 'Billing group',
              cell: (item) => (
                <Box fontWeight="bold">{item.billSourceName}</Box>
              ),
              width: 220,
            },
            {
              id: 'account',
              header: 'Account',
              cell: (item) => (
                <Box variant="code" fontSize="body-s">
                  {item.billSourceAccount}
                </Box>
              ),
              width: 140,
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
              width: 110,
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
                    color={m >= 0 ? 'text-status-success' : 'text-status-error'}
                  >
                    {fmt(item.margin)}
                  </Box>
                );
              },
              width: 130,
            },
            {
              id: 'marginPct',
              header: <Box textAlign="right">Margin %</Box>,
              cell: (item) => {
                const cost = parseFloat(item.myViewCost);
                const m = parseFloat(item.margin);
                const pct = cost > 0 ? ((m / cost) * 100).toFixed(1) : '0.0';
                return (
                  <Box
                    textAlign="right"
                    color={m >= 0 ? 'text-status-success' : 'text-status-error'}
                  >
                    {pct}%
                  </Box>
                );
              },
              width: 100,
            },
          ]}
          footer={
            transfer && transfer.transfers.length > 0 ? (
              <Box textAlign="right" padding={{ right: 'l' }}>
                <SpaceBetween direction="horizontal" size="xl">
                  <Box color="text-body-secondary">
                    <b>Total AWS cost:</b> {fmt(transfer.totalMyView)}
                  </Box>
                  <Box color="text-body-secondary">
                    <b>Total pro forma:</b> {fmt(transfer.totalShowback)}
                  </Box>
                  <Box
                    fontWeight="heavy"
                    color={
                      parseFloat(transfer.totalMargin) >= 0
                        ? 'text-status-success'
                        : 'text-status-error'
                    }
                  >
                    Total margin: {fmt(transfer.totalMargin)}
                  </Box>
                </SpaceBetween>
              </Box>
            ) : undefined
          }
        />
      </SpaceBetween>
    </ContentLayout>
  );
}
