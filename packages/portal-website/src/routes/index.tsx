import {
  ContentLayout,
  Header,
  SpaceBetween,
  Container,
  Box,
  ColumnLayout,
  Link,
} from '@cloudscape-design/components';
import { createFileRoute, useNavigate } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: RouteComponent,
});

function RouteComponent() {
  const navigate = useNavigate();

  return (
    <ContentLayout header={<Header>AWS Billing Partner Portal</Header>}>
      <SpaceBetween size="l">
        <Container header={<Header variant="h2">Welcome</Header>}>
          <Box>
            This portal helps AWS partners and downstream customers understand
            their billing, costs, credits, and optimize their AWS spend using
            AI-powered insights.
          </Box>
        </Container>

        <ColumnLayout columns={3}>
          <Container header={<Header variant="h3">Billing Assistant</Header>}>
            <SpaceBetween size="s">
              <Box>
                Chat with our AI assistant to analyze costs, review credits, and
                get optimization recommendations.
              </Box>
              <Link onFollow={() => navigate({ to: '/chat' })}>
                Open Chat →
              </Link>
            </SpaceBetween>
          </Container>

          <Container header={<Header variant="h3">Cost Management</Header>}>
            <SpaceBetween size="s">
              <Box>
                Analyze cost trends, budget status, anomalies, and get Savings
                Plans and Reserved Instance recommendations.
              </Box>
              <Link onFollow={() => navigate({ to: '/chat' })}>
                Ask about costs →
              </Link>
            </SpaceBetween>
          </Container>

          <Container header={<Header variant="h3">Transfer Billing</Header>}>
            <SpaceBetween size="s">
              <Box>
                Understand how billing transfers work, partner credits, and
                billing after credits for your organization.
              </Box>
              <Link onFollow={() => navigate({ to: '/chat' })}>
                Ask about transfer billing →
              </Link>
            </SpaceBetween>
          </Container>
        </ColumnLayout>
      </SpaceBetween>
    </ContentLayout>
  );
}
