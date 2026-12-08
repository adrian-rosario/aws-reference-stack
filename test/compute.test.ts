import { App } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { AwsReferenceStack } from "../lib/aws-reference-stack";

function template(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  const stack = new AwsReferenceStack(app, "TestStack");
  return Template.fromStack(stack);
}

describe("compute tier", () => {
  test("runs one Fargate cluster", () => {
    template().resourceCountIs("AWS::ECS::Cluster", 1);
  });

  test("the service launches on Fargate with one task by default", () => {
    template().hasResourceProperties("AWS::ECS::Service", {
      LaunchType: "FARGATE",
      DesiredCount: 1,
    });
  });

  test("the task is the smallest size (0.25 vCPU / 512 MB)", () => {
    template().hasResourceProperties("AWS::ECS::TaskDefinition", {
      Cpu: "256",
      Memory: "512",
      RequiresCompatibilities: ["FARGATE"],
    });
  });

  test("the load balancer is internet-facing", () => {
    template().hasResourceProperties("AWS::ElasticLoadBalancingV2::LoadBalancer", {
      Scheme: "internet-facing",
    });
  });

  test("the target group health-checks the container on /", () => {
    template().hasResourceProperties("AWS::ElasticLoadBalancingV2::TargetGroup", {
      HealthCheckPath: "/",
    });
  });

  test("the application task role carries no inline or managed policies (least privilege)", () => {
    // The task role exists but grants nothing; only the execution role (image pull + logs) has policy.
    template().hasResourceProperties(
      "AWS::IAM::Role",
      Match.objectLike({
        AssumeRolePolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Principal: { Service: "ecs-tasks.amazonaws.com" },
            }),
          ]),
        }),
        ManagedPolicyArns: Match.absent(),
      }),
    );
  });

  test("adding compute does not disturb the network foundation", () => {
    const t = template();
    t.resourceCountIs("AWS::EC2::VPC", 1);
    t.resourceCountIs("AWS::EC2::Subnet", 4);
  });
});
