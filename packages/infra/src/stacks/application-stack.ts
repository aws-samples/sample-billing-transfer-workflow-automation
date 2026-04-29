import { CfnResource, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import {
  CfnGuardrail,
  CfnGuardrailVersion,
} from 'aws-cdk-lib/aws-bedrock';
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

    // Bedrock Guardrail — content filtering for the billing assistant
    const guardrail = new CfnGuardrail(this, 'BillingAssistantGuardrail', {
      name: 'BillingPortalGuardrail',
      description:
        'Content guardrail for the Billing Transfer Automation Portal AI assistant',
      blockedInputMessaging:
        'Sorry, I can only help with billing and cost management questions.',
      blockedOutputsMessaging:
        'Sorry, I cannot provide that information. Please ask about billing, costs, or transfers.',
      contentPolicyConfig: {
        filtersConfig: [
          { type: 'SEXUAL', inputStrength: 'HIGH', outputStrength: 'HIGH' },
          { type: 'VIOLENCE', inputStrength: 'HIGH', outputStrength: 'HIGH' },
          { type: 'HATE', inputStrength: 'HIGH', outputStrength: 'HIGH' },
          { type: 'INSULTS', inputStrength: 'HIGH', outputStrength: 'HIGH' },
          { type: 'MISCONDUCT', inputStrength: 'HIGH', outputStrength: 'HIGH' },
          {
            type: 'PROMPT_ATTACK',
            inputStrength: 'HIGH',
            outputStrength: 'NONE',
          },
        ],
      },
      topicPolicyConfig: {
        topicsConfig: [
          {
            name: 'OffTopic',
            definition:
              'Questions unrelated to AWS billing, cost management, billing transfers, pricing, or financial operations.',
            type: 'DENY',
            examples: [
              'Write me a poem',
              'What is the weather today',
              'Help me write code',
              'Tell me a joke',
            ],
          },
        ],
      },
      sensitiveInformationPolicyConfig: {
        piiEntitiesConfig: [
          { type: 'EMAIL', action: 'ANONYMIZE' },
          { type: 'PHONE', action: 'ANONYMIZE' },
          { type: 'US_SOCIAL_SECURITY_NUMBER', action: 'BLOCK' },
          { type: 'CREDIT_DEBIT_CARD_NUMBER', action: 'BLOCK' },
        ],
      },
    });

    const guardrailVersion = new CfnGuardrailVersion(
      this,
      'BillingAssistantGuardrailVersion',
      { guardrailIdentifier: guardrail.attrGuardrailId },
    );
    // Export guardrail ID for use in .env
    void guardrailVersion;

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
