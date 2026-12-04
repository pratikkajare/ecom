const ref = (name) => ({ Ref: name });
const attr = (name, field) => ({ 'Fn::GetAtt': [name, field] });
const sub = (value) => ({ 'Fn::Sub': value });
const services = [
  ['Web', 'web', 3000], ['Gateway', 'api-gateway', 3001], ['Catalog', 'catalog-service', 3002],
  ['Inventory', 'inventory-service', 3003], ['Order', 'order-service', 3004], ['Payment', 'payment-service', 3005],
  ['Identity', 'identity-service', 3006], ['Notification', 'notification-service', 3007],
];
const resources = {};
const resource = (name, Type, Properties, other = {}) => { resources[name] = { Type, Properties, ...other }; };
const zones = { 'Fn::GetAZs': '' };

resource('Vpc', 'AWS::EC2::VPC', { CidrBlock: '10.83.0.0/16', EnableDnsSupport: true, EnableDnsHostnames: true });
resource('Internet', 'AWS::EC2::InternetGateway', {});
resource('VpcInternet', 'AWS::EC2::VPCGatewayAttachment', { VpcId: ref('Vpc'), InternetGatewayId: ref('Internet') });
resource('Routes', 'AWS::EC2::RouteTable', { VpcId: ref('Vpc') });
resource('PublicRoute', 'AWS::EC2::Route', {
  RouteTableId: ref('Routes'), DestinationCidrBlock: '0.0.0.0/0', GatewayId: ref('Internet'),
}, { DependsOn: 'VpcInternet' });
for (const [index, suffix] of ['A', 'B'].entries()) {
  resource('Subnet' + suffix, 'AWS::EC2::Subnet', {
    VpcId: ref('Vpc'), CidrBlock: '10.83.' + index + '.0/24', AvailabilityZone: { 'Fn::Select': [index, zones] },
  });
  resource('SubnetRoutes' + suffix, 'AWS::EC2::SubnetRouteTableAssociation', {
    SubnetId: ref('Subnet' + suffix), RouteTableId: ref('Routes'),
  });
}
resource('LoadBalancerSecurity', 'AWS::EC2::SecurityGroup', {
  GroupDescription: 'Public HTTPS', VpcId: ref('Vpc'),
  SecurityGroupIngress: [{ IpProtocol: 'tcp', FromPort: 443, ToPort: 443, CidrIp: '0.0.0.0/0' }],
});
resource('ServiceSecurity', 'AWS::EC2::SecurityGroup', { GroupDescription: 'Application tasks', VpcId: ref('Vpc') });
for (const [name, source, from, to] of [
  ['WebAccess', 'LoadBalancerSecurity', 3000, 3000], ['InternalAccess', 'ServiceSecurity', 3000, 3007],
]) {
  resource(name, 'AWS::EC2::SecurityGroupIngress', {
    GroupId: ref('ServiceSecurity'), SourceSecurityGroupId: ref(source), IpProtocol: 'tcp', FromPort: from, ToPort: to,
  });
}
resource('LoadBalancer', 'AWS::ElasticLoadBalancingV2::LoadBalancer', {
  Subnets: [ref('SubnetA'), ref('SubnetB')], SecurityGroups: [ref('LoadBalancerSecurity')], Scheme: 'internet-facing',
}, { DependsOn: ['PublicRoute', 'SubnetRoutesA', 'SubnetRoutesB'] });
resource('WebTargets', 'AWS::ElasticLoadBalancingV2::TargetGroup', {
  Port: 3000, Protocol: 'HTTP', TargetType: 'ip', VpcId: ref('Vpc'), HealthCheckPath: '/health',
});
resource('TlsListener', 'AWS::ElasticLoadBalancingV2::Listener', {
  LoadBalancerArn: ref('LoadBalancer'), Port: 443, Protocol: 'HTTPS',
  Certificates: [{ CertificateArn: ref('CertificateArn') }], DefaultActions: [{ Type: 'forward', TargetGroupArn: ref('WebTargets') }],
});
resource('Domain', 'AWS::Route53::RecordSet', {
  HostedZoneId: ref('HostedZoneId'), Name: ref('PublicDomain'), Type: 'A',
  AliasTarget: { DNSName: attr('LoadBalancer', 'DNSName'), HostedZoneId: attr('LoadBalancer', 'CanonicalHostedZoneID') },
});
resource('Cluster', 'AWS::ECS::Cluster', { ClusterSettings: [{ Name: 'containerInsights', Value: 'enabled' }] });
resource('Discovery', 'AWS::ServiceDiscovery::PrivateDnsNamespace', { Name: 'ecom.local', Vpc: ref('Vpc') });

