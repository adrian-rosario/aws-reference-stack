import {
  aws_certificatemanager as acm,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_ec2 as ec2,
  aws_elasticloadbalancingv2 as elbv2,
  aws_wafv2 as wafv2,
  custom_resources as cr,
  Duration,
} from "aws-cdk-lib";
import { Construct } from "constructs";

export interface DeliveryProps {
  /** The ALB from the compute tier. CloudFront is its only allowed source after this construct runs. */
  readonly loadBalancer: elbv2.IApplicationLoadBalancer;
  /** Requests per 5 minutes per IP before WAF blocks that IP. Default `1000`. */
  readonly rateLimitPer5Min?: number;
  /** Optional custom domain to serve (e.g. "app.example.com"). Needs `certificateArn`. */
  readonly domainName?: string;
  /** Optional ACM certificate ARN (must be in us-east-1) for `domainName`. */
  readonly certificateArn?: string;
}

/**
 * The delivery + edge-security tier: CloudFront in front of the ALB, with a WAF web ACL that rate-limits
 * per IP, and the ALB locked down so it only accepts traffic from CloudFront.
 *
 * Design choices (kept deliberately boring and legible):
 * - **CloudFront is the front door.** Viewers always use HTTPS (HTTP redirects up); CloudFront talks to the
 *   ALB over HTTP on the private hop. The app isn't cached (it's dynamic), so caching is disabled.
 * - **WAF rate limiting at the edge.** A rate-based rule blocks an IP that exceeds the threshold in 5
 *   minutes — cheap protection against floods and brute force before traffic ever reaches the ALB.
 * - **Origin locked to CloudFront.** The ALB's security group is opened only to CloudFront's managed
 *   "origin-facing" IP range (looked up by name, since the prefix-list id is region-specific), so the ALB
 *   can't be reached directly — every request goes through CloudFront + WAF.
 * - **HTTPS without owning a domain.** With no domain, CloudFront serves its default `*.cloudfront.net`
 *   certificate. Pass `domainName` + an `certificateArn` (ACM, us-east-1) to serve your own domain instead.
 *
 * Note: a CLOUDFRONT-scope WAF web ACL is a global resource that must be created in **us-east-1**, so deploy
 * this stack there.
 */
export class Delivery extends Construct {
  readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: DeliveryProps) {
    super(scope, id);

    // WAF: allow by default, but block any IP over the rate limit in a 5-minute window.
    const webAcl = new wafv2.CfnWebACL(this, "WebAcl", {
      scope: "CLOUDFRONT",
      defaultAction: { allow: {} },
      visibilityConfig: {
        cloudWatchMetricsEnabled: true,
        metricName: "edgeWebAcl",
        sampledRequestsEnabled: true,
      },
      rules: [
        {
          name: "rate-limit-per-ip",
          priority: 0,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              limit: props.rateLimitPer5Min ?? 1000,
              aggregateKeyType: "IP",
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: "rateLimitPerIp",
            sampledRequestsEnabled: true,
          },
        },
      ],
    });

    const useCustomDomain = Boolean(props.domainName && props.certificateArn);
    const certificate = useCustomDomain
      ? acm.Certificate.fromCertificateArn(this, "Cert", props.certificateArn!)
      : undefined;

    this.distribution = new cloudfront.Distribution(this, "Cdn", {
      comment: "Edge delivery + WAF rate limiting in front of the ALB",
      defaultBehavior: {
        origin: new origins.LoadBalancerV2Origin(props.loadBalancer, {
          // The ALB listener is HTTP:80; the viewer hop is still HTTPS (below).
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        // Dynamic app behind the ALB: don't cache responses, and forward the viewer request (minus the
        // Host header, so CloudFront sets the ALB's own hostname on the origin hop).
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      },
      webAclId: webAcl.attrArn,
      ...(useCustomDomain ? { certificate, domainNames: [props.domainName!] } : {}),
    });

    // Origin lock: open the ALB only to CloudFront's origin-facing IP range. The managed prefix list's id
    // varies by region, so resolve it by its well-known name at deploy time.
    const cfPrefixList = new cr.AwsCustomResource(this, "CloudFrontPrefixList", {
      onUpdate: {
        service: "EC2",
        action: "describeManagedPrefixLists",
        parameters: {
          Filters: [
            { Name: "prefix-list-name", Values: ["com.amazonaws.global.cloudfront.origin-facing"] },
          ],
        },
        physicalResourceId: cr.PhysicalResourceId.of("cloudfront-origin-facing-prefix-list"),
      },
      policy: cr.AwsCustomResourcePolicy.fromSdkCalls({
        resources: cr.AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
      // describeManagedPrefixLists is in Lambda's built-in SDK; no need to npm-install the latest at deploy.
      installLatestAwsSdk: false,
      timeout: Duration.minutes(2),
    });

    props.loadBalancer.connections.allowFrom(
      ec2.Peer.prefixList(cfPrefixList.getResponseField("PrefixLists.0.PrefixListId")),
      ec2.Port.tcp(80),
      "CloudFront origin-facing range only",
    );
  }
}
