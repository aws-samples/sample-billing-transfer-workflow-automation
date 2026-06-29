import { useEffect, useState, useCallback } from 'react';
import {
  ContentLayout,
  Header,
  SpaceBetween,
  Container,
  Box,
  Table,
  StatusIndicator,
  Alert,
  ColumnLayout,
  Button,
  Flashbar,
  ProgressBar,
  ExpandableSection,
  FormField,
  Input,
  KeyValuePairs,
  Tabs,
  Link,
} from '@cloudscape-design/components';
import { createFileRoute } from '@tanstack/react-router';
import { useApiFetch } from '../hooks/useApiFetch';

// Types
interface Finding {
  category: string;
  classification: string;
  amount: string;
  perAccount: Record<string, string>;
  perService: { service: string; amount: string }[] | null;
  supportModel: string | null;
  existingCli: {
    name: string;
    amount: string;
    type: string;
    status: string;
  } | null;
  suggestedAction: string;
}
interface CliCoverage {
  name: string;
  amount: string;
  chargeType: string;
  status: string;
  matchedFinding: string | null;
}
interface BillingGroupGap {
  billingGroupName: string;
  billingGroupArn: string;
  primaryAccountId: string;
  accounts: string[];
  myViewTotal: string;
  showbackTotal: string;
  delta: string;
  margin: string;
  findings: Finding[];
  cliCoverage: CliCoverage[];
  suggestedClis: any[];
  serviceBreakdown: { recordType: string; service: string; amount: string }[];
  accountBreakdown: { accountId: string; recordType: string; amount: string }[];
  status: string;
}

// Fix panel: per RECORD_TYPE row with pass-through config
interface PassThroughRow {
  recordType: string;
  amount: number;
  passThrough: number;
  services: { service: string; amount: number; passThrough: number }[];
  expanded: boolean;
}

