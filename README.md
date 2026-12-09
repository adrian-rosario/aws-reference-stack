# aws-reference-stack

A small, production-shaped AWS reference architecture, defined as code with the **AWS CDK (TypeScript)** —
a secure, observable, CI/CD-delivered cloud service built from nothing but code. It's deliberately compact
and legible: enough real infrastructure to show the full lifecycle, little enough to read in one sitting
and tear down for pennies.

> **Status:** M4 — roadmap complete. Network (VPC) + compute (Fargate/ALB) + data (Aurora Serverless v2) +
> delivery (CloudFront + WAF, origin locked) + observability (CloudWatch alarms, SNS, dashboard), all as
> code, with CI and template tests on every layer.
>
> Deploy in **us-east-1** (the CloudFront-scoped WAF web ACL is a us-east-1 global resource).

## Why this exists

"Can design and operate cloud infrastructure as code" is easy to claim and hard to show, because real
infrastructure usually lives in private repos. This is a public, self-contained stand-in: the same shape
as a production service — network, compute, data, edge delivery, security, and observability — assembled
with CDK, tested, and wired to CI, so the work can speak for itself.

## Architecture

```mermaid
flowchart TB
    subgraph edge[Edge]
        CF[CloudFront + WAF]
    end
    subgraph vpc[VPC - 2 AZs]
        subgraph public[Public subnets]
            ALB[Application Load Balancer]
        end
        subgraph private[Private subnets]
            FARGATE[ECS Fargate service]
            DB[(Aurora Serverless v2)]
        end
    end
    OBS[CloudWatch alarms + dashboard]

    CF --> ALB --> FARGATE --> DB
    FARGATE -.metrics/logs.-> OBS

    classDef done fill:#dff5e1,stroke:#2e7d32;
    classDef planned fill:#f3f3f3,stroke:#9e9e9e,stroke-dasharray:4 3;
    class vpc,public,private,ALB,FARGATE,DB,edge,CF,OBS done;
```

Solid = built (edge + VPC + compute + data: CloudFront/WAF, ALB, Fargate service, Aurora Serverless v2).
Dashed = planned. Viewers reach only CloudFront (HTTPS); WAF rate-limits at the edge; the ALB's security
group is locked to CloudFront's origin-facing range, so it can't be hit directly. Compute and data sit in
private subnets, and the database accepts connections only from the Fargate service's security group.

### Design decisions

- **CDK (TypeScript), not console clicks or copy-pasted templates.** The whole environment is one typed,
  reviewable, testable program. Infrastructure changes go through PRs and CI like any other code.
- **Two AZs** — genuinely multi-AZ without doubling the bill.
- **Public/private split** — only the load balancer is reachable from the internet; compute and data are
  private-with-egress.
- **NAT is a knob.** NAT gateways are the main hourly cost, so `natGateways` is a context value: `0` for a
  free, network-only deploy to verify and tear down, `1` once compute needs egress.
- **Nothing hardcoded.** Account and region come from the deploy-time CLI profile; no secrets, no account
  IDs in the repo.
- **Built to tear down.** Data resources (later milestones) use `RemovalPolicy.DESTROY` so a demo deploy
  cleans up completely — no orphaned, billable resources.

## Build & test (no AWS account needed)

```sh
npm install
npm run build        # tsc
npm test             # jest + CDK assertions (fine-grained template tests)
npx cdk synth        # assemble to CloudFormation — proves it's valid, deploys nothing
```

`cdk synth` and the tests need **no AWS credentials**, which is also what CI runs on every change.

## Deploy, verify, and tear down

Deploying is optional — the code, tests, and synth output stand on their own — but the stack is built to be
deployed cheaply and removed the same day:

```sh
# one-time per account/region:
npx cdk bootstrap

# free, network-only verify (no NAT, no hourly charge):
npx cdk deploy -c natGateways=0

# ... confirm the VPC/subnets exist in the console, then:
npx cdk destroy
```

A NAT-less deploy (`-c natGateways=0`) creates only a VPC and subnets, which carry no hourly cost, so a
verify-then-destroy run is effectively free. A full deploy (the default `natGateways=1`, needed so the
Fargate tasks can pull their image) bills by the hour for the NAT gateway and the Aurora Serverless v2 floor
(~0.5 ACU), so the pattern is: deploy, verify, and `cdk destroy` in the same session. Everything is
teardown-safe (`RemovalPolicy.DESTROY`, no deletion protection), so destroy leaves nothing billable behind.

## Environments & CI/CD

One stack, two shapes. `-c env=dev|prod` (default `dev`) selects the sizing in `lib/config.ts`:

| | NAT gateways | Fargate tasks | Aurora max (ACU) | WAF rate limit |
|---|---|---|---|---|
| **dev** | 1 (cheap) | 1 | 1 | 1000 / 5 min |
| **prod** | 2 (one per AZ) | 2 | 4 | 2000 / 5 min |

```sh
npx cdk deploy -c env=prod     # resilient sizing
npx cdk deploy -c env=dev      # the default
```

Every resource is tagged `environment` and `project`. An unknown env name fails loudly rather than
silently deploying something unintended.

**Deploys run from GitHub Actions with no long-lived AWS keys** (`.github/workflows/deploy.yml`). It's a
manual `workflow_dispatch` that picks the environment, runs build + tests, then assumes an IAM role via
**GitHub OIDC** — there is no access key stored anywhere. To wire it up:

1. Create an IAM role whose trust policy allows this repo (and branch) to assume it through GitHub's OIDC
   provider, scoped to the permissions `cdk deploy` needs.
2. Put its ARN in the repo **variable** `AWS_DEPLOY_ROLE_ARN` (a role ARN is not a secret).
3. Gate `prod` with required reviewers in the repo's **Environments** settings.
4. Before production use, pin the workflow's actions to commit SHAs (a workflow that can assume AWS
   credentials is a supply-chain target — noted in the workflow).

> _Deployed-stack screenshot (the `*-overview` CloudWatch dashboard) goes in `docs/` after the first real
> deploy — captured, not mocked._

## Roadmap

- **M0 — Network foundation.** VPC (2 AZs, public + private), cost knob, CI, template tests. ✅
- **M1 — Compute.** ECS Fargate service (0.25 vCPU) behind a public ALB, tasks in the private subnets,
  least-privilege task role, deployment circuit breaker + rolling-deploy health limits. ✅
- **M2 — Data.** Aurora Serverless v2 (PostgreSQL, 0.5–1 ACU) in the private subnets, generated credentials
  in Secrets Manager, reachable only from the Fargate service, encrypted and teardown-safe. ✅
- **M3 — Delivery & edge security.** CloudFront in front of the ALB (viewers HTTPS, dynamic/uncached), a
  WAF web ACL rate-limiting per IP, the ALB locked to CloudFront's origin-facing range, and optional
  custom domain + ACM cert via context (`-c domainName=... -c certificateArn=...`). ✅
- **M4 — Observability.** CloudWatch alarms (ALB 5xx, unhealthy targets [fail-closed], p95 latency, DB
  connections) on one SNS topic, and a dashboard covering all four tiers, as code. Subscribe an email with
  `-c alarmEmail=you@example.com`. ✅
- **M5 — Delivery pipeline & docs.** `dev`/`prod` env parameterization (`-c env=`), a GitHub Actions deploy
  workflow that assumes an IAM role via OIDC (no stored keys), resource tagging, and docs. ✅

## License

MIT — see [LICENSE](LICENSE).
