#!/usr/bin/env bash
set -euo pipefail
: "${STACK_NAME:?}" "${IMAGE_REGISTRY:?}" "${IMAGE_TAG:?}" "${DATABASE_SECRET_ARN:?}" "${WEBHOOK_SECRET_ARN:?}"
: "${CERTIFICATE_ARN:?}" "${PUBLIC_DOMAIN:?}" "${HOSTED_ZONE_ID:?}"
workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
node infra/aws/stack.mjs > "$workdir/template.json"

deploy() {
  aws cloudformation deploy --stack-name "$STACK_NAME" --template-file "$workdir/template.json" \
    --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --no-fail-on-empty-changeset \
    --parameter-overrides "ImageRegistry=$IMAGE_REGISTRY" "ImageTag=$IMAGE_TAG" \
      "DatabaseSecretArn=$DATABASE_SECRET_ARN" "WebhookSecretArn=$WEBHOOK_SECRET_ARN" \
      "CertificateArn=$CERTIFICATE_ARN" "PublicDomain=$PUBLIC_DOMAIN" "HostedZoneId=$HOSTED_ZONE_ID" "DesiredCount=$1"
}

if ! aws cloudformation describe-stacks --stack-name "$STACK_NAME" > "$workdir/stack.json" 2> "$workdir/describe-error"; then
  if ! grep -q 'does not exist' "$workdir/describe-error"; then
    cat "$workdir/describe-error" >&2
    exit 1
  fi
  deploy 0
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" > "$workdir/stack.json"
fi

output() {
  node -e 'const value = require(process.argv[1]).Stacks[0].Outputs.find((item) => item.OutputKey === process.argv[2])?.OutputValue; if (!value) process.exit(1); console.log(value)' "$workdir/stack.json" "$1"
}
cluster="$(output Cluster)"
aws ecs describe-task-definition --task-definition "$(output MigrationTask)" > "$workdir/migration-definition.json"
node - "$workdir/migration-definition.json" "$workdir/register.json" <<'NODE'
const fs = require('node:fs');
const source = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).taskDefinition;
const allowed = ['family', 'taskRoleArn', 'executionRoleArn', 'networkMode', 'containerDefinitions', 'volumes', 'placementConstraints', 'requiresCompatibilities', 'cpu', 'memory', 'runtimePlatform'];
const task = Object.fromEntries(allowed.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
task.containerDefinitions[0].image = process.env.IMAGE_REGISTRY + '/ecom/order-service:' + process.env.IMAGE_TAG;
fs.writeFileSync(process.argv[3], JSON.stringify(task));
NODE
definition="$(aws ecs register-task-definition --cli-input-json "file://$workdir/register.json" --query taskDefinition.taskDefinitionArn --output text)"
task="$(aws ecs run-task --cluster "$cluster" --task-definition "$definition" --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$(output SubnetA),$(output SubnetB)],securityGroups=[$(output ServiceSecurity)],assignPublicIp=ENABLED}" \
  --query 'tasks[0].taskArn' --output text)"
if [ -z "$task" ] || [ "$task" = None ]; then
  echo 'ECS could not start the migration task.' >&2
  exit 1
fi
aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
status="$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task" --query 'tasks[0].containers[0].exitCode' --output text)"
if [ "$status" != 0 ]; then
  echo 'Migration failed. The existing services remain on their current images. Check the ECS migration logs.' >&2
  exit 1
fi
deploy 1
aws cloudformation describe-stacks --stack-name "$STACK_NAME" --query 'Stacks[0].Outputs[?OutputKey==`Url`].OutputValue' --output text
