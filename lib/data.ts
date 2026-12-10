import { aws_ec2 as ec2, aws_rds as rds, Duration, RemovalPolicy } from "aws-cdk-lib";
import { Construct } from "constructs";

export interface DataProps {
  /** The VPC from the network foundation. The database lives in its private subnets. */
  readonly vpc: ec2.IVpc;
  /** Who may open a connection to the database — the Fargate service, and nothing else. */
  readonly client: ec2.IConnectable;
  /** Max Aurora Serverless v2 capacity (ACU). Default `1` (cheap). Floor is fixed at 0.5. */
  readonly maxCapacity?: number;
}

/**
 * The data tier: an Aurora Serverless v2 (PostgreSQL) cluster.
 *
 * Design choices (kept deliberately boring and legible):
 * - **Private subnets only.** The cluster has no public route; it's reachable solely from inside the VPC.
 * - **Reachable from the app, nothing else.** Its security group allows the database port *only* from the
 *   Fargate service's security group — not a CIDR, not the VPC at large.
 * - **Credentials live in Secrets Manager, never the repo.** CDK generates the password into a secret; the
 *   app reads it at runtime. No password is ever written to code or a template.
 * - **Serverless v2, scaled to the floor.** 0.5–1 ACU: real Aurora, minimal bill, scales on demand.
 * - **Encrypted at rest**, and **teardown-safe**: `RemovalPolicy.DESTROY` + no deletion protection + short
 *   backup retention, so a demo `cdk destroy` leaves nothing billable behind.
 */
export class Data extends Construct {
  readonly cluster: rds.DatabaseCluster;

  constructor(scope: Construct, id: string, props: DataProps) {
    super(scope, id);

    this.cluster = new rds.DatabaseCluster(this, "Cluster", {
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        // Pin a version AWS actually serves (verified with `aws rds describe-db-engine-versions`):
        // 16.6 exists in the CDK enum but AWS only offers it as "16.6-limitless", so a plain cluster
        // can't deploy it. 16.8 is a standard, Serverless-v2-capable version that is actually available.
        version: rds.AuroraPostgresEngineVersion.VER_16_8,
      }),
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      writer: rds.ClusterInstance.serverlessV2("Writer"),
      serverlessV2MinCapacity: 0.5,
      serverlessV2MaxCapacity: props.maxCapacity ?? 1,
      // CDK generates the admin password into a Secrets Manager secret; the app reads it at runtime.
      credentials: rds.Credentials.fromGeneratedSecret("dbadmin"),
      defaultDatabaseName: "appdb",
      storageEncrypted: true,
      // Teardown-safe: a demo deploy must clean up to ~$0, so nothing is retained or protected.
      removalPolicy: RemovalPolicy.DESTROY,
      deletionProtection: false,
      backup: { retention: Duration.days(1) },
    });

    // Only the Fargate service may reach the database port. No CIDR, no VPC-wide access.
    this.cluster.connections.allowDefaultPortFrom(props.client, "Fargate service to Aurora");
  }
}
