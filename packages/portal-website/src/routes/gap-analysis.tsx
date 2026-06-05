import { useEffect, useState, useCallback } from 'react';
import {
  ContentLayout,
  Header,
  SpaceBetween,
  Container,
  Box,
  Table,
  StatusIndicator,
  Badge,
  Alert,
  ColumnLayout,
  Button,
  Flashbar,
  ProgressBar,
  ExpandableSection,
  FormField,
  Input,
  Select,
  KeyValuePairs,
  Toggle,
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
interface SuggestedCli {
  name: string;
  description: string;
  billingGroupArn: string;
  chargeType: string;
  flatAmount: number;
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
  suggestedClis: SuggestedCli[];
  serviceBreakdown: { recordType: string; service: string; amount: string }[];
  accountBreakdown: { accountId: string; recordType: string; amount: string }[];
  status: string;
}

// Fix panel types
interface ModifierRow {
  recordType: string;
  serviceCount: number;
  amount: number;
  modifier: number;
}
interface FlatCliRow {
  name: string;
  description: string;
  billingGroupArn: string;
  billingGroupName: string;
  chargeType: string;
  amount: string;
  recurring: boolean;
  presentationService: string;
  computationRule: string;
}

const chargeTypeOptions = [
  { label: 'Fee (charge)', value: 'FEE' },
  { label: 'Credit', value: 'CREDIT' },
];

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
  const [fixMode, setFixMode] = useState<'hidden' | 'flat' | 'percentage'>(
    'hidden',
  );
  const [fixGroups, setFixGroups] = useState<BillingGroupGap[]>([]);
  const [flatClis, setFlatClis] = useState<FlatCliRow[]>([]);
  const [modifierData, setModifierData] = useState<
    Record<string, ModifierRow[]>
  >({}); // bgName -> rows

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
          suggestedClis: (bg.suggested_clis || []).map((c: any) => ({
            name: c.name,
            description: c.description,
            billingGroupArn: c.billing_group_arn,
            chargeType: c.charge_type,
            flatAmount: c.flat_amount,
          })),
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

  // Open fix panel in flat mode
  const openFlat = (groups: BillingGroupGap[]) => {
    setFixGroups(groups);
    setFlatClis(
      groups.flatMap((bg) =>
        bg.suggestedClis.map((c) => ({
          name: c.name,
          description: c.description,
          billingGroupArn: c.billingGroupArn,
          billingGroupName: bg.billingGroupName,
          chargeType: c.chargeType,
          amount: Math.abs(c.flatAmount).toFixed(2),
          recurring: false,
          presentationService: 'AWSBillingConductor',
          computationRule: 'standard',
        })),
      ),
    );
    setFixMode('flat');
  };

  // Open fix panel in percentage mode with RECORD_TYPE table
  const openPercentage = (groups: BillingGroupGap[]) => {
    setFixGroups(groups);
    const mData: Record<string, ModifierRow[]> = {};
    for (const bg of groups) {
      // Build rows from service breakdown grouped by recordType
      const byType: Record<string, { count: number; total: number }> = {};
      for (const s of bg.serviceBreakdown) {
        if (!byType[s.recordType])
          byType[s.recordType] = { count: 0, total: 0 };
        byType[s.recordType].count++;
        byType[s.recordType].total += parseFloat(s.amount);
      }
      // Also add findings that may not be in serviceBreakdown (demo mode)
      for (const f of bg.findings) {
        if (!byType[f.category]) {
          byType[f.category] = {
            count: f.perService?.length || 1,
            total: Math.abs(parseFloat(f.amount)),
          };
        }
      }
      mData[bg.billingGroupName] = Object.entries(byType).map(([rt, v]) => ({
        recordType: rt,
        serviceCount: v.count,
        amount: v.total,
        modifier: rt === 'Usage' ? 0 : 100,
      }));
    }
    setModifierData(mData);
    setFixMode('percentage');
  };

  const updateModifier = (
    bgName: string,
    recordType: string,
    value: number,
  ) => {
    setModifierData((prev) => ({
      ...prev,
      [bgName]: (prev[bgName] || []).map((r) =>
        r.recordType === recordType ? { ...r, modifier: value } : r,
      ),
    }));
  };

  // Submit flat CLIs
  const submitFlat = async () => {
    if (flatClis.length === 0) return;
    setApplying(true);
    try {
      const resp = await apiFetch(`/gap-analysis/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clis: flatClis.map((c) => ({
            name: c.name,
            description: c.description,
            billing_group_arn: c.billingGroupArn,
            charge_type: c.chargeType,
            flat_amount:
              c.chargeType === 'CREDIT'
                ? -Math.abs(parseFloat(c.amount))
                : Math.abs(parseFloat(c.amount)),
            recurring: c.recurring,
            presentation_service:
              c.presentationService !== 'AWSBillingConductor'
                ? c.presentationService
                : null,
            itemized: c.computationRule === 'itemized',
          })),
        }),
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
      setFixMode('hidden');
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

  // Submit percentage-based (creates flat CLIs with computed amounts)
  const submitPercentage = async () => {
    const clis: any[] = [];
    for (const bg of fixGroups) {
      const rows = modifierData[bg.billingGroupName] || [];
      for (const row of rows) {
        if (row.modifier === 0) continue; // skip absorbed items
        const computedAmount = (row.amount * row.modifier) / 100;
        if (Math.abs(computedAmount) < 0.01) continue;
        clis.push({
          name: `${row.recordType}-${bg.billingGroupName}`,
          description: `${row.recordType} pass-through (${row.modifier}%) for ${bg.billingGroupName}`,
          billing_group_arn: bg.billingGroupArn,
          charge_type: computedAmount < 0 ? 'CREDIT' : 'FEE',
          flat_amount: computedAmount,
          recurring: false,
        });
      }
    }
    if (clis.length === 0) return;
    setApplying(true);
    try {
      const resp = await apiFetch(`/gap-analysis/apply`, {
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
      setFixMode('hidden');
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

  // Helpers
  const classificationBadge = (c: string) =>
    ({
      actionable: <Badge color="red">Actionable</Badge>,
      detected: <Badge color="blue">Detected</Badge>,
      intentional: <Badge color="green">Intentional</Badge>,
      informational: <Badge color="grey">Info</Badge>,
    })[c] || <Badge>{c}</Badge>;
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
      id: 'findings',
      header: 'Findings',
      cell: (bg: BillingGroupGap) => {
        if (
          bg.findings.length === 0 &&
          bg.cliCoverage.length === 0 &&
          bg.serviceBreakdown.length === 0
        )
          return (
            <Box color="text-status-inactive" fontSize="body-s">
              —
            </Box>
          );
        return (
          <ExpandableSection
            headerText={`${bg.findings.length} finding(s), ${bg.cliCoverage.length} CLI(s)`}
            variant="footer"
          >
            <SpaceBetween size="xxs">
              {bg.findings.map((f, i) => (
                <Box key={i} fontSize="body-s">
                  {classificationBadge(f.classification)}{' '}
                  <strong>{f.category}</strong> $
                  {Math.abs(parseFloat(f.amount)).toFixed(2)}
                  {f.existingCli && (
                    <span> (CLI: ${f.existingCli.amount})</span>
                  )}
                  <Box
                    color="text-status-inactive"
                    fontSize="body-s"
                    margin={{ left: 'l' }}
                  >
                    Source: Cost Explorer (RECORD_TYPE: {f.category}) · Account:{' '}
                    {Object.keys(f.perAccount).join(', ')}
                  </Box>
                  {f.perService && f.perService.length > 0 && (
                    <Box margin={{ left: 'l', top: 'xxs' }}>
                      {f.perService.map((s, si) => (
                        <Box
                          key={si}
                          fontSize="body-s"
                          color="text-status-inactive"
                        >
                          └ {s.service}: ${s.amount}
                        </Box>
                      ))}
                    </Box>
                  )}
                </Box>
              ))}
              {bg.cliCoverage.map((c, i) => (
                <Box
                  key={`c${i}`}
                  fontSize="body-s"
                  color="text-status-inactive"
                >
                  CLI: {c.name} = ${c.amount} [{c.status}]
                </Box>
              ))}
              {bg.serviceBreakdown.length > 0 && (
                <ExpandableSection
                  headerText={`Service breakdown (${bg.serviceBreakdown.length})`}
                  variant="footer"
                >
                  {bg.serviceBreakdown.map((s, si) => (
                    <Box
                      key={si}
                      fontSize="body-s"
                      color="text-status-inactive"
                    >
                      {s.recordType} › {s.service}: ${s.amount}
                    </Box>
                  ))}
                </ExpandableSection>
              )}
              {bg.accountBreakdown.length > 1 && (
                <ExpandableSection
                  headerText={`Account breakdown (${new Set(bg.accountBreakdown.map((a) => a.accountId)).size} accounts)`}
                  variant="footer"
                >
                  {bg.accountBreakdown.map((a, ai) => (
                    <Box
                      key={ai}
                      fontSize="body-s"
                      color="text-status-inactive"
                    >
                      {a.accountId} › {a.recordType}: ${a.amount}
                    </Box>
                  ))}
                </ExpandableSection>
              )}
            </SpaceBetween>
          </ExpandableSection>
        );
      },
    },
    {
      id: 'action',
      header: '',
      width: 70,
      cell: (bg: BillingGroupGap) =>
        bg.suggestedClis.length > 0 || bg.serviceBreakdown.length > 0 ? (
          <Button
            variant="icon"
            iconName="edit"
            ariaLabel="Fix"
            onClick={() => openFlat([bg])}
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
            those using Cost Explorer (RECORD_TYPE dimension) and lets you pass
            them through via Custom Line Items.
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
                              onClick={() => {
                                openPercentage(selectedItems);
                              }}
                            >
                              Apply fixes
                            </Button>
                            <Button
                              variant="primary"
                              disabled={bgActionNeeded.length === 0}
                              onClick={() => openPercentage(bgActionNeeded)}
                            >
                              Apply all ({bgActionNeeded.length})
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
                            onClick={() => openPercentage(bgActionNeeded)}
                          >
                            Apply all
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
                              await apiFetch(`/commission/apply`, {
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

        {/* Inline Fix Panel */}
        {fixMode !== 'hidden' && (
          <Container
            header={
              <Header
                variant="h2"
                actions={
                  <SpaceBetween direction="horizontal" size="xs">
                    <Button variant="link" onClick={() => setFixMode('hidden')}>
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      loading={applying}
                      onClick={
                        fixMode === 'flat' ? submitFlat : submitPercentage
                      }
                    >
                      Create custom line item(s)
                    </Button>
                  </SpaceBetween>
                }
                description="Allocate costs and discounts by creating custom line items in Billing Conductor"
              >
                Apply Fixes
              </Header>
            }
          >
            <SpaceBetween size="l">
              {/* Mode selector - radio options like AWS Console */}
              <FormField label="Custom line item type">
                <SpaceBetween direction="horizontal" size="l">
                  <div
                    onClick={() => {
                      setFixMode('flat');
                      openFlat(fixGroups);
                    }}
                    style={{
                      cursor: 'pointer',
                      border:
                        fixMode === 'flat'
                          ? '2px solid #0972d3'
                          : '2px solid #e9ebed',
                      borderRadius: '8px',
                      minWidth: '300px',
                      padding: '12px',
                    }}
                  >
                    <SpaceBetween size="xxs">
                      <Box fontWeight={fixMode === 'flat' ? 'bold' : 'normal'}>
                        {fixMode === 'flat' ? '◉' : '○'} Flat charge
                      </Box>
                      <Box fontSize="body-s" color="text-status-inactive">
                        Specify a flat amount to credit or charge against the
                        billing group.
                      </Box>
                    </SpaceBetween>
                  </div>
                  <div
                    onClick={() => {
                      setFixMode('percentage');
                      openPercentage(fixGroups);
                    }}
                    style={{
                      cursor: 'pointer',
                      border:
                        fixMode === 'percentage'
                          ? '2px solid #0972d3'
                          : '2px solid #e9ebed',
                      borderRadius: '8px',
                      minWidth: '300px',
                      padding: '12px',
                    }}
                  >
                    <SpaceBetween size="xxs">
                      <Box
                        fontWeight={
                          fixMode === 'percentage' ? 'bold' : 'normal'
                        }
                      >
                        {fixMode === 'percentage' ? '◉' : '○'} Percentage charge
                      </Box>
                      <Box fontSize="body-s" color="text-status-inactive">
                        Configure modifier % per RECORD_TYPE. Creates flat CLIs
                        with computed amounts.
                      </Box>
                    </SpaceBetween>
                  </div>
                </SpaceBetween>
              </FormField>

              {/* Flat mode content */}
              {fixMode === 'flat' && (
                <SpaceBetween size="m">
                  <Alert type="info">
                    Enter exact amounts. These CLIs will appear in the
                    customer's Pro Forma view.
                  </Alert>
                  {flatClis.map((cli, idx) => (
                    <Container
                      key={idx}
                      header={
                        <Header variant="h3" description={cli.billingGroupName}>
                          {cli.name}
                        </Header>
                      }
                    >
                      <ColumnLayout columns={3}>
                        <FormField label="Name">
                          <Input
                            value={cli.name}
                            onChange={({ detail }) =>
                              setFlatClis((p) =>
                                p.map((c, i) =>
                                  i === idx ? { ...c, name: detail.value } : c,
                                ),
                              )
                            }
                          />
                        </FormField>
                        <FormField label="Type">
                          <Select
                            selectedOption={
                              chargeTypeOptions.find(
                                (o) => o.value === cli.chargeType,
                              ) || chargeTypeOptions[0]
                            }
                            onChange={({ detail }) =>
                              setFlatClis((p) =>
                                p.map((c, i) =>
                                  i === idx
                                    ? {
                                        ...c,
                                        chargeType:
                                          detail.selectedOption.value!,
                                      }
                                    : c,
                                ),
                              )
                            }
                            options={chargeTypeOptions}
                          />
                        </FormField>
                        <FormField label="Amount ($)">
                          <Input
                            type="number"
                            value={cli.amount}
                            onChange={({ detail }) =>
                              setFlatClis((p) =>
                                p.map((c, i) =>
                                  i === idx
                                    ? { ...c, amount: detail.value }
                                    : c,
                                ),
                              )
                            }
                          />
                        </FormField>
                      </ColumnLayout>
                      <Toggle
                        checked={cli.recurring}
                        onChange={({ detail }) =>
                          setFlatClis((p) =>
                            p.map((c, i) =>
                              i === idx
                                ? { ...c, recurring: detail.checked }
                                : c,
                            ),
                          )
                        }
                      >
                        {cli.recurring ? 'Recurring' : 'This month only'}
                      </Toggle>
                    </Container>
                  ))}
                  {flatClis.length === 0 && (
                    <Box textAlign="center" color="text-status-inactive">
                      No suggested CLIs. Switch to Percentage charge to
                      configure from RECORD_TYPE breakdown.
                    </Box>
                  )}
                </SpaceBetween>
              )}

              {/* Percentage mode content - RECORD_TYPE table */}
              {fixMode === 'percentage' && (
                <SpaceBetween size="l">
                  <Alert type="info">
                    Adjust the pass-through amount per charge type. A flat CLI
                    will be created with the modified amount. Set 100% to pass
                    the full amount, 0% to absorb (not pass to customer), or
                    above 100% to add markup.
                  </Alert>
                  {fixGroups.map((bg) => {
                    const rows = modifierData[bg.billingGroupName] || [];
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
                                cell: (r: ModifierRow) => (
                                  <Box fontWeight="bold">{r.recordType}</Box>
                                ),
                                width: 200,
                              },
                              {
                                id: 'amount',
                                header: 'Amount',
                                cell: (r: ModifierRow) => (
                                  <Box
                                    color={
                                      r.amount < 0
                                        ? 'text-status-error'
                                        : undefined
                                    }
                                  >
                                    ${r.amount.toFixed(2)}
                                  </Box>
                                ),
                                width: 120,
                              },
                              {
                                id: 'mod',
                                header: 'Modifier (%)',
                                cell: (r: ModifierRow) => (
                                  <Input
                                    type="number"
                                    value={String(r.modifier)}
                                    onChange={({ detail }) =>
                                      updateModifier(
                                        bg.billingGroupName,
                                        r.recordType,
                                        parseInt(detail.value) || 0,
                                      )
                                    }
                                  />
                                ),
                                width: 120,
                              },
                              {
                                id: 'result',
                                header: 'Modified Amount',
                                cell: (r: ModifierRow) => {
                                  const v = (r.amount * r.modifier) / 100;
                                  return (
                                    <Box
                                      fontWeight="bold"
                                      color={
                                        v < 0
                                          ? 'text-status-error'
                                          : r.modifier === 0
                                            ? 'text-status-inactive'
                                            : undefined
                                      }
                                    >
                                      {r.modifier === 0
                                        ? 'Absorbed'
                                        : `$${v.toFixed(2)}`}
                                    </Box>
                                  );
                                },
                                width: 140,
                              },
                            ]}
                          />
                        </SpaceBetween>
                      </Container>
                    );
                  })}
                  <Box float="right">
                    <SpaceBetween direction="horizontal" size="xs">
                      <Button
                        variant="link"
                        onClick={() => setFixMode('hidden')}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        loading={applying}
                        onClick={submitPercentage}
                      >
                        Create custom line item(s)
                      </Button>
                    </SpaceBetween>
                  </Box>
                </SpaceBetween>
              )}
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
