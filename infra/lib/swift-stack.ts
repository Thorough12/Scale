// Swift on AWS.
//
//   Browser ──HTTPS──▶ CloudFront ──(private VPC origin)──▶ internal ALB ─┬─ /api/* ─▶ API (Fargate, 2 tasks)
//                                                                      └─ /*     ─▶ Web (nginx, Fargate)
//   API + Worker ─▶ RDS PostgreSQL (encrypted, TLS)   ─▶ ElastiCache Redis (TLS + AUTH)   ─▶ EFS (photos, encrypted)
//
// Every service used here is HIPAA-eligible under the AWS Business Associate Addendum.
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as elasticache from 'aws-cdk-lib/aws-elasticache';
import * as efs from 'aws-cdk-lib/aws-efs';
import * as sm from 'aws-cdk-lib/aws-secretsmanager';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as cr from 'aws-cdk-lib/custom-resources';

export interface SwiftStackProps extends cdk.StackProps {
  agencyName: string;
  adminEmail: string;
  timezone: string;
  /** Shown on the public privacy policy and text-alert terms pages. */
  contactEmail?: string;
  /** Protect data from accidental deletion (deletion protection, retained secrets and storage). */
  production: boolean;
}

export class SwiftStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: SwiftStackProps) {
    super(scope, id, props);
    if (!props.adminEmail) throw new Error('Set the first admin email: -c adminEmail=you@agency.com');
    const keep = props.production ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;
    const repoRoot = path.resolve(__dirname, '../..');

