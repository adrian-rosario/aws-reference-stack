import {
  aws_ec2 as ec2,
  aws_ecs as ecs,
  aws_ecs_patterns as ecsp,
  aws_iam as iam,
  Duration,
} from "aws-cdk-lib";
import { Construct } from "constructs";

export interface ComputeProps {
  /** The VPC from the network foundation. Tasks run in its private subnets; the ALB sits public. */
  readonly vpc: ec2.IVpc;
  /** How many task copies to run. Default `1` (cheap; bump for real availability). */
  readonly desiredCount?: number;
}

/**
 * The compute tier: a Fargate service behind an Application Load Balancer.
 *
 * Design choices (kept deliberately boring and legible):
 * - **ALB public, tasks private.** The load balancer is the only internet-facing piece; the containers
 *   run in the private-with-egress subnets and are never directly reachable (they reach out through NAT).
 * - **Fargate, not EC2.** No servers to patch or scale; the smallest task size (0.25 vCPU / 512 MB) because
 *   the container is a placeholder — the app isn't the point, the architecture is.
 * - **A trivial public image.** `httpd` serving its default page is just something that answers the ALB
 *   health check on `/`. Swap in a real image later without touching the surrounding architecture.
 * - **Least-privilege task role.** The placeholder app needs no AWS permissions, so its task role gets
 *   none. The separate *execution* role (pull image + write logs) is the AWS-managed minimum.
 *
 * Note: the tasks need egress to pull the image, so a real deploy needs `natGateways >= 1`
 * (the default). The `natGateways=0` path still *synthesizes* for a free network-only check.
 */
export class Compute extends Construct {
  readonly service: ecsp.ApplicationLoadBalancedFargateService;

  constructor(scope: Construct, id: string, props: ComputeProps) {
    super(scope, id);

    const cluster = new ecs.Cluster(this, "Cluster", { vpc: props.vpc });

    // An explicit, empty task role documents the least-privilege intent: the app is granted nothing.
    const taskRole = new iam.Role(this, "TaskRole", {
      assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com"),
      description: "Application task role: intentionally no permissions (placeholder app needs none).",
    });

    this.service = new ecsp.ApplicationLoadBalancedFargateService(this, "Service", {
      cluster,
      cpu: 256,
      memoryLimitMiB: 512,
      desiredCount: props.desiredCount ?? 1,
      publicLoadBalancer: true,
      // Don't open the ALB to 0.0.0.0/0. The ALB is internet-facing, but M3 (Delivery) locks its security
      // group to CloudFront's origin-facing range, so traffic must come through CloudFront + WAF. Until M3
      // composes on, the ALB has no public ingress by design.
      openListener: false,
      // Production hygiene for deploys: fail fast and roll back a broken release instead of waiting
      // out the ~3h default, and never drop below the desired count while rolling (start the new task
      // before draining the old). maxHealthyPercent 200 gives room for one extra task during a deploy.
      circuitBreaker: { rollback: true },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      taskImageOptions: {
        image: ecs.ContainerImage.fromRegistry("public.ecr.aws/docker/library/httpd:2.4"),
        containerPort: 80,
        taskRole,
      },
    });

    // Health check on the container's default page; fail fast so a bad task is replaced quickly.
    this.service.targetGroup.configureHealthCheck({
      path: "/",
      healthyHttpCodes: "200",
      interval: Duration.seconds(30),
      timeout: Duration.seconds(5),
    });
  }
}
