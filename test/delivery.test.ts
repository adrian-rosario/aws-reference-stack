import { App } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { AwsReferenceStack } from "../lib/aws-reference-stack";

function template(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  const stack = new AwsReferenceStack(app, "TestStack");
  return Template.fromStack(stack);
}

describe("delivery + edge security", () => {
  test("serves through a single CloudFront distribution, viewers forced to HTTPS", () => {
    template().hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: "redirect-to-https" }),
      }),
    });
  });

  test("the distribution is protected by a WAF web ACL", () => {
    template().hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({ WebACLId: Match.anyValue() }),
    });
  });

  test("with no custom domain, it uses the default CloudFront certificate (no cert/alias configured)", () => {
    // CDK omits ViewerCertificate and Aliases entirely when there's no custom domain, which is how the
    // distribution falls back to the built-in *.cloudfront.net certificate.
    template().hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        ViewerCertificate: Match.absent(),
        Aliases: Match.absent(),
      }),
    });
  });

  test("CloudFront reaches the ALB over HTTP (the viewer hop is still HTTPS)", () => {
    template().hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Origins: Match.arrayWith([
          Match.objectLike({
            CustomOriginConfig: Match.objectLike({ OriginProtocolPolicy: "http-only" }),
          }),
        ]),
      }),
    });
  });

  test("the WAF web ACL is CloudFront-scoped and rate-limits per IP", () => {
    template().hasResourceProperties("AWS::WAFv2::WebACL", {
      Scope: "CLOUDFRONT",
      DefaultAction: { Allow: {} },
      Rules: Match.arrayWith([
        Match.objectLike({
          Action: { Block: {} },
          Statement: Match.objectLike({
            RateBasedStatement: Match.objectLike({ Limit: 1000, AggregateKeyType: "IP" }),
          }),
        }),
      ]),
    });
  });

  test("the ALB is locked to CloudFront's origin-facing range", () => {
    template().hasResourceProperties("AWS::EC2::SecurityGroupIngress", {
      FromPort: 80,
      ToPort: 80,
      Description: "CloudFront origin-facing range only",
      SourcePrefixListId: Match.anyValue(),
    });
  });

  test("the ALB accepts no direct public traffic on port 80", () => {
    const t = template();
    // No standalone ingress resource opens :80 to the whole internet...
    t.resourcePropertiesCountIs(
      "AWS::EC2::SecurityGroupIngress",
      { CidrIp: "0.0.0.0/0", FromPort: 80 },
      0,
    );
    // ...and no security group carries an *inline* 0.0.0.0/0:80 rule either — the form the ALB
    // pattern uses when openListener is true, which the standalone check alone would miss.
    t.resourcePropertiesCountIs(
      "AWS::EC2::SecurityGroup",
      {
        SecurityGroupIngress: Match.arrayWith([
          Match.objectLike({ CidrIp: "0.0.0.0/0", FromPort: 80 }),
        ]),
      },
      0,
    );
  });

  test("a custom domain + cert, when supplied, replaces the default certificate", () => {
    const t = template({
      domainName: "app.example.com",
      certificateArn: "arn:aws:acm:us-east-1:111122223333:certificate/abc",
    });
    t.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Aliases: ["app.example.com"],
        ViewerCertificate: Match.objectLike({
          AcmCertificateArn: "arn:aws:acm:us-east-1:111122223333:certificate/abc",
        }),
      }),
    });
  });

  test("adding delivery does not disturb the network foundation", () => {
    const t = template();
    t.resourceCountIs("AWS::EC2::VPC", 1);
    t.resourceCountIs("AWS::EC2::Subnet", 4);
  });
});
