import { ApplicationStage } from './stages/application-stage.js';
import { App } from ':billing-partner-portal/common-constructs';
import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../../..', '.env') });

const app = new App();

new ApplicationStage(app, 'billing-partner-portal-infra-sandbox', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT || process.env.AWS_ACCOUNT_ID,
    region:
      process.env.CDK_DEFAULT_REGION || process.env.AWS_REGION || 'us-east-1',
  },
});

app.synth();
