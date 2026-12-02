import { Stack, StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Network } from "./network";

/**
 * The reference stack. It currently stands up the network foundation; later milestones compose
 * compute, data, delivery and observability onto the same VPC (see build-plans/roadmap).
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

    // Later milestones build on network.vpc:
    //   M1 compute  — ECS Fargate service behind an ALB in the private subnets
    //   M2 data     — Aurora Serverless v2 (RemovalPolicy.DESTROY, so the demo tears down clean)
    //   M3 delivery — CloudFront + ACM + WAF (rate limiting) in front of the ALB
    //   M4 observe  — CloudWatch alarms + a dashboard, as code
    void network;
  }
}
