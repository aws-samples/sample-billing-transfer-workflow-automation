import { Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import {
  BillingApi,
  PortalWebsite,
  UserIdentity,
} from ':billing-partner-portal/common-constructs';

export class ApplicationStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const identity = new UserIdentity(this, 'Identity');

    const api = new BillingApi(this, 'BillingApi', {
      integrations: BillingApi.defaultIntegrations(this).build(),
      identity: { userPool: identity.userPool },
    });

    const website = new PortalWebsite(this, 'PortalWebsite');

    api.restrictCorsTo(website);
  }
}