function GapAnalysisPage() {
  const { apiFetch } = useApiFetch();
  const [data, setData] = useState<{
    billingGroups: BillingGroupGap[];
    totalUncovered: string;
    totalDetectedCredits: string;
    period: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [flashItems, setFlashItems] = useState<any[]>([]);
  const [selectedItems, setSelectedItems] = useState<BillingGroupGap[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [commissionRate, setCommissionRate] = useState({
    label: '10%',
    value: '10',
  });
  const [applyingCommission, setApplyingCommission] = useState(false);

  // Fix panel state
  const [fixVisible, setFixVisible] = useState(false);
  const [fixGroups, setFixGroups] = useState<BillingGroupGap[]>([]);
  const [fixConfig, setFixConfig] = useState<Record<string, PassThroughRow[]>>(
    {},
  );

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiFetch(
        `/gap-analysis${demoMode ? '?demo=true' : ''}`,
      );
      const raw = await resp.json();
      setData({
        totalUncovered: raw.total_uncovered,
        totalDetectedCredits: raw.total_detected_credits || '0.00',
        period: raw.period || '',
        billingGroups: (raw.billing_groups || []).map((bg: any) => ({
          billingGroupName: bg.billing_group_name,
          billingGroupArn: bg.billing_group_arn,
          primaryAccountId: bg.primary_account_id,
          accounts: bg.accounts || [],
          myViewTotal: bg.my_view_total,
          showbackTotal: bg.showback_total,
          delta: bg.delta,
          margin: bg.margin,
          findings: (bg.findings || []).map((f: any) => ({
            category: f.category,
            classification: f.classification,
            amount: f.amount,
            perAccount: f.per_account || {},
            perService: f.per_service || null,
            supportModel: f.support_model,
            existingCli: f.existing_cli,
            suggestedAction: f.suggested_action,
          })),
          cliCoverage: (bg.cli_coverage || []).map((c: any) => ({
            name: c.name,
            amount: c.amount,
            chargeType: c.charge_type,
            status: c.status,
            matchedFinding: c.matched_finding,
          })),
          suggestedClis: bg.suggested_clis || [],
          serviceBreakdown: (bg.service_breakdown || []).map((s: any) => ({
            recordType: s.record_type,
            service: s.service,
            amount: s.amount,
          })),
          accountBreakdown: (bg.account_breakdown || []).map((a: any) => ({
            accountId: a.account_id,
            recordType: a.record_type,
            amount: a.amount,
          })),
          status: bg.status,
        })),
      });
      setSelectedItems([]);
    } catch (e) {
      console.error('Failed to load gap analysis', e);
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const bgAll = data?.billingGroups ?? [];
  const bgActionNeeded = bgAll.filter((bg) => bg.status === 'action_needed');
  const bgCovered = bgAll.filter((bg) => bg.status === 'covered');
  const totalUncovered = parseFloat(data?.totalUncovered ?? '0');
  const totalCredits = parseFloat(data?.totalDetectedCredits ?? '0');
  const coveragePercent =
    bgAll.length > 0
      ? Math.round((bgCovered.length / bgAll.length) * 100)
      : 100;

  // Open fix panel — build RECORD_TYPE table from serviceBreakdown
  const openFix = (groups: BillingGroupGap[]) => {
    setFixGroups(groups);
    const config: Record<string, PassThroughRow[]> = {};
    for (const bg of groups) {
      const byType: Record<
        string,
        {
          total: number;
          services: { service: string; amount: number; passThrough: number }[];
        }
      > = {};
      for (const s of bg.serviceBreakdown) {
        const amt = parseFloat(s.amount);
        if (!byType[s.recordType])
          byType[s.recordType] = { total: 0, services: [] };
        byType[s.recordType].total += amt;
        byType[s.recordType].services.push({
          service: s.service,
          amount: amt,
          passThrough: 100,
        });
      }
      // Add findings not in serviceBreakdown (demo mode)
      for (const f of bg.findings) {
        if (!byType[f.category]) {
          byType[f.category] = {
            total: Math.abs(parseFloat(f.amount)),
            services: (f.perService || []).map((s) => ({
              service: s.service,
              amount: parseFloat(s.amount),
              passThrough: 100,
            })),
          };
          if (byType[f.category].services.length === 0)
            byType[f.category].services.push({
              service: f.category,
              amount: Math.abs(parseFloat(f.amount)),
              passThrough: 100,
            });
        }
      }
      config[bg.billingGroupName] = Object.entries(byType).map(([rt, v]) => ({
        recordType: rt,
        amount: v.total,
        passThrough: rt === 'Usage' ? 0 : 100,
        services: v.services.map((s) => ({
          ...s,
          passThrough: rt === 'Usage' ? 0 : 100,
        })),
        expanded: false,
      }));
    }
    setFixConfig(config);
    setFixVisible(true);
  };

  // Update pass-through % at RECORD_TYPE level (cascades to services)
  const updateRowPassThrough = (
    bgName: string,
    recordType: string,
    value: number,
  ) => {
    setFixConfig((prev) => ({
      ...prev,
      [bgName]: (prev[bgName] || []).map((r) =>
        r.recordType === recordType
          ? {
              ...r,
              passThrough: value,
              services: r.services.map((s) => ({ ...s, passThrough: value })),
            }
          : r,
      ),
    }));
  };

  // Update pass-through % at service level
  const updateServicePassThrough = (
    bgName: string,
    recordType: string,
    service: string,
    value: number,
  ) => {
    setFixConfig((prev) => ({
      ...prev,
      [bgName]: (prev[bgName] || []).map((r) =>
        r.recordType === recordType
          ? {
              ...r,
              services: r.services.map((s) =>
                s.service === service ? { ...s, passThrough: value } : s,
              ),
            }
          : r,
      ),
    }));
  };

  // Toggle expand
  const toggleExpand = (bgName: string, recordType: string) => {
    setFixConfig((prev) => ({
      ...prev,
      [bgName]: (prev[bgName] || []).map((r) =>
        r.recordType === recordType ? { ...r, expanded: !r.expanded } : r,
      ),
    }));
  };

  // Create now — creates flat CLIs immediately
  const handleCreateNow = async () => {
    const clis: any[] = [];
    for (const bg of fixGroups) {
      for (const row of fixConfig[bg.billingGroupName] || []) {
        for (const svc of row.services) {
          if (svc.passThrough === 0) continue;
          const amount = (svc.amount * svc.passThrough) / 100;
          if (Math.abs(amount) < 0.01) continue;
          clis.push({
            name: `${row.recordType}-${svc.service.replace(/\s+/g, '')}-${bg.billingGroupName}`.slice(
              0,
              128,
            ),
            description: `${row.recordType} pass-through for ${svc.service}`,
            billing_group_arn: bg.billingGroupArn,
            charge_type: amount < 0 ? 'CREDIT' : 'FEE',
            flat_amount: amount,
            recurring: false,
          });
        }
      }
    }
    if (clis.length === 0) return;
    setApplying(true);
    try {
      const resp = await apiFetch('/gap-analysis/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clis }),
      });
      const result = await resp.json();
      setFlashItems([
        {
          type: result.failed?.length ? 'warning' : 'success',
          content: result.message,
          dismissible: true,
          onDismiss: () => setFlashItems([]),
          id: Date.now().toString(),
        },
      ]);
      setFixVisible(false);
      fetchData();
    } catch (e: any) {
      setFlashItems([
        {
          type: 'error',
          content: `Failed: ${e.message}`,
          dismissible: true,
          onDismiss: () => setFlashItems([]),
          id: Date.now().toString(),
        },
      ]);
    } finally {
      setApplying(false);
    }
  };

  // Save & schedule — saves config for nightly job
  const handleSaveSchedule = async () => {
    const configs = fixGroups.map((bg) => ({
      billing_group_arn: bg.billingGroupArn,
      billing_group_name: bg.billingGroupName,
      primary_account_id: bg.primaryAccountId,
      pass_through: (fixConfig[bg.billingGroupName] || [])
        .filter((r) => r.passThrough > 0)
        .map((r) => ({
          record_type: r.recordType,
          pass_through_pct: r.passThrough,
          services: r.services
            .filter((s) => s.passThrough > 0)
            .map((s) => ({
              service: s.service,
              pass_through_pct: s.passThrough,
            })),
        })),
    }));
    setApplying(true);
    try {
      const resp = await apiFetch('/gap-analysis/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configs }),
      });
      const result = await resp.json();
      setFlashItems([
        {
          type: 'success',
          content:
            result.message ||
            'Configuration saved. Nightly job will create CLIs automatically.',
          dismissible: true,
          onDismiss: () => setFlashItems([]),
          id: Date.now().toString(),
        },
      ]);
      setFixVisible(false);
    } catch (e: any) {
      setFlashItems([
        {
          type: 'error',
          content: `Failed: ${e.message}`,
          dismissible: true,
          onDismiss: () => setFlashItems([]),
          id: Date.now().toString(),
        },
      ]);
    } finally {
      setApplying(false);
    }
  };

  // Helpers
  const statusInd = (s: string) =>
    ({
      covered: <StatusIndicator type="success">Covered</StatusIndicator>,
      action_needed: (
        <StatusIndicator type="warning">Action needed</StatusIndicator>
      ),
      configure: <StatusIndicator type="info">Configure</StatusIndicator>,
    })[s] || <StatusIndicator type="stopped">No data</StatusIndicator>;
  const ceLink = (id: string) =>
    `https://us-east-1.console.aws.amazon.com/cost-management/home#/cost-explorer?filter=%5B%7B%22dimension%22%3A%22LinkedAccount%22%2C%22values%22%3A%5B%22${id}%22%5D%7D%5D`;

  const columnDefs: any[] = [
    {
      id: 'name',
      header: 'Customer',
      cell: (bg: BillingGroupGap) => (
        <Box fontWeight="bold">{bg.billingGroupName}</Box>
      ),
      width: 180,
    },
    {
      id: 'account',
      header: 'Source Account',
      cell: (bg: BillingGroupGap) => (
        <Link href={ceLink(bg.primaryAccountId)} external>
          <span style={{ fontFamily: 'monospace' }}>{bg.primaryAccountId}</span>
        </Link>
      ),
      width: 150,
    },
    {
      id: 'myView',
      header: <Box textAlign="right">My View</Box>,
      cell: (bg: BillingGroupGap) => (
        <Box textAlign="right">${bg.myViewTotal}</Box>
      ),
      width: 90,
    },
    {
      id: 'showback',
      header: <Box textAlign="right">Pro Forma</Box>,
      cell: (bg: BillingGroupGap) => (
        <Box textAlign="right">${bg.showbackTotal}</Box>
      ),
      width: 90,
    },
    {
      id: 'delta',
      header: <Box textAlign="right">Delta</Box>,
      cell: (bg: BillingGroupGap) => (
        <Box
          textAlign="right"
          color={
            parseFloat(bg.delta) > 0
              ? 'text-status-error'
              : 'text-status-success'
          }
        >
          ${bg.delta}
        </Box>
      ),
      width: 80,
    },
    {
      id: 'margin',
      header: <Box textAlign="right">Margin</Box>,
      cell: (bg: BillingGroupGap) => (
        <Box
          textAlign="right"
          fontWeight="bold"
          color={
            parseFloat(bg.margin) >= 0
              ? 'text-status-success'
              : 'text-status-error'
          }
        >
          ${bg.margin}
        </Box>
      ),
      width: 80,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (bg: BillingGroupGap) => statusInd(bg.status),
      width: 130,
    },
    {
      id: 'services',
      header: 'Services',
      cell: (bg: BillingGroupGap) => {
        if (bg.serviceBreakdown.length === 0 && bg.cliCoverage.length === 0)
          return (
            <Box color="text-status-inactive" fontSize="body-s">
              —
            </Box>
          );
        const sorted = [...bg.serviceBreakdown].sort(
          (a, b) =>
            Math.abs(parseFloat(b.amount)) - Math.abs(parseFloat(a.amount)),
        );
        const top3 = sorted.slice(0, 3);
        const remaining = sorted.length - 3;
        return (
          <Box fontSize="body-s">
            {bg.cliCoverage.length > 0 && (
              <Box color="text-status-inactive" margin={{ bottom: 'xxs' }}>
                {bg.cliCoverage.map((c, i) => (
                  <span key={i}>
                    {i > 0 && ' · '}
                    {c.name.replace(/-bg-\d+/g, '')} ${c.amount}
                  </span>
                ))}
              </Box>
            )}
            {top3.map((s, i) => (
              <span key={i}>
                {i > 0 && ' · '}
                {s.service.replace('Amazon ', '').replace('AWS ', '')} $
                {s.amount}
              </span>
            ))}
            {remaining > 0 && (
              <span>
                {' '}
                ·{' '}
                <Button variant="inline-link" onClick={() => openFix([bg])}>
                  +{remaining} more
                </Button>
              </span>
            )}
          </Box>
        );
      },
    },
    {
      id: 'action',
      header: '',
      width: 70,
      cell: (bg: BillingGroupGap) =>
        bg.serviceBreakdown.length > 0 || bg.suggestedClis.length > 0 ? (
          <Button
            variant="icon"
            iconName="edit"
            ariaLabel="Configure"
            onClick={() => openFix([bg])}
          />
        ) : null,
    },
  ];

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={`Compares My View (BILLING_TRANSFER) vs Showback (Pro Forma) per customer${data?.period ? ` — ${data.period}` : ''}`}
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant={demoMode ? 'primary' : 'normal'}
                onClick={() => setDemoMode(!demoMode)}
              >
                {demoMode ? 'Demo ON' : 'Demo'}
              </Button>
              <Button iconName="refresh" onClick={fetchData} loading={loading}>
                Refresh
              </Button>
            </SpaceBetween>
          }
        >
          Pro Forma Gap Analysis
        </Header>
      }
    >
      <SpaceBetween size="l">
        <Flashbar items={flashItems} />

        <Container>
          <ColumnLayout columns={4} variant="text-grid">
            <KeyValuePairs
              items={[
                {
                  label: 'Customers',
                  value: (
                    <Box variant="h1" fontSize="display-l" fontWeight="bold">
                      {bgAll.length}
                    </Box>
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Coverage',
                  value: (
                    <ProgressBar
                      value={coveragePercent}
                      status={
                        coveragePercent === 100 ? 'success' : 'in-progress'
                      }
                      additionalInfo={`${bgCovered.length} of ${bgAll.length} covered`}
                    />
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Actionable',
                  value: (
                    <Box
                      variant="h1"
                      fontSize="display-l"
                      fontWeight="bold"
                      color={
                        totalUncovered > 0
                          ? 'text-status-error'
                          : 'text-status-success'
                      }
                    >
                      ${totalUncovered.toFixed(2)}
                    </Box>
                  ),
                },
              ]}
            />
            <KeyValuePairs
              items={[
                {
                  label: 'Detected credits',
                  value: (
                    <Box
                      variant="h1"
                      fontSize="display-l"
                      fontWeight="bold"
                      color="text-status-info"
                    >
                      ${totalCredits.toFixed(2)}
                    </Box>
                  ),
                },
              ]}
            />
          </ColumnLayout>
        </Container>

        <ExpandableSection
          headerText="What is Pro Forma Gap Analysis?"
          defaultExpanded={bgAll.length === 0}
        >
          <Box variant="p" color="text-body-secondary">
            AWS Billing Conductor excludes support, credits, refunds, tax, and
            discounts from the customer's Pro Forma view. This page detects
            those using Cost Explorer (RECORD_TYPE dimension) and lets you
            configure pass-through via Custom Line Items.
          </Box>
        </ExpandableSection>

        <Tabs
          tabs={[
            {
              id: 'overview',
              label: `Overview (${bgAll.length})`,
              content: (
                <SpaceBetween size="m">
                  <Table
                    header={
                      <Header
                        counter={`(${bgAll.length})`}
                        actions={
                          <SpaceBetween direction="horizontal" size="xs">
                            <Button
                              disabled={selectedItems.length === 0}
                              onClick={() => openFix(selectedItems)}
                            >
                              Configure selected
                            </Button>
                            <Button
                              variant="primary"
                              disabled={bgActionNeeded.length === 0}
                              onClick={() => openFix(bgActionNeeded)}
                            >
                              Configure all ({bgActionNeeded.length})
                            </Button>
                          </SpaceBetween>
                        }
                      >
                        All Customers
                      </Header>
                    }
                    loading={loading}
                    loadingText="Querying billing views..."
                    items={bgAll}
                    selectionType="multi"
                    selectedItems={selectedItems}
                    onSelectionChange={({ detail }) =>
                      setSelectedItems(detail.selectedItems)
                    }
                    trackBy="billingGroupName"
                    empty={
                      <Box textAlign="center" padding="l">
                        <b>No billing transfer customers found</b>
                      </Box>
                    }
                    stripedRows
                    columnDefinitions={columnDefs}
                  />
                </SpaceBetween>
              ),
            },
            {
              id: 'action-needed',
              label: `Action Needed (${bgActionNeeded.length})`,
              content:
                bgActionNeeded.length === 0 ? (
                  <Box textAlign="center" padding="xl">
                    <StatusIndicator type="success">
                      All customers are fully covered
                    </StatusIndicator>
                  </Box>
                ) : (
                  <Table
                    header={
                      <Header
                        counter={`(${bgActionNeeded.length})`}
                        actions={
                          <Button
                            variant="primary"
                            onClick={() => openFix(bgActionNeeded)}
                          >
                            Configure all
                          </Button>
                        }
                      >
                        Requires Attention
                      </Header>
                    }
                    items={bgActionNeeded}
                    trackBy="billingGroupName"
                    stripedRows
                    columnDefinitions={columnDefs}
                  />
                ),
            },
            {
              id: 'commission',
              label: 'Commission',
              content: (
                <Container
                  header={
                    <Header
                      variant="h2"
                      description="Creates a recurring percentage-based FEE CLI."
                    >
                      Reseller Commission
                    </Header>
                  }
                >
                  <ColumnLayout columns={3}>
                    <FormField label="Rate (%)">
                      <SpaceBetween size="xs">
                        <Input
                          type="number"
                          value={commissionRate.value}
                          onChange={({ detail }) =>
                            setCommissionRate({
                              label: `${detail.value}%`,
                              value: detail.value,
                            })
                          }
                        />
                        <SpaceBetween direction="horizontal" size="xxs">
                          {['5', '10', '15', '20'].map((v) => (
                            <Button
                              key={v}
                              variant={
                                commissionRate.value === v
                                  ? 'primary'
                                  : 'normal'
                              }
                              onClick={() =>
                                setCommissionRate({ label: `${v}%`, value: v })
                              }
                            >
                              {v}%
                            </Button>
                          ))}
                        </SpaceBetween>
                      </SpaceBetween>
                    </FormField>
                    <FormField label="Selected">
                      {selectedItems.length > 0
                        ? selectedItems
                            .map((bg) => bg.billingGroupName)
                            .join(', ')
                        : 'Select from Overview'}
                    </FormField>
                    <FormField label="&nbsp;">
                      <Button
                        variant="primary"
                        loading={applyingCommission}
                        disabled={selectedItems.length === 0}
                        onClick={async () => {
                          setApplyingCommission(true);
                          try {
                            const r = await (
                              await apiFetch('/commission/apply', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(
                                  selectedItems.map((bg) => ({
                                    billing_group_arn: bg.billingGroupArn,
                                    billing_group_name: bg.billingGroupName,
                                    percentage: parseFloat(
                                      commissionRate.value,
                                    ),
                                  })),
                                ),
                              })
                            ).json();
                            setFlashItems([
                              {
                                type: r.failed?.length ? 'warning' : 'success',
                                content: r.message,
                                dismissible: true,
                                onDismiss: () => setFlashItems([]),
                                id: Date.now().toString(),
                              },
                            ]);
                          } catch (e: any) {
                            setFlashItems([
                              {
                                type: 'error',
                                content: e.message,
                                dismissible: true,
                                onDismiss: () => setFlashItems([]),
                                id: Date.now().toString(),
                              },
                            ]);
                          } finally {
                            setApplyingCommission(false);
                          }
                        }}
                      >
                        Apply {commissionRate.value}%
                      </Button>
                    </FormField>
                  </ColumnLayout>
                </Container>
              ),
            },
          ]}
        />

        {/* Fix Panel — RECORD_TYPE table with pass-through config */}
        {fixVisible && (
          <Container
            header={
              <Header
                variant="h2"
                description="Configure pass-through per charge type. Creates flat Custom Line Items in Billing Conductor."
                actions={
                  <SpaceBetween direction="horizontal" size="xs">
                    <Button variant="link" onClick={() => setFixVisible(false)}>
                      Cancel
                    </Button>
                    <Button onClick={handleSaveSchedule} loading={applying}>
                      Save &amp; schedule
                    </Button>
                    <Button
                      variant="primary"
                      onClick={handleCreateNow}
                      loading={applying}
                    >
                      Create now
                    </Button>
                  </SpaceBetween>
                }
              >
                Apply Fixes
              </Header>
            }
          >
            <SpaceBetween size="l">
              <Alert type="info">
                <strong>Create now</strong> — creates flat CLIs immediately for
                the current billing period. <strong>Save &amp; schedule</strong>{' '}
                — saves this configuration and a nightly job will recreate CLIs
                with the latest amounts each day.
              </Alert>

              {fixGroups.map((bg) => {
                const rows = fixConfig[bg.billingGroupName] || [];
                return (
                  <Container
                    key={bg.billingGroupName}
                    header={
                      <Header
                        variant="h3"
                        description={`Account: ${bg.primaryAccountId}`}
                      >
                        {bg.billingGroupName}
                      </Header>
                    }
                  >
                    <SpaceBetween size="s">
                      <Table
                        variant="embedded"
                        items={rows}
                        columnDefinitions={[
                          {
                            id: 'type',
                            header: 'RECORD_TYPE',
                            cell: (r: PassThroughRow) => (
                              <Box fontWeight="bold">{r.recordType}</Box>
                            ),
                            width: 180,
                          },
                          {
                            id: 'amount',
                            header: 'Amount',
                            cell: (r: PassThroughRow) => (
                              <Box
                                color={
                                  r.amount < 0 ? 'text-status-error' : undefined
                                }
                              >
                                ${r.amount.toFixed(2)}
                              </Box>
                            ),
                            width: 120,
                          },
                          {
                            id: 'pct',
                            header: 'Pass-through (%)',
                            cell: (r: PassThroughRow) => (
                              <Input
                                type="number"
                                value={String(r.passThrough)}
                                onChange={({ detail }) =>
                                  updateRowPassThrough(
                                    bg.billingGroupName,
                                    r.recordType,
                                    parseInt(detail.value) || 0,
                                  )
                                }
                              />
                            ),
                            width: 130,
                          },
                          {
                            id: 'modified',
                            header: 'CLI Amount',
                            cell: (r: PassThroughRow) => {
                              const v = (r.amount * r.passThrough) / 100;
                              return (
                                <Box
                                  fontWeight="bold"
                                  color={
                                    r.passThrough === 0
                                      ? 'text-status-inactive'
                                      : v < 0
                                        ? 'text-status-error'
                                        : undefined
                                  }
                                >
                                  {r.passThrough === 0
                                    ? 'Absorbed'
                                    : `$${v.toFixed(2)}`}
                                </Box>
                              );
                            },
                            width: 120,
                          },
                          {
                            id: 'expand',
                            header: '',
                            width: 50,
                            cell: (r: PassThroughRow) =>
                              r.services.length > 0 ? (
                                <Button
                                  variant="icon"
                                  iconName={
                                    r.expanded ? 'angle-down' : 'angle-right'
                                  }
                                  ariaLabel="Expand"
                                  onClick={() =>
                                    toggleExpand(
                                      bg.billingGroupName,
                                      r.recordType,
                                    )
                                  }
                                />
                              ) : null,
                          },
                        ]}
                      />
                      {/* Expanded service breakdown */}
                      {rows
                        .filter((r) => r.expanded)
                        .map((r) => (
                          <Container
                            key={r.recordType}
                            header={
                              <Header variant="h3">
                                {r.recordType} — Service Breakdown
                              </Header>
                            }
                          >
                            <Table
                              variant="embedded"
                              items={r.services}
                              columnDefinitions={[
                                {
                                  id: 'service',
                                  header: 'Service',
                                  cell: (s: any) => s.service,
                                  width: 250,
                                },
                                {
                                  id: 'cost',
                                  header: 'Amount',
                                  cell: (s: any) => (
                                    <Box
                                      color={
                                        s.amount < 0
                                          ? 'text-status-error'
                                          : undefined
                                      }
                                    >
                                      ${s.amount.toFixed(2)}
                                    </Box>
                                  ),
                                  width: 120,
                                },
                                {
                                  id: 'pct',
                                  header: 'Pass-through (%)',
                                  cell: (s: any) => (
                                    <Input
                                      type="number"
                                      value={String(s.passThrough)}
                                      onChange={({ detail }) =>
                                        updateServicePassThrough(
                                          bg.billingGroupName,
                                          r.recordType,
                                          s.service,
                                          parseInt(detail.value) || 0,
                                        )
                                      }
                                    />
                                  ),
                                  width: 130,
                                },
                                {
                                  id: 'modified',
                                  header: 'CLI Amount',
                                  cell: (s: any) => {
                                    const v = (s.amount * s.passThrough) / 100;
                                    return (
                                      <Box
                                        fontWeight="bold"
                                        color={
                                          s.passThrough === 0
                                            ? 'text-status-inactive'
                                            : v < 0
                                              ? 'text-status-error'
                                              : undefined
                                        }
                                      >
                                        {s.passThrough === 0
                                          ? 'Absorbed'
                                          : `$${v.toFixed(2)}`}
                                      </Box>
                                    );
                                  },
                                  width: 120,
                                },
                              ]}
                            />
                          </Container>
                        ))}
                    </SpaceBetween>
                  </Container>
                );
              })}
            </SpaceBetween>
          </Container>
        )}
      </SpaceBetween>
    </ContentLayout>
  );
}

export const Route = createFileRoute('/gap-analysis')({
  component: GapAnalysisPage,
});
