import { aws_ec2 as ec2 } from "aws-cdk-lib";
import { Construct } from "constructs";

export interface NetworkProps {
  /**
   * NAT gateways for private-subnet egress. This is the stack's main hourly cost, so it's a knob:
   * `0` for a free network-only deploy (quick verify / tear down), `1` for a real egress path once
   * compute lands in the private subnets. Default `1`.
   */
  readonly natGateways?: number;
}

/**
 * The network foundation: a VPC spanning two Availability Zones with a public and a private tier.
 *
 * Design choices (kept deliberately boring and legible):
 * - **Two AZs** — enough to be genuinely multi-AZ without doubling cost.
 * - **Public + private-with-egress** — anything internet-facing (a load balancer) sits public;
 *   compute and data sit private and reach out through NAT, never directly reachable.
 * - **NAT count is a prop**, because NAT gateways are where the money goes; see {@link NetworkProps}.
 */
export class Network extends Construct {
  readonly vpc: ec2.Vpc;

  constructor(scope: Construct, id: string, props: NetworkProps = {}) {
    super(scope, id);

    this.vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: props.natGateways ?? 1,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "private", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
      ],
    });
  }
}
