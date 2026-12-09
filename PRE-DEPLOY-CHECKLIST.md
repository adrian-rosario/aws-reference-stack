# Pre-deploy checklist

Run this before any real `cdk deploy`. The repo stands on its own via tests + `cdk synth` with **no AWS
account**; deploying is optional and billed by the hour, so the rule is **deploy → verify → destroy in one
session.**

## Pre-flight (read-only, no AWS) — last run 2026-12-09, all green

- [ ] **Secrets / leakage:** `git grep -niE '<your-account-id>|AKIA|-----BEGIN|password|/Users/' $(git rev-parse HEAD)`
      returns only test names and AWS's `111122223333` docs-placeholder ARN. No real account ID, keys or paths.
- [ ] **`cdk.context.json` is gitignored and untracked** (it caches your account ID): `.gitignore` line for it,
      and `git ls-files cdk.context.json` is empty.
- [ ] **No wildcard IAM** in `cdk synth` output — no policy grants `Action: "*"`. The prefix-list custom
      resource's `Resource: *` is a read-only `ec2:DescribeManagedPrefixLists` only.
- [ ] **Synth is warning-clean** on `dev`, `prod`, and `-c natGateways=0`: `npx cdk synth` (and with `-c env=prod`).
- [ ] **Tests green:** `npm run build && npm test` (43/43).

## What a `dev` deploy creates

VPC + 4 subnets + **1 NAT**, ALB + target group + listener, ECS cluster + Fargate service + task, **1** Aurora
Serverless v2 cluster + writer + Secrets Manager secret, CloudFront + WAF web ACL, SNS topic + 4 alarms +
dashboard, and 1 Lambda (the CloudFront prefix-list lookup). `prod` (`-c env=prod`) adds a second NAT and a
second task, and raises the DB ceiling and rate limit.

## Cost — bills while running (destroy to stop it)

| Resource | Rough cost | |
|---|---|---|
| NAT gateway | ~$32/mo + data | `dev` has 1, `prod` 2 |
| Application Load Balancer | ~$16/mo + LCU | |
| Aurora Serverless v2 | ~$43/mo at the 0.5-ACU floor | scales up under load |
| CloudFront, SNS, CloudWatch, Lambda | pennies / pay-per-use | |

**Deploy → verify → destroy in one session ≈ a dollar or two. Leaving it up ≈ $90–100/mo.** Everything is
teardown-safe (`RemovalPolicy.DESTROY`, no deletion protection), so `cdk destroy` leaves nothing billable.

## Deploy steps

```sh
# 0. Region MUST be us-east-1 (the CLOUDFRONT-scope WAF is a us-east-1 global resource)
aws configure get region          # expect: us-east-1   (or set AWS_REGION=us-east-1)

# 1. one-time per account/region
npx cdk bootstrap

# 2. (optional) free, network-only smoke test — no NAT, no hourly charge
npx cdk deploy -c natGateways=0
npx cdk destroy

# 3. full dev deploy — then capture the screenshot + CloudFront URL
npx cdk deploy -c env=dev
#    - open the "<stack>-overview" CloudWatch dashboard, screenshot it to docs/
#    - hit the CloudFront URL from the deploy output
#    - (tasks need a minute to pull the image and pass health checks)

# 4. tear down in the SAME session
npx cdk destroy
```

## CI/CD deploy (OIDC, no stored keys) — before first use

- [ ] Create an IAM role trusted by GitHub's OIDC provider, scoped to **this repo** (and branch) and to the
      permissions `cdk deploy` needs.
- [ ] Set repo **variable** `AWS_DEPLOY_ROLE_ARN` to that role's ARN (a role ARN is not a secret).
- [ ] Add required reviewers to the `prod` **GitHub Environment**.
- [ ] **Pin the workflow's actions to commit SHAs** (`.github/workflows/deploy.yml`) before granting the role —
      a workflow that can assume AWS credentials is a supply-chain target.

## Before making the repo public

- [ ] Re-run the pre-flight secret/leakage scan above.
- [ ] Confirm `cdk.context.json` is still gitignored and untracked.
- [ ] Toggle public, then add a Tier-1 ruleset (restrict deletions + block force pushes) on the default branch.
