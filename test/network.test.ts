import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { AwsReferenceStack } from "../lib/aws-reference-stack";

function template(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  const stack = new AwsReferenceStack(app, "TestStack");
  return Template.fromStack(stack);
}

describe("network foundation", () => {
  test("creates exactly one VPC", () => {
    template().resourceCountIs("AWS::EC2::VPC", 1);
  });

  test("spans two AZs with a public and a private subnet each (4 total)", () => {
    template().resourceCountIs("AWS::EC2::Subnet", 4);
  });

  test("defaults to a single NAT gateway (cost-conscious)", () => {
    template().resourceCountIs("AWS::EC2::NatGateway", 1);
  });

  test("natGateways=0 context yields a free, NAT-less network", () => {
    template({ natGateways: 0 }).resourceCountIs("AWS::EC2::NatGateway", 0);
  });
});
