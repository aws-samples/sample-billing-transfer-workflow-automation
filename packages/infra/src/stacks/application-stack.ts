import { CfnResource, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import {
  BillingApi,
  PortalWebsite,
  UserIdentity,
  suppressRules,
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

    // Suppress checkov for CDK-managed custom resource Lambdas
    suppressRules(
      this,
      ['CKV_AWS_115', 'CKV_AWS_116', 'CKV_AWS_117', 'CKV_AWS_173'],
      'CDK-managed custom resource Lambda — not user-controlled',
      (c) =>
        c instanceof LambdaFunction &&
        (c.node.id.startsWith('Custom') ||
          c.node.path.includes('CustomResource')),
    );
    // CDK Provider Framework uses CfnResource directly, not Function construct
    this.node.findAll().forEach((c) => {
      if (
        CfnResource.isCfnResource(c) &&
        c.cfnResourceType === 'AWS::Lambda::Function' &&
        c.node.path.includes('Custom')
      ) {
        const meta = c.getMetadata('checkov') || {};
        meta['skip'] = [
          ...(meta['skip'] ?? []),
          ...['CKV_AWS_115', 'CKV_AWS_116', 'CKV_AWS_117', 'CKV_AWS_173'].map(
            (id) => ({
              id,
              comment:
                'CDK-managed custom resource Lambda — not user-controlled',
            }),
          ),
        ];
        c.addMetadata('checkov', meta);
      }
    });
  }
}
