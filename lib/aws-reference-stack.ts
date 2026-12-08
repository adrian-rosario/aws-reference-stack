import { Stack, StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Network } from "./network";
import { Compute } from "./compute";
import { Data } from "./data";

/**
 * The reference stack. It composes the network foundation and the compute tier onto one VPC; later
 * milestones add data, delivery and observability (see build-plans/roadmap).
 */
export class AwsReferenceStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // The NAT knob comes from context (see cdk.json) so a reviewer can do a free, network-only
    // deploy with `-c natGateways=0` and tear it straight back down.
    const natContext = this.node.tryGetContext("natGateways");
    const network = new Network(this, "Network", {
      natGateways: natContext !== undefined ? Number(natContext) : 1,
    });

    // M1 — compute: a Fargate service behind a public ALB, tasks in the private subnets.
    // (A real deploy needs natGateways >= 1 so tasks can pull their image.)
    const compute = new Compute(this, "Compute", { vpc: network.vpc });

    // M2 — data: Aurora Serverless v2 in the private subnets, reachable only from the Fargate service.
    new Data(this, "Data", { vpc: network.vpc, client: compute.service.service });

    // Later milestones build on the same VPC:
    //   M3 delivery — CloudFront + ACM + WAF (rate limiting) in front of the ALB
    //   M4 observe  — CloudWatch alarms + a dashboard, as code
  }
}
