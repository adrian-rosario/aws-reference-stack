import { CfnOutput, Stack, StackProps, Tags } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Network } from "./network";
import { Compute } from "./compute";
import { Data } from "./data";
import { Delivery } from "./delivery";
import { Observability } from "./observability";
import { resolveEnv } from "./config";

/**
 * The reference stack: network → compute → data → delivery → observability, on one VPC, as code.
 * Per-environment sizing (dev vs prod) comes from `-c env=<name>` (see lib/config.ts).
 */
export class AwsReferenceStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // Environment selects the sizing (dev cheap, prod resilient). Default dev.
    const { name: envName, config } = resolveEnv(this.node.tryGetContext("env"));
    Tags.of(this).add("environment", envName);
    Tags.of(this).add("project", "aws-reference-stack");

    // The NAT count comes from the env config, but an explicit `-c natGateways=0` still forces the free,
    // network-only path for a quick verify-and-destroy.
    const natContext = this.node.tryGetContext("natGateways");
    const network = new Network(this, "Network", {
      natGateways: natContext !== undefined ? Number(natContext) : config.natGateways,
    });

    // M1 — compute: a Fargate service behind a public ALB, tasks in the private subnets.
    // (A real deploy needs natGateways >= 1 so tasks can pull their image.)
    const compute = new Compute(this, "Compute", {
      vpc: network.vpc,
      desiredCount: config.desiredCount,
    });

    // M2 — data: Aurora Serverless v2 in the private subnets, reachable only from the Fargate service.
    const data = new Data(this, "Data", {
      vpc: network.vpc,
      client: compute.service.service,
      maxCapacity: config.dbMaxCapacity,
    });

    // M3 — delivery + edge security: CloudFront + WAF (rate limiting) in front of the ALB, origin locked
    // to CloudFront. Optional custom domain + ACM cert come from context (domainName / certificateArn).
    const delivery = new Delivery(this, "Delivery", {
      loadBalancer: compute.service.loadBalancer,
      rateLimitPer5Min: config.rateLimitPer5Min,
      domainName: this.node.tryGetContext("domainName"),
      certificateArn: this.node.tryGetContext("certificateArn"),
    });

    // The real front door. (The ALB's own URL is intentionally unreachable — it only accepts CloudFront.)
    new CfnOutput(this, "SiteUrl", {
      description: "Public URL — CloudFront is the only way in; the ALB is locked to its origin range.",
      value: `https://${delivery.distribution.distributionDomainName}`,
    });

    // M4 — observability: CloudWatch alarms (ALB 5xx, target health, latency, DB connections) on one SNS
    // topic, and a dashboard covering all four tiers, as code. Subscribe an email with `-c alarmEmail=...`.
    new Observability(this, "Observability", {
      loadBalancer: compute.service.loadBalancer,
      targetGroup: compute.service.targetGroup,
      service: compute.service.service,
      database: data.cluster,
      alarmEmail: this.node.tryGetContext("alarmEmail"),
    });
  }
}
