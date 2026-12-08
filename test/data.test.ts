import { App } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { AwsReferenceStack } from "../lib/aws-reference-stack";

function template(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  const stack = new AwsReferenceStack(app, "TestStack");
  return Template.fromStack(stack);
}

describe("data tier", () => {
  test("is an Aurora PostgreSQL cluster", () => {
    template().hasResourceProperties("AWS::RDS::DBCluster", {
      Engine: "aurora-postgresql",
    });
  });

  test("runs Serverless v2 scaled to the floor (0.5–1 ACU)", () => {
    template().hasResourceProperties("AWS::RDS::DBCluster", {
      ServerlessV2ScalingConfiguration: { MinCapacity: 0.5, MaxCapacity: 1 },
    });
  });

  test("the writer is a serverless instance", () => {
    template().hasResourceProperties("AWS::RDS::DBInstance", {
      DBInstanceClass: "db.serverless",
    });
  });

  test("storage is encrypted at rest", () => {
    template().hasResourceProperties("AWS::RDS::DBCluster", {
      StorageEncrypted: true,
    });
  });

  test("is teardown-safe (destroyed, not retained, on stack delete)", () => {
    template().hasResource("AWS::RDS::DBCluster", {
      DeletionPolicy: "Delete",
      UpdateReplacePolicy: "Delete",
    });
  });

  test("credentials come from a generated Secrets Manager secret, not a hardcoded password", () => {
    const t = template();
    t.resourceCountIs("AWS::SecretsManager::Secret", 1);
    // GenerateSecretString proves the password is machine-generated, never written in code/template.
    t.hasResourceProperties("AWS::SecretsManager::Secret", {
      GenerateSecretString: Match.anyValue(),
    });
  });

  test("the database is reachable only from the Fargate service, never a CIDR", () => {
    // The ingress CDK creates for allowDefaultPortFrom: sourced from the service's SG, not an IP range.
    // (The port is a CloudFormation ref to the cluster endpoint, so we assert on source, not literal port.)
    template().hasResourceProperties("AWS::EC2::SecurityGroupIngress", {
      IpProtocol: "tcp",
      Description: "Fargate service to Aurora",
      SourceSecurityGroupId: Match.anyValue(),
      CidrIp: Match.absent(),
    });
  });

  test("adding data does not disturb the network foundation", () => {
    const t = template();
    t.resourceCountIs("AWS::EC2::VPC", 1);
    t.resourceCountIs("AWS::EC2::Subnet", 4);
  });
});
