import {
  CfnOutput,
  CfnResource,
  Duration,
  RemovalPolicy,
  Stack,
  StackProps,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { CfnGuardrail, CfnGuardrailVersion } from 'aws-cdk-lib/aws-bedrock';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as glue from 'aws-cdk-lib/aws-glue';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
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

    // ── Athena / Glue / S3 for Customer Reports ────────────────────────────

    const athenaResultsBucket = new s3.Bucket(this, 'AthenaResultsBucket', {
      bucketName: `billing-portal-athena-results-${this.account}-${this.region}`,
      removalPolicy: RemovalPolicy.RETAIN,
      enforceSSL: true,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      lifecycleRules: [{ expiration: Duration.days(30) }],
      serverAccessLogsPrefix: 'access-logs/',
    });

    const curBucket = new s3.Bucket(this, 'CurDataBucket', {
      bucketName: `billing-portal-cur-data-${this.account}-${this.region}`,
      removalPolicy: RemovalPolicy.RETAIN,
      enforceSSL: true,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      serverAccessLogsPrefix: 'access-logs/',
    });

    const glueDatabase = new glue.CfnDatabase(this, 'CurDatabase', {
      catalogId: this.account,
      databaseInput: {
        name: 'billing_portal_cur',
        description: 'Glue database for CUR 2.0 Parquet data',
      },
    });

    const crawlerRole = new iam.Role(this, 'CurCrawlerRole', {
      assumedBy: new iam.ServicePrincipal('glue.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSGlueServiceRole',
        ),
      ],
    });
    curBucket.grantRead(crawlerRole);

    const glueKey = new kms.Key(this, 'GlueEncryptionKey', {
      enableKeyRotation: true,
      description: 'KMS key for Glue crawler encryption',
    });

    const glueSecurityConfig = new glue.CfnSecurityConfiguration(
      this,
      'CurCrawlerSecurityConfig',
      {
        name: 'billing-portal-crawler-security-config',
        encryptionConfiguration: {
          s3Encryptions: [{ s3EncryptionMode: 'SSE-S3' }],
          cloudWatchEncryption: {
            cloudWatchEncryptionMode: 'SSE-KMS',
            kmsKeyArn: glueKey.keyArn,
          },
          jobBookmarksEncryption: {
            jobBookmarksEncryptionMode: 'CSE-KMS',
            kmsKeyArn: glueKey.keyArn,
          },
        },
      },
    );

    const crawler = new glue.CfnCrawler(this, 'CurCrawler', {
      name: 'billing-portal-cur-crawler',
      role: crawlerRole.roleArn,
      databaseName: 'billing_portal_cur',
      crawlerSecurityConfiguration: glueSecurityConfig.ref,
      targets: {
        s3Targets: [{ path: `s3://${curBucket.bucketName}/` }],
      },
      schemaChangePolicy: {
        updateBehavior: 'UPDATE_IN_DATABASE',
        deleteBehavior: 'LOG',
      },
    });
    crawler.addDependency(glueDatabase);

    new CfnOutput(this, 'AthenaResultsBucketName', {
      value: athenaResultsBucket.bucketName,
    });
    new CfnOutput(this, 'CurDataBucketName', { value: curBucket.bucketName });
    new CfnOutput(this, 'GlueDatabaseName', { value: 'billing_portal_cur' });
    new CfnOutput(this, 'GlueCrawlerName', { value: crawler.ref });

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
