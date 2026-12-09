import { App } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { AwsReferenceStack } from "../lib/aws-reference-stack";
import { environments, resolveEnv } from "../lib/config";

describe("environment config", () => {
  test("defaults to dev when no env is given", () => {
    expect(resolveEnv(undefined).name).toBe("dev");
  });

  test("fails loudly on an unknown environment", () => {
    expect(() => resolveEnv("staging")).toThrow(/Unknown environment/);
  });

  test("prod is at least as resilient as dev on every axis", () => {
    const d = environments.dev;
    const p = environments.prod;
    expect(p.natGateways).toBeGreaterThanOrEqual(d.natGateways);
    expect(p.desiredCount).toBeGreaterThanOrEqual(d.desiredCount);
    expect(p.dbMaxCapacity).toBeGreaterThanOrEqual(d.dbMaxCapacity);
    expect(p.rateLimitPer5Min).toBeGreaterThanOrEqual(d.rateLimitPer5Min);
  });
});

describe("the environment parameterizes the synthesized stack", () => {
  function template(env?: string): Template {
    const app = new App({ context: env ? { env } : {} });
    return Template.fromStack(new AwsReferenceStack(app, "TestStack"));
  }

  test("prod: two tasks, two NAT gateways, 4-ACU ceiling, higher rate limit", () => {
    const t = template("prod");
    t.hasResourceProperties("AWS::ECS::Service", { DesiredCount: 2 });
    t.resourceCountIs("AWS::EC2::NatGateway", 2);
    t.hasResourceProperties("AWS::RDS::DBCluster", {
      ServerlessV2ScalingConfiguration: Match.objectLike({ MaxCapacity: 4 }),
    });
    t.hasResourceProperties("AWS::WAFv2::WebACL", {
      Rules: Match.arrayWith([
        Match.objectLike({
          Statement: Match.objectLike({ RateBasedStatement: Match.objectLike({ Limit: 2000 }) }),
        }),
      ]),
    });
  });

  test("dev: one task, one NAT gateway, 1-ACU ceiling", () => {
    const t = template("dev");
    t.hasResourceProperties("AWS::ECS::Service", { DesiredCount: 1 });
    t.resourceCountIs("AWS::EC2::NatGateway", 1);
    t.hasResourceProperties("AWS::RDS::DBCluster", {
      ServerlessV2ScalingConfiguration: Match.objectLike({ MaxCapacity: 1 }),
    });
  });

  test("every resource is tagged with its environment", () => {
    // Tags propagate to taggable resources; check a representative one.
    template("prod").hasResourceProperties("AWS::ECS::Service", {
      Tags: Match.arrayWith([{ Key: "environment", Value: "prod" }]),
    });
  });
});
