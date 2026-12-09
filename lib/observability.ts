import {
  aws_cloudwatch as cw,
  aws_cloudwatch_actions as cwActions,
  aws_ecs as ecs,
  aws_elasticloadbalancingv2 as elbv2,
  aws_rds as rds,
  aws_sns as sns,
  aws_sns_subscriptions as subs,
  Duration,
  Stack,
} from "aws-cdk-lib";
import { Construct } from "constructs";

export interface ObservabilityProps {
  readonly loadBalancer: elbv2.ApplicationLoadBalancer;
  readonly targetGroup: elbv2.ApplicationTargetGroup;
  readonly service: ecs.FargateService;
  readonly database: rds.DatabaseCluster;
  /** Optional email to subscribe to the alarm topic. */
  readonly alarmEmail?: string;
  /** p95 target latency (seconds) that trips the latency alarm. Default `2`. */
  readonly latencyThresholdSeconds?: number;
}

/**
 * The observability tier: CloudWatch alarms on the health of each layer, all wired to one SNS topic, plus a
 * single dashboard that shows the whole stack at a glance — all defined as code.
 *
 * Design choices (kept deliberately boring and legible):
 * - **One topic, every alarm.** Alarms notify (and clear) through a single SNS topic; subscribe an email via
 *   context. One place to point a pager or a chat webhook later.
 * - **Alarm on what actually signals trouble:** ALB 5xx (we're failing requests), unhealthy targets (the app
 *   is down), high p95 latency (we're slow), and high DB connections (the pool is saturating).
 * - **Fail-closed on health.** The unhealthy-targets alarm treats *missing* data as breaching — "I can't
 *   tell if the app is healthy" is itself worth waking up for. The noisier metrics treat missing as OK.
 * - **A dashboard a human reads top to bottom:** requests + errors, latency, target health, service
 *   CPU/memory, database load — the four tiers on one page.
 */
export class Observability extends Construct {
  readonly alarmTopic: sns.Topic;
  readonly dashboard: cw.Dashboard;

  constructor(scope: Construct, id: string, props: ObservabilityProps) {
    super(scope, id);

    this.alarmTopic = new sns.Topic(this, "Alarms", {
      displayName: "aws-reference-stack alarms",
    });
    if (props.alarmEmail) {
      this.alarmTopic.addSubscription(new subs.EmailSubscription(props.alarmEmail));
    }
    const notify = new cwActions.SnsAction(this.alarmTopic);

    // --- metrics, one per signal ---
    const requests = props.loadBalancer.metrics.requestCount({ period: Duration.minutes(5) });
    const elb5xx = props.loadBalancer.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, {
      period: Duration.minutes(5),
    });
    const unhealthy = props.targetGroup.metrics.unhealthyHostCount({
      period: Duration.minutes(1),
      statistic: "Maximum",
    });
    const healthy = props.targetGroup.metrics.healthyHostCount({
      period: Duration.minutes(1),
      statistic: "Minimum",
    });
    const latency = props.targetGroup.metrics.targetResponseTime({
      period: Duration.minutes(5),
      statistic: "p95",
    });
    const cpu = props.service.metricCpuUtilization({ period: Duration.minutes(5) });
    const memory = props.service.metricMemoryUtilization({ period: Duration.minutes(5) });
    const dbConnections = props.database.metricDatabaseConnections({
      period: Duration.minutes(5),
      statistic: "Maximum",
    });
    const dbCapacity = props.database.metricServerlessDatabaseCapacity({ period: Duration.minutes(5) });

    // --- alarms ---
    const alarms = [
      new cw.Alarm(this, "Alb5xx", {
        metric: elb5xx,
        threshold: 5,
        evaluationPeriods: 1,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
        alarmDescription: "ALB is returning 5xx responses",
      }),
      new cw.Alarm(this, "UnhealthyTargets", {
        metric: unhealthy,
        threshold: 1,
        evaluationPeriods: 2,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        // Fail closed: no data means we can't confirm health, which is itself alarm-worthy.
        treatMissingData: cw.TreatMissingData.BREACHING,
        alarmDescription: "One or more targets are failing health checks",
      }),
      new cw.Alarm(this, "HighLatency", {
        metric: latency,
        threshold: props.latencyThresholdSeconds ?? 2,
        evaluationPeriods: 3,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
        alarmDescription: "p95 target response time is high",
      }),
      new cw.Alarm(this, "DbConnections", {
        metric: dbConnections,
        threshold: 80,
        evaluationPeriods: 3,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
        alarmDescription: "Aurora connection count is high",
      }),
    ];
    for (const alarm of alarms) {
      alarm.addAlarmAction(notify);
      alarm.addOkAction(notify);
    }

    // --- dashboard: the whole stack on one page, top (edge) to bottom (data) ---
    this.dashboard = new cw.Dashboard(this, "Dashboard", {
      dashboardName: `${Stack.of(this).stackName}-overview`,
    });
    this.dashboard.addWidgets(
      new cw.GraphWidget({ title: "ALB requests & 5xx", left: [requests], right: [elb5xx], width: 12 }),
      new cw.GraphWidget({ title: "Target p95 latency (s)", left: [latency], width: 12 }),
    );
    this.dashboard.addWidgets(
      new cw.GraphWidget({ title: "Target health", left: [healthy, unhealthy], width: 12 }),
      new cw.GraphWidget({ title: "Service CPU & memory (%)", left: [cpu, memory], width: 12 }),
    );
    this.dashboard.addWidgets(
      new cw.GraphWidget({ title: "Aurora connections", left: [dbConnections], width: 12 }),
      new cw.GraphWidget({ title: "Aurora capacity (ACU)", left: [dbCapacity], width: 12 }),
    );
    this.dashboard.addWidgets(new cw.AlarmStatusWidget({ title: "Alarm status", alarms, width: 24 }));
  }
}
