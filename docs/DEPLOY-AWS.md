# Deploying Swift to AWS

Swift deploys to your AWS account with one GitHub Actions workflow. There are no AWS keys to copy anywhere: GitHub gets short-lived access through OpenID Connect.

```
Browser ──HTTPS──▶ CloudFront ──private VPC origin──▶ internal load balancer ─┬─ /api ─▶ API (ECS Fargate × 2)
                                                                             └─ /    ─▶ Web (nginx, Fargate)
API + Worker ─▶ RDS PostgreSQL 16 (encrypted, TLS required)
             ─▶ ElastiCache Redis 7 (TLS + password, encrypted)
             ─▶ EFS (photos, encrypted)        Secrets Manager holds every password and key
```

The infrastructure code is in [`infra/lib/swift-stack.ts`](../infra/lib/swift-stack.ts) (AWS CDK, TypeScript).

## One-time setup (about 10 minutes)

1. **Sign the AWS Business Associate Addendum.** Do this before you store real patient data. In the AWS console, open **AWS Artifact** → **Agreements** → **AWS Business Associate Addendum** → accept. It's free.
2. **Let GitHub deploy to your account.**
   1. In the AWS console, open **CloudFormation** → **Create stack** → **With new resources** → **Upload a template file**.
   2. Choose [`infra/github-deploy-access.yml`](../infra/github-deploy-access.yml) and name the stack `swift-github-access`.
   3. Keep the defaults. Only set *CreateOidcProvider* to `false` if your account already connects to GitHub Actions.
   4. Tick the IAM acknowledgement and create the stack.
   5. When it finishes, copy **RoleArn** from the **Outputs** tab.
3. **Tell GitHub about the role.** In the repository, go to **Settings** → **Secrets and variables** → **Actions** → **Variables** and add:
   - `AWS_ROLE_ARN`: the RoleArn from step 2
   - `AWS_REGION`: for example `us-east-1`

If the deploy fails at **configure-aws-credentials** with *Not authorized to perform sts:AssumeRoleWithWebIdentity*, the role's GitHub identity doesn't match. Open the failed run and look at the **Show the GitHub identity** step. Copy the owner and repository parts of `sub` exactly, including any `@id` and capital letters, into the `swift-github-access` stack's parameters (**Update stack** → **Use existing template**).

## Deploy

On GitHub, go to **Actions** → **Deploy to AWS** → **Run workflow**. Enter your agency's name, the first admin's email, and the time zone.

The first deploy takes about 20–30 minutes; the database and CloudFront take the longest. When it finishes, the run's summary shows:
- **The app's address** (`https://dxxxxxxxx.cloudfront.net`)
- **The first admin's email**
- **Where to read the temporary password:** AWS console → **Secrets Manager** → the secret named in the summary → **Retrieve secret value**

At first sign-in the admin must choose a new password. Turn on two-step verification under **My account**. Then add clients and aides from **Clients** and **Aides**. Each new person gets a temporary password to hand over in person.

To ship a new version later, run the same workflow again. Your data is kept.

## Translation, text alerts and phone call-outs

**Translation** is on by default and uses Amazon Translate, which is covered by your AWS BAA. Nothing to set up. (Yiddish isn't supported by Amazon Translate; Swift tells the user so.)

**Text alerts** use AWS End User Messaging, also covered by your AWS BAA. To turn them on:
1. In the AWS console, open **AWS End User Messaging SMS** (same region as Swift) → **Phone numbers** → **Request originator**. Choose United States, **Toll-free** (fastest to register) or **10DLC**, message type **Transactional**.
2. Complete the registration it asks for. Describe the use as: "Shift-coverage alerts to our own employed home care aides, who opt in when hired. Messages contain no patient information." US carriers review this; it can take days to a few weeks.
3. While you wait, you can test by adding your own phone under **Sandbox** → **Destination phone numbers**. New accounts start in the sandbox; request **production access** in the same console when registration is approved.
4. Once the number shows **Active**, open **Secrets Manager** → the secret whose name contains `Integrations` → **Retrieve secret value** → **Edit**, and set `AWS_SMS_FROM` to the number (for example `+18885551234`).
5. In the ECS console, open the cluster → **Worker** service → **Update service** → tick **Force new deployment**.

Aides must have a mobile number in their profile. Texts never include client names or addresses.

**Phone calls** (the automatic voice cascade) need Twilio, and Twilio signs a BAA only on its Security or Enterprise Edition. Once you have that, fill in `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER` in the same secret and force a new deployment of the Api and Worker services. Until then, call-outs ring in the app and go out by text.

## Using your own domain (recommended)

The `cloudfront.net` address works immediately, but AWS fixes its TLS security policy. For a custom domain such as `app.youragency.com`:
1. Request a certificate in **ACM (us-east-1)**.
2. Add the domain to the CloudFront distribution with the `TLSv1.2_2021` policy.
3. Update `PUBLIC_URL`.

Ask your developer, or ask Claude, to add this to the stack.

## Approximate monthly cost (us-east-1, on-demand)

| Item | ≈ $/month |
|---|---|
| Fargate: 2 API tasks, 1 worker, 1 web | 55 |
| Public IPv4 addresses for those 4 tasks | 15 |
| Internal load balancer | 20 |
| RDS PostgreSQL db.t4g.micro + 20 GB | 15 |
| ElastiCache Redis cache.t4g.micro | 12 |
| CloudFront, EFS, Secrets Manager, CloudWatch Logs | 5–10 |
| **Total** | **≈ 120–135** |

To cut about $18 a month, run 1 API task instead of 2, with less resilience. Larger agencies should move to Multi-AZ RDS and a Redis replica.

## What's protected
- **No internet exposure:** the database, Redis and photo storage sit in subnets with no internet route.
- **Locked-down app servers:** they accept traffic only from the load balancer, and the load balancer is reachable only through CloudFront's private connection.
- **Encryption at rest everywhere:** RDS, ElastiCache, EFS and Secrets Manager. The app also encrypts PHI fields itself with a key held in Secrets Manager.
- **TLS in transit:** browser → CloudFront, app → database (`rds.force_ssl`, with certificate checks), app → Redis, and app → EFS.
- **Protected data:** 14-day database backups, deletion protection, and the encryption-key secret is never deleted with the stack.
- **Logs kept 6 years** in CloudWatch. They never contain PHI.

## Removing it
Delete the `Swift` stack in CloudFormation. Some things are deliberately kept: the database (as a final snapshot), photo storage, logs and the encryption-key secret. That's because health records must be retained. Delete them by hand only if you're sure.
