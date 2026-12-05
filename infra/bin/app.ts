#!/usr/bin/env node
// AWS CDK entry point. Settings come from CDK context (-c key=value) or environment variables.
import * as cdk from 'aws-cdk-lib';
import { SwiftStack } from '../lib/swift-stack.js';

const app = new cdk.App();
const ctx = (k: string, env: string, fallback?: string) => (app.node.tryGetContext(k) as string | undefined) ?? process.env[env] ?? fallback;

new SwiftStack(app, ctx('stackName', 'SWIFT_STACK_NAME', 'Swift')!, {
  // Account and region come from the AWS credentials used to deploy (e.g. AWS_REGION).
  agencyName: ctx('agencyName', 'SWIFT_AGENCY_NAME', 'My Home Care Agency')!,
  adminEmail: ctx('adminEmail', 'SWIFT_ADMIN_EMAIL')!,
  timezone: ctx('timezone', 'SWIFT_TIMEZONE', 'America/New_York')!,
  contactEmail: ctx('contactEmail', 'SWIFT_CONTACT_EMAIL') || undefined,
  production: ctx('production', 'SWIFT_PRODUCTION', 'true') !== 'false',
  description: 'Swift home care scheduling: ECS Fargate, RDS PostgreSQL, ElastiCache Redis, CloudFront',
});
