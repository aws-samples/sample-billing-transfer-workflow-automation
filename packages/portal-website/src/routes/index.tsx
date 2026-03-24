import { useEffect, useState } from 'react';
import {
  ContentLayout,
  Header,
  SpaceBetween,
  Container,
  Box,
  ColumnLayout,
  Link,
  Spinner,
  StatusIndicator,
  Table,
  BarChart,
  PieChart,
} from '@cloudscape-design/components';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useBillingApiClient } from '../hooks/useBillingApiClient';
import type { DashboardData } from '../generated/billing-api/types.gen';

export const Route = createFileRoute('/')({
  component: HomePage,
});

function MetricCard({
  title,
  value,
  subtitle,
  loading,
}: {
  title: string;
  value: string;
  subtitle?: string;
  loading: boolean;
}) {
  return (
    <Container>
      <Box fontSize="body-s" color="text-body-secondary">
        {title}
      </Box>
      <Box fontSize="heading-xl" fontWeight="bold" padding={{ top: 'xxs' }}>
        {loading ? <Spinner size="normal" /> : value}
      </Box>
      {subtitle && (
        <Box fontSize="body-s" color="text-body-secondary">
          {subtitle}
        </Box>
      )}
    </Container>
  );
}

function HomePage() {
  const navigate = useNavigate();
  const client = useBillingApiClient();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    return () => {
      cancelled = true;
    };
  }, [client]);

  const pieData =
    data?.serviceCosts?.map((s) => ({
      title: s.service,
      value: parseFloat(s.amount),
    })) ?? [];

  return (
    <ContentLayout
      header={
        <Header
          description="Real-time billing insights across your partner accounts"
          actions={
            <Link onFollow={() => navigate({ to: '/chat' })}>
              Open Billing Assistant →
            </Link>
          }
        >
          AWS Billing Partner Portal
        </Header>
      }
    >
      <SpaceBetween size="l">
        {error && <StatusIndicator type="error">{error}</StatusIndicator>}

        <ColumnLayout columns={3}>
          <MetricCard
            title="Current Month Spend"
            value={
              data
                ? `$${parseFloat(data.totalCurrentMonth).toLocaleString()}`
                : '-'
            }
            subtitle={
              data?.monthlyCosts?.length
                ? data.monthlyCosts[data.monthlyCosts.length - 1]?.period
                : undefined
            }
            loading={loading}
          />
          <MetricCard
            title="Billing Groups"
            value={data ? String(data.billingGroups.length) : '-'}
            subtitle="Active transfer billing groups"
            loading={loading}
          />
          <MetricCard
            title="Linked Accounts"
            value={data ? String(data.accountCount) : '-'}
            subtitle="Across all billing groups"
            loading={loading}
          />
        </ColumnLayout>

        <ColumnLayout columns={2}>
          {data?.monthlyCosts && data.monthlyCosts.length > 0 && (
            <Container
              header={<Header variant="h2">Monthly Cost Trend</Header>}
            >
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
                height={250}
                hideFilter
                hideLegend
              />
            </Container>
          )}

          {pieData.length > 0 && (
            <Container
              header={
                <Header variant="h2">Spend by Service (Current Month)</Header>
              }
            >
              <PieChart
                data={pieData}
                detailPopoverContent={(datum) => [
                  { key: 'Cost', value: `$${datum.value.toFixed(2)}` },
                  {
                    key: 'Share',
                    value: `${(
                      (datum.value / pieData.reduce((a, b) => a + b.value, 0)) *
                      100
                    ).toFixed(1)}%`,
                  },
                ]}
                segmentDescription={(datum) => `$${datum.value.toFixed(2)}`}
                size="medium"
                hideFilter
                hideLegend={pieData.length > 8}
              />
            </Container>
          )}
        </ColumnLayout>

        {data?.billingGroups && data.billingGroups.length > 0 && (
          <Table
            header={<Header variant="h2">Billing Groups</Header>}
            columnDefinitions={[
              {
                id: 'name',
                header: 'Name',
                cell: (item) => item.name,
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
              },
              {
                id: 'primaryAccount',
                header: 'Primary Account',
                cell: (item) => item.primaryAccountId,
              },
              {
                id: 'members',
                header: 'Members',
                cell: (item) => item.size,
              },
              {
                id: 'type',
                header: 'Type',
                cell: (item) =>
                  item.computationPreference || 'Transfer Billing',
              },
            ]}
            items={data.billingGroups}
            sortingDisabled
            variant="container"
          />
        )}
      </SpaceBetween>
    </ContentLayout>
  );
}
