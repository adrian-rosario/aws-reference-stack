import { App } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { AwsReferenceStack } from "../lib/aws-reference-stack";

function template(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  const stack = new AwsReferenceStack(app, "TestStack");
  return Template.fromStack(stack);
}

describe("observability", () => {
  test("alarms notify through a single SNS topic", () => {
    template().resourceCountIs("AWS::SNS::Topic", 1);
  });

  test("there is one alarm per signal (5xx, health, latency, DB)", () => {
    template().resourceCountIs("AWS::CloudWatch::Alarm", 4);
  });

  test("every alarm is wired to a notification action (none is silent)", () => {
    // No alarm exists without AlarmActions — a silent alarm is a non-alarm.
    template().resourcePropertiesCountIs(
      "AWS::CloudWatch::Alarm",
      { AlarmActions: Match.absent() },
      0,
    );
  });

  test("the ALB 5xx alarm watches the right metric and threshold", () => {
    template().hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "HTTPCode_ELB_5XX_Count",
      Threshold: 5,
    });
  });

  test("the unhealthy-targets alarm fails closed (missing data = breaching)", () => {
    template().hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "UnHealthyHostCount",
      TreatMissingData: "breaching",
    });
  });

  test("the database-connections alarm watches Aurora", () => {
    template().hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "DatabaseConnections",
    });
  });

  test("there is a single dashboard covering the stack", () => {
    template().resourceCountIs("AWS::CloudWatch::Dashboard", 1);
  });

  test("an alarm email, when supplied, is subscribed to the topic", () => {
    const t = template({ alarmEmail: "ops@example.com" });
    t.hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "email",
      Endpoint: "ops@example.com",
    });
  });

  test("adding observability does not disturb the network foundation", () => {
    const t = template();
    t.resourceCountIs("AWS::EC2::VPC", 1);
    t.resourceCountIs("AWS::EC2::Subnet", 4);
  });
});