    // ---------------- network ----------------
    // No NAT gateway (saves ~$32/month): app tasks sit in public subnets with public IPs for outbound calls
    // (Twilio, translation, image pulls) but accept traffic only from the load balancer. Data stores are in
    // isolated subnets with no internet route at all.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2, natGateways: 0,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'private', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });
    const isolated = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };
    const tasksSg = new ec2.SecurityGroup(this, 'TasksSg', { vpc, description: 'Swift app tasks' });
    const albSg = new ec2.SecurityGroup(this, 'AlbSg', { vpc, description: 'Swift internal load balancer' });
    // CloudFront's VPC origin connects from CloudFront's origin-facing addresses, published as an AWS-managed
    // prefix list. Its ID differs by region, so look it up at deploy time.
    const cfPrefixList = new cr.AwsCustomResource(this, 'CloudFrontPrefixList', {
      onUpdate: {
        service: 'EC2', action: 'describeManagedPrefixLists',
        parameters: { Filters: [{ Name: 'prefix-list-name', Values: ['com.amazonaws.global.cloudfront.origin-facing'] }] },
        physicalResourceId: cr.PhysicalResourceId.of('cloudfront-origin-facing'),
        outputPaths: ['PrefixLists.0.PrefixListId'],
      },
      policy: cr.AwsCustomResourcePolicy.fromSdkCalls({ resources: cr.AwsCustomResourcePolicy.ANY_RESOURCE }),
      installLatestAwsSdk: false,
    });
    albSg.addIngressRule(ec2.Peer.prefixList(cfPrefixList.getResponseField('PrefixLists.0.PrefixListId')), ec2.Port.tcp(80), 'CloudFront (VPC origin)');

    // ---------------- secrets ----------------
    const phiKey = new sm.Secret(this, 'PhiEncryptionKey', {
      description: 'Swift: passphrase for the PHI field-encryption key. Losing it makes encrypted records unreadable.',
      generateSecretString: { secretStringTemplate: '{}', generateStringKey: 'passphrase', passwordLength: 64, excludePunctuation: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    const redisToken = new sm.Secret(this, 'RedisAuthToken', {
      description: 'Swift: Redis AUTH token',
      generateSecretString: { secretStringTemplate: '{}', generateStringKey: 'token', passwordLength: 64, excludePunctuation: true },
      removalPolicy: keep,
    });
    const adminLogin = new sm.Secret(this, 'FirstAdminLogin', {
      description: `Swift: first admin sign-in (${props.adminEmail}). Temporary: must be changed at first sign-in.`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ email: props.adminEmail }), generateStringKey: 'password',
        passwordLength: 20, requireEachIncludedType: true, excludeCharacters: '"\'`\\/@ ',
      },
      removalPolicy: keep,
    });
    // Optional integrations. Fill in from the Secrets Manager console, then restart the services.
    const integrations = new sm.Secret(this, 'Integrations', {
      description: 'Swift: text-message and phone settings. AWS_SMS_FROM = your registered AWS End User Messaging number. Edit in the console, then restart the services.',
      secretObjectValue: {
        AWS_SMS_FROM: cdk.SecretValue.unsafePlainText(''),
        TWILIO_ACCOUNT_SID: cdk.SecretValue.unsafePlainText(''),
        TWILIO_AUTH_TOKEN: cdk.SecretValue.unsafePlainText(''),
        TWILIO_FROM_NUMBER: cdk.SecretValue.unsafePlainText(''),
      },
      removalPolicy: keep,
    });

    // ---------------- PostgreSQL ----------------
    const db = new rds.DatabaseInstance(this, 'Database', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc, vpcSubnets: isolated,
      credentials: rds.Credentials.fromGeneratedSecret('swift'),
      databaseName: 'swift',
      storageEncrypted: true,
      allocatedStorage: 20, maxAllocatedStorage: 200,
      backupRetention: cdk.Duration.days(14),
      deletionProtection: props.production,
      removalPolicy: props.production ? cdk.RemovalPolicy.SNAPSHOT : cdk.RemovalPolicy.DESTROY,
      parameters: { 'rds.force_ssl': '1' },
      autoMinorVersionUpgrade: true,
    });
    db.connections.allowDefaultPortFrom(tasksSg, 'App tasks');

    // ---------------- Redis ----------------
    const redisSg = new ec2.SecurityGroup(this, 'RedisSg', { vpc, description: 'Swift Redis' });
    redisSg.addIngressRule(tasksSg, ec2.Port.tcp(6379), 'App tasks');
    const redisSubnets = new elasticache.CfnSubnetGroup(this, 'RedisSubnets', {
      description: 'Swift Redis', subnetIds: vpc.isolatedSubnets.map((s) => s.subnetId),
    });
    // BullMQ needs Redis to never evict keys.
    const redisParams = new elasticache.CfnParameterGroup(this, 'RedisParams', {
      cacheParameterGroupFamily: 'redis7', description: 'Swift Redis', properties: { 'maxmemory-policy': 'noeviction' },
    });
    const redis = new elasticache.CfnReplicationGroup(this, 'Redis', {
      replicationGroupDescription: 'Swift queues and live events',
      engine: 'redis', engineVersion: '7.1', cacheNodeType: 'cache.t4g.micro',
      numCacheClusters: 1, automaticFailoverEnabled: false,
      transitEncryptionEnabled: true, atRestEncryptionEnabled: true,
      authToken: redisToken.secretValueFromJson('token').unsafeUnwrap(), // CloudFormation dynamic reference, not plaintext
      cacheSubnetGroupName: redisSubnets.ref, cacheParameterGroupName: redisParams.ref,
      securityGroupIds: [redisSg.securityGroupId], port: 6379,
    });

    // ---------------- photo storage ----------------
    const uploads = new efs.FileSystem(this, 'Uploads', {
      vpc, vpcSubnets: isolated, encrypted: true, removalPolicy: keep,
      lifecyclePolicy: efs.LifecyclePolicy.AFTER_30_DAYS,
    });
    uploads.connections.allowDefaultPortFrom(tasksSg, 'App tasks');
    const uploadsAp = uploads.addAccessPoint('UploadsAccess', {
      path: '/uploads', posixUser: { uid: '1000', gid: '1000' },
      createAcl: { ownerUid: '1000', ownerGid: '1000', permissions: '700' },
    });

    // ---------------- load balancer + CDN ----------------
    const alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc, internetFacing: false, vpcSubnets: isolated, securityGroup: albSg, idleTimeout: cdk.Duration.seconds(120),
    });
    const listener = alb.addListener('Http', { port: 80, open: false });

    const origin = origins.VpcOrigin.withApplicationLoadBalancer(alb, {
      httpPort: 80, protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY, readTimeout: cdk.Duration.seconds(60),
    });
    const cdn = new cloudfront.Distribution(this, 'Cdn', {
      comment: 'Swift',
      defaultBehavior: {
        origin, viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED, compress: true,
      },
      additionalBehaviors: {
        '/api/*': {
          origin, viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED, // never cache PHI
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL, compress: false, // streaming live events
        },
      },
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
    });
    const publicUrl = `https://${cdn.distributionDomainName}`;

    // ---------------- containers ----------------
    const cluster = new ecs.Cluster(this, 'Cluster', { vpc });
    const exclude = ['**/node_modules', 'infra/cdk.out', '.git', '**/dist', '**/dist-demo', '**/data', '**/data-test'];
    const apiImage = ecs.ContainerImage.fromAsset(repoRoot, { file: 'apps/api/Dockerfile', platform: Platform.LINUX_AMD64, exclude });
    const webImage = ecs.ContainerImage.fromAsset(repoRoot, { file: 'apps/web/Dockerfile', platform: Platform.LINUX_AMD64, exclude });
    const logGroup = new logs.LogGroup(this, 'Logs', { retention: logs.RetentionDays.SIX_YEARS, removalPolicy: keep });
    const platform = { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX };

    const env: Record<string, string> = {
      NODE_ENV: 'production', PORT: '4000', PUBLIC_URL: publicUrl, TRUST_PROXY: '2', TIMEZONE: props.timezone, LOG_LEVEL: 'info',
      DB_HOST: db.dbInstanceEndpointAddress, DB_PORT: db.dbInstanceEndpointPort, DB_NAME: 'swift', DB_CA_FILE: '/etc/ssl/rds-global-bundle.pem',
      REDIS_HOST: redis.attrPrimaryEndPointAddress, REDIS_PORT: '6379',
      UPLOAD_DIR: '/data/uploads', REQUIRE_MFA_FOR_ADMINS: 'true', GEOCODER: 'census', DEMO_LOGINS: 'false',
      // Amazon Translate and AWS End User Messaging are HIPAA-eligible under the AWS BAA.
      AWS_REGION: this.region, TRANSLATE_PROVIDER: 'aws', SMS_PROVIDER: 'auto',
      ...(props.contactEmail ? { LEGAL_CONTACT_EMAIL: props.contactEmail } : {}),
    };
    const secrets: Record<string, ecs.Secret> = {
      DB_USER: ecs.Secret.fromSecretsManager(db.secret!, 'username'),
      DB_PASSWORD: ecs.Secret.fromSecretsManager(db.secret!, 'password'),
      REDIS_AUTH_TOKEN: ecs.Secret.fromSecretsManager(redisToken, 'token'),
      PHI_KEY_PASSPHRASE: ecs.Secret.fromSecretsManager(phiKey, 'passphrase'),
      ...Object.fromEntries(['AWS_SMS_FROM', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER']
        .map((k) => [k, ecs.Secret.fromSecretsManager(integrations, k)])),
    };
    const uploadsVolume: ecs.Volume = {
      name: 'uploads',
      efsVolumeConfiguration: { fileSystemId: uploads.fileSystemId, transitEncryption: 'ENABLED', authorizationConfig: { accessPointId: uploadsAp.accessPointId, iam: 'ENABLED' } },
    };

    // API
    const apiTask = new ecs.FargateTaskDefinition(this, 'ApiTask', { cpu: 512, memoryLimitMiB: 1024, runtimePlatform: platform, volumes: [uploadsVolume] });
    const apiContainer = apiTask.addContainer('api', {
      image: apiImage, environment: env, secrets, portMappings: [{ containerPort: 4000 }],
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'api' }),
    });
    apiContainer.addMountPoints({ containerPath: '/data/uploads', sourceVolume: 'uploads', readOnly: false });
    uploads.grant(apiTask.taskRole, 'elasticfilesystem:ClientMount', 'elasticfilesystem:ClientWrite');
    // Message translation (Comprehend detects the source language when it isn't given)
    apiTask.addToTaskRolePolicy(new iam.PolicyStatement({ actions: ['translate:TranslateText', 'comprehend:DetectDominantLanguage'], resources: ['*'] }));
    const api = new ecs.FargateService(this, 'Api', {
      cluster, taskDefinition: apiTask, desiredCount: 2, assignPublicIp: true, vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [tasksSg], circuitBreaker: { rollback: true }, minHealthyPercent: 50, healthCheckGracePeriod: cdk.Duration.seconds(120),
    });

    // Worker: applies database migrations and first-run setup, then runs call-out timers and SMS/voice jobs.
    const workerTask = new ecs.FargateTaskDefinition(this, 'WorkerTask', { cpu: 256, memoryLimitMiB: 512, runtimePlatform: platform });
    workerTask.addContainer('worker', {
      image: apiImage, command: ['sh', '-c', 'node dist/db/migrate.js && exec node dist/worker.js'],
      environment: { ...env, BOOTSTRAP_AGENCY_NAME: props.agencyName, BOOTSTRAP_ADMIN_EMAIL: props.adminEmail },
      secrets: { ...secrets, BOOTSTRAP_ADMIN_PASSWORD: ecs.Secret.fromSecretsManager(adminLogin, 'password') },
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'worker' }),
    });
    // Shift alerts by text message
    workerTask.addToTaskRolePolicy(new iam.PolicyStatement({ actions: ['sms-voice:SendTextMessage'], resources: ['*'] }));
    new ecs.FargateService(this, 'Worker', {
      cluster, taskDefinition: workerTask, desiredCount: 1, assignPublicIp: true, vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [tasksSg], circuitBreaker: { rollback: true }, minHealthyPercent: 0,
    });

    // Web (static React app)
    const webTask = new ecs.FargateTaskDefinition(this, 'WebTask', { cpu: 256, memoryLimitMiB: 512, runtimePlatform: platform });
    webTask.addContainer('web', {
      image: webImage, portMappings: [{ containerPort: 8080 }],
      environment: { API_UPSTREAM: '127.0.0.1:9' }, // /api is routed by the load balancer, not nginx
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'web' }),
    });
    const web = new ecs.FargateService(this, 'Web', {
      cluster, taskDefinition: webTask, desiredCount: 1, assignPublicIp: true, vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [tasksSg], circuitBreaker: { rollback: true }, minHealthyPercent: 0,
    });

    listener.addTargets('WebTargets', {
      port: 8080, protocol: elbv2.ApplicationProtocol.HTTP, targets: [web],
      healthCheck: { path: '/', healthyHttpCodes: '200' }, deregistrationDelay: cdk.Duration.seconds(15),
    });
    listener.addTargets('ApiTargets', {
      priority: 10, conditions: [elbv2.ListenerCondition.pathPatterns(['/api/*'])],
      port: 4000, protocol: elbv2.ApplicationProtocol.HTTP, targets: [api],
      healthCheck: { path: '/api/health', healthyHttpCodes: '200', interval: cdk.Duration.seconds(15) }, deregistrationDelay: cdk.Duration.seconds(30),
    });

    // ---------------- outputs ----------------
    new cdk.CfnOutput(this, 'AppUrl', { value: publicUrl, description: 'Open this to sign in' });
    new cdk.CfnOutput(this, 'FirstAdminEmail', { value: props.adminEmail });
    new cdk.CfnOutput(this, 'FirstAdminPasswordSecret', {
      value: adminLogin.secretName,
      description: 'Secrets Manager → this secret → "Retrieve secret value" shows the temporary password',
    });
    new cdk.CfnOutput(this, 'IntegrationsSecret', { value: integrations.secretName, description: 'Put your AWS text-message number (AWS_SMS_FROM) here, or Twilio keys' });
    new cdk.CfnOutput(this, 'SmsTermsUrl', { value: `${publicUrl}/api/legal/sms-terms`, description: 'Text-alert terms (for carrier registration)' });
    new cdk.CfnOutput(this, 'PrivacyPolicyUrl', { value: `${publicUrl}/api/legal/privacy`, description: 'Privacy policy (for carrier registration)' });
    new cdk.CfnOutput(this, 'LogGroup', { value: logGroup.logGroupName });
  }
}