for (const kind of ['Outcomes', 'Notices']) {
  resource(kind + 'Dead', 'AWS::SQS::Queue', { SqsManagedSseEnabled: true, MessageRetentionPeriod: 1209600 });
  resource(kind, 'AWS::SQS::Queue', {
    SqsManagedSseEnabled: true, VisibilityTimeout: 60,
    RedrivePolicy: { deadLetterTargetArn: attr(kind + 'Dead', 'Arn'), maxReceiveCount: 5 },
  });
  resource(kind + 'Alarm', 'AWS::CloudWatch::Alarm', {
    Namespace: 'AWS/SQS', MetricName: 'ApproximateNumberOfMessagesVisible', Statistic: 'Maximum', Period: 60,
    EvaluationPeriods: 1, Threshold: 1, ComparisonOperator: 'GreaterThanOrEqualToThreshold', TreatMissingData: 'notBreaching',
    Dimensions: [{ Name: 'QueueName', Value: attr(kind + 'Dead', 'QueueName') }],
    AlarmActions: [ref('Alerts')],
  });
}
resource('Alerts', 'AWS::SNS::Topic', {});
resource('GatewayErrors', 'AWS::CloudWatch::Alarm', {
  Namespace: 'AWS/ApplicationELB', MetricName: 'HTTPCode_Target_5XX_Count', Statistic: 'Sum', Period: 60,
  EvaluationPeriods: 2, Threshold: 5, ComparisonOperator: 'GreaterThanOrEqualToThreshold', TreatMissingData: 'notBreaching',
  Dimensions: [{ Name: 'LoadBalancer', Value: attr('LoadBalancer', 'LoadBalancerFullName') }],
  AlarmActions: [ref('Alerts')],
});
resource('WebUnhealthy', 'AWS::CloudWatch::Alarm', {
  Namespace: 'AWS/ApplicationELB', MetricName: 'UnHealthyHostCount', Statistic: 'Maximum', Period: 60,
  EvaluationPeriods: 2, Threshold: 1, ComparisonOperator: 'GreaterThanOrEqualToThreshold', TreatMissingData: 'notBreaching',
  Dimensions: [
    { Name: 'LoadBalancer', Value: attr('LoadBalancer', 'LoadBalancerFullName') },
    { Name: 'TargetGroup', Value: attr('WebTargets', 'TargetGroupFullName') },
  ],
  AlarmActions: [ref('Alerts')],
});

const assumeEcs = { Version: '2012-10-17', Statement: [{
  Effect: 'Allow', Principal: { Service: 'ecs-tasks.amazonaws.com' }, Action: 'sts:AssumeRole',
}] };
const policy = (PolicyName, Statement) => ({ PolicyName, PolicyDocument: { Version: '2012-10-17', Statement } });
resource('ExecutionRole', 'AWS::IAM::Role', {
  AssumeRolePolicyDocument: assumeEcs,
  ManagedPolicyArns: [sub('arn:${AWS::Partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy')],
  Policies: [policy('RuntimeSecrets', [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue',
    Resource: [ref('DatabaseSecretArn'), ref('WebhookSecretArn')] }])],
});
const queueAccess = (kind, actions) => ({ Effect: 'Allow', Action: actions.map((action) => 'sqs:' + action), Resource: attr(kind, 'Arn') });
for (const [service, permissions] of [
  ['Order', [queueAccess('Outcomes', ['ReceiveMessage', 'DeleteMessage']), queueAccess('Notices', ['SendMessage'])]],
  ['Payment', [queueAccess('Outcomes', ['SendMessage']), queueAccess('Notices', ['SendMessage'])]],
  ['Notification', [queueAccess('Notices', ['ReceiveMessage', 'DeleteMessage'])]],
]) {
  resource(service + 'Role', 'AWS::IAM::Role', { AssumeRolePolicyDocument: assumeEcs, Policies: [policy('Queues', permissions)] });
}

