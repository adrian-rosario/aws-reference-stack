#!/usr/bin/env node
import { App } from "aws-cdk-lib";
import { AwsReferenceStack } from "../lib/aws-reference-stack";

const app = new App();

new AwsReferenceStack(app, "AwsReferenceStack", {
  // Account/region come from the ambient CLI profile at deploy time — nothing hardcoded.
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  description:
    "Reference AWS platform, as code: network, compute (Fargate/ALB), data (Aurora Serverless v2), " +
    "delivery (CloudFront/WAF) and observability, with dev/prod sizing and an OIDC deploy pipeline.",
});
