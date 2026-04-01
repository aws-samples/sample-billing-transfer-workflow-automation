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
  Badge,
} from '@cloudscape-design/components';
import { createFileRoute } from '@tanstack/react-router';
import { useBillingApiClient } from '../hooks/useBillingApiClient';
import type { DashboardData } from '../generated/billing-api/types.gen';

export const Route = createFileRoute('/')({
  component: HomePage,
});

interface TransferSummary {
  totalMyView: string;
  totalShowback: string;
  totalMargin: string;
  transfers: { billSourceName: string; status: string }[];
}

function KPI({
  title,
  value,
  subtitle,
  loading,
  trend,
}: {
  title: string;
  value: string;
  subtitle?: string;
  loading: boolean;
  trend?: 'positive' | 'negative' | 'neutral';
}) {
  return (
    <Container>
      <SpaceBetween size="xxs">
        <Box variant="small" color="text-body-secondary">
          {title}
        </Box>
        <Box variant="h1" fontSize="display-l" fontWeight="bold">
          {loading ? <Spinner size="normal" /> : value}
        </Box>
        {subtitle && (
          <Box variant="small">
            {trend === 'positive' && (
              <StatusIndicator type="success">{subtitle}</StatusIndicator>
            )}
            {trend === 'negative' && (
              <StatusIndicator type="error">{subtitle}</StatusIndicator>
            )}
            {(!trend || trend === 'neutral') && (
              <Box color="text-body-secondary">{subtitle}</Box>
            )}
          </Box>
        )}
      </SpaceBetween>
    </Container>
  );
}

function HomePage() {
  const client = useBillingApiClient();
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
            transfers: (json.transfers ?? []).map((t: any) => ({
              billSourceName: t.bill_source_name,
              status: t.status,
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

  const pieData =
    data?.serviceCosts?.map((s) => ({
      title: s.service,
      value: parseFloat(s.amount),
    })) ?? [];

  const activeTransfers =
    transfer?.transfers.filter((t) => t.status === 'ACTIVE').length ?? 0;

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description="Consolidated billing overview across your partner organization"
        >
          Dashboard
        </Header>
      }
    >
      <SpaceBetween size="l">
        {/* Executive KPIs */}
        <ColumnLayout columns={4} variant="text-grid">
          <KPI
            title="Current Month Spend"
            value={
              data
                ? `$${parseFloat(data.totalCurrentMonth).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                : '-'
            }
            subtitle={
              data?.monthlyCosts?.length
                ? data.monthlyCosts[data.monthlyCosts.length - 1]?.period
                : undefined
            }
            loading={loading}
          />
          <KPI
            title="Pro Forma Revenue"
            value={
              transfer
                ? `$${parseFloat(transfer.totalShowback).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                : '-'
            }
            subtitle="Billed to downstream accounts"
            loading={transferLoading}
          />
          <KPI
            title="Margin"
            value={
              transfer
                ? `$${parseFloat(transfer.totalMargin).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                : '-'
            }
            subtitle={
              transfer && parseFloat(transfer.totalMargin) >= 0
                ? 'Positive margin'
                : 'Negative margin'
            }
            loading={transferLoading}
            trend={
              transfer
                ? parseFloat(transfer.totalMargin) >= 0
                  ? 'positive'
                  : 'negative'
                : undefined
            }
          />
          <KPI
            title="Active Transfers"
            value={transferLoading ? '-' : String(activeTransfers)}
            subtitle={`${data?.accountCount ?? 0} linked accounts`}
            loading={transferLoading}
          />
        </ColumnLayout>

        {/* Active Billing Groups */}
        {transfer && transfer.transfers.length > 0 && (
          <ColumnLayout columns={transfer.transfers.length}>
            {transfer.transfers.map((t) => (
              <Container key={t.billSourceName}>
                <SpaceBetween size="xxs">
                  <Box variant="small" color="text-body-secondary">
                    Billing Group
                  </Box>
                  <Box fontWeight="bold" fontSize="heading-m">
                    {t.billSourceName}
                  </Box>
                  <Badge
                    color={t.status === 'ACTIVE' ? 'green' : 'grey'}
                  >
                    {t.status}
                  </Badge>
                </SpaceBetween>
              </Container>
            ))}
          </ColumnLayout>
        )}

        {/* Charts */}
        <Grid gridDefinition={[{ colspan: 7 }, { colspan: 5 }]}>
          <Container header={<Header variant="h2">Monthly Cost Trend</Header>}>
            {data?.monthlyCosts && data.monthlyCosts.length > 0 ? (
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
                height={280}
                hideFilter
                hideLegend
              />
            ) : (
              <Box padding="l" textAlign="center" color="text-body-secondary">
                {loading ? <Spinner /> : 'No cost data available'}
              </Box>
            )}
          </Container>

          <Container header={<Header variant="h2">Spend by Service</Header>}>
            {pieData.length > 0 ? (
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
                size="medium"
                hideFilter
                hideLegend={pieData.length > 6}
              />
            ) : (
              <Box padding="l" textAlign="center" color="text-body-secondary">
                {loading ? <Spinner /> : 'No service data available'}
              </Box>
            )}
          </Container>
        </Grid>
      </SpaceBetween>
    </ContentLayout>
  );
}