const origins = Object.fromEntries(services.slice(1).map(([label, service, port]) => [
  label === 'Gateway' ? 'GATEWAY_URL' : label.toUpperCase() + '_SERVICE_URL', 'http://' + service + '.ecom.local:' + port,
]));
const image = (name) => sub('${ImageRegistry}/ecom/' + name + ':${ImageTag}');
const tasks = {
  RequiresCompatibilities: ['FARGATE'], NetworkMode: 'awsvpc', Cpu: '256', Memory: '512',
  ExecutionRoleArn: attr('ExecutionRole', 'Arn'),
};
const container = (label, name) => ({
  Name: name, Image: image(name), Essential: true,
  LogConfiguration: { LogDriver: 'awslogs', Options: {
    'awslogs-group': ref(label + 'Logs'), 'awslogs-region': ref('AWS::Region'), 'awslogs-stream-prefix': name,
  } },
});
const network = { AwsvpcConfiguration: {
  AssignPublicIp: 'ENABLED', Subnets: [ref('SubnetA'), ref('SubnetB')], SecurityGroups: [ref('ServiceSecurity')],
} };
for (const [label, name, port] of services) {
  resource(label + 'Logs', 'AWS::Logs::LogGroup', { RetentionInDays: 14 });
  resource(label + 'Discovery', 'AWS::ServiceDiscovery::Service', {
    Name: name, NamespaceId: ref('Discovery'), DnsConfig: { RoutingPolicy: 'MULTIVALUE', DnsRecords: [{ Type: 'A', TTL: 10 }] },
  });
  const secrets = ['Web', 'Gateway'].includes(label) ? [] : [{ Name: 'DATABASE_URL', ValueFrom: ref('DatabaseSecretArn') }];
  if (label === 'Payment') secrets.push({ Name: 'PAYMENT_WEBHOOK_SECRET', ValueFrom: ref('WebhookSecretArn') });
  const environment = { ...origins, HOST: '0.0.0.0', SECURE_COOKIES: '1' };
  if (['Order', 'Payment'].includes(label)) environment.PAYMENT_EVENTS_QUEUE_URL = ref('Outcomes');
  if (['Order', 'Payment', 'Notification'].includes(label)) environment.NOTIFICATION_QUEUE_URL = ref('Notices');
  const definition = {
    ...tasks,
    ...(resources[label + 'Role'] ? { TaskRoleArn: attr(label + 'Role', 'Arn') } : {}),
    ContainerDefinitions: [{
      ...container(label, name),
      PortMappings: [{ ContainerPort: port }],
      Environment: Object.entries(environment).map(([Name, Value]) => ({ Name, Value })),
      Secrets: secrets,
      HealthCheck: { Command: ['CMD', 'node', '-e',
        'fetch("http://127.0.0.1:' + port + (secrets.length ? '/health/ready' : '/health') + '").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'],
        Interval: 20, Timeout: 10, Retries: 3, StartPeriod: 40 },
    }],
  };
  resource(label + 'Task', 'AWS::ECS::TaskDefinition', definition);
  resource(label + 'Service', 'AWS::ECS::Service', {
    Cluster: ref('Cluster'), DesiredCount: ref('DesiredCount'), LaunchType: 'FARGATE', TaskDefinition: ref(label + 'Task'),
    NetworkConfiguration: network, ServiceRegistries: [{ RegistryArn: attr(label + 'Discovery', 'Arn') }],
    DeploymentConfiguration: { DeploymentCircuitBreaker: { Enable: true, Rollback: true } },
    ...(label === 'Web' ? { LoadBalancers: [{ ContainerName: name, ContainerPort: port, TargetGroupArn: ref('WebTargets') }] } : {}),
  }, { DependsOn: ['PublicRoute', 'SubnetRoutesA', 'SubnetRoutesB', ...(label === 'Web' ? ['TlsListener'] : [])] });
}
resource('MigrationLogs', 'AWS::Logs::LogGroup', { RetentionInDays: 14 });
resource('MigrationTask', 'AWS::ECS::TaskDefinition', {
  ...tasks, ContainerDefinitions: [{
    ...container('Migration', 'order-service'), Command: ['pnpm', 'migrate'],
    Secrets: [{ Name: 'DATABASE_URL', ValueFrom: ref('DatabaseSecretArn') }],
  }],
});
resource('Dashboard', 'AWS::CloudWatch::Dashboard', {
  DashboardBody: { 'Fn::ToJsonString': { widgets: [
    { type: 'metric', width: 12, height: 6, properties: {
      title: 'Storefront latency and errors', region: ref('AWS::Region'),
      metrics: [
        ['AWS/ApplicationELB', 'TargetResponseTime', 'LoadBalancer', attr('LoadBalancer', 'LoadBalancerFullName'), { stat: 'p95' }],
        ['AWS/ApplicationELB', 'HTTPCode_Target_5XX_Count', 'LoadBalancer', attr('LoadBalancer', 'LoadBalancerFullName'), { stat: 'Sum', yAxis: 'right' }],
      ],
    } },
    { type: 'metric', x: 12, width: 12, height: 6, properties: {
      title: 'Queue backlog', region: ref('AWS::Region'), stat: 'Maximum',
      metrics: ['Outcomes', 'Notices', 'OutcomesDead', 'NoticesDead'].map((queue) =>
        ['AWS/SQS', 'ApproximateNumberOfMessagesVisible', 'QueueName', attr(queue, 'QueueName')]),
    } },
  ] } },
});

const parameters = Object.fromEntries(['ImageRegistry', 'ImageTag', 'DatabaseSecretArn', 'WebhookSecretArn', 'CertificateArn', 'PublicDomain', 'HostedZoneId'].map((name) => [name, { Type: 'String', MinLength: 1 }]));
parameters.DesiredCount = { Type: 'Number', MinValue: 0, MaxValue: 3, Default: 1 };
const outputs = {
  Cluster: ref('Cluster'), MigrationTask: ref('MigrationTask'), SubnetA: ref('SubnetA'), SubnetB: ref('SubnetB'),
  ServiceSecurity: ref('ServiceSecurity'), AlertsTopic: ref('Alerts'), Url: sub('https://${PublicDomain}'),
};
const template = {
  AWSTemplateFormatVersion: '2010-09-09', Transform: 'AWS::LanguageExtensions',
  Description: 'Form and Field storefront and Neon-backed ECS services',
  Parameters: parameters, Resources: resources,
  Outputs: Object.fromEntries(Object.entries(outputs).map(([name, Value]) => [name, { Value }])),
};
console.log(JSON.stringify(template));
