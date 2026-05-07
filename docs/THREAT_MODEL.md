# Threat Model — Billing Transfer Automation Portal

**Date:** 2026-05-04
**Application:** Billing Transfer Automation Portal
**Owner:** PSA Team
**Classification:** Internal / Partner-Facing

---

## 1. System Overview

The portal automates billing transfer management for AWS distributor partners. It provides CUR export management, margin analysis, credit tracking, pro forma gap remediation, customer reports, and an AI billing assistant.

### Data Flow

```
Partner Browser → CloudFront (WAF) → S3 (React SPA)
                                   → API Gateway (Cognito JWT) → ALB → ECS Fargate (FastAPI)
                                                                         ├── MCP Server (stdio) → AWS Billing APIs
                                                                         ├── Strands Agent → Amazon Bedrock
                                                                         └── boto3 → Athena / S3 / Glue / BCM
```

### Trust Boundaries

| Boundary | Description |
|----------|-------------|
| **TB-1** | Internet → CloudFront (WAF WebACL) |
| **TB-2** | CloudFront → API Gateway (Cognito authorizer) |
| **TB-3** | API Gateway → VPC (ALB → Fargate) |
| **TB-4** | Fargate → AWS Billing APIs (IAM task role) |
| **TB-5** | Fargate → Amazon Bedrock (Guardrail + IAM) |
| **TB-6** | Fargate → S3 / Athena / Glue (IAM scoped) |

### Assets

| Asset | Sensitivity | Location |
|-------|-------------|----------|
| CUR data (cost/usage) | High — partner billing data | S3 (SSE-S3, versioned) |
| Billing group configs | High — pricing/margin info | AWS Billing Conductor API |
| Cognito user credentials | High | Cognito User Pool |
| Cognito JWT tokens | High — session auth | Browser localStorage |
| Chat conversation history | Medium — may contain billing queries | In-memory (Fargate, not persisted) |
| Athena query results | High — per-customer cost data | S3 (30-day lifecycle) |
| CloudWatch logs | Medium — API access patterns | CloudWatch (KMS encrypted) |
| Bedrock model responses | Medium — billing analysis | In-memory (not persisted) |

---

## 2. STRIDE Threat Analysis

### 2.1 Spoofing

| ID | Threat | Component | Mitigation | Status |
|----|--------|-----------|------------|--------|
| S-1 | Attacker impersonates a partner user | Cognito | OAuth 2.0 authorization code flow with PKCE. Self-signup disabled. | ✅ Mitigated |
| S-2 | Stolen JWT used to access API | API Gateway | JWTs expire (1 hour default). Cognito authorizer validates on every request. | ✅ Mitigated |
| S-3 | Attacker spoofs API Gateway origin to ALB | ALB | ALB is internet-facing but only serves HTTP — all sensitive auth happens at API Gateway. Consider restricting ALB SG to API Gateway IPs. | ⚠️ Accepted |
| S-4 | MCP subprocess impersonates Fargate task role | ECS Fargate | MCP subprocess inherits `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` — same IAM role. No privilege escalation possible. | ✅ Mitigated |

### 2.2 Tampering

| ID | Threat | Component | Mitigation | Status |
|----|--------|-----------|------------|--------|
| T-1 | Modify CUR data in S3 | S3 | Bucket versioning enabled. SSL enforced. IAM scoped to Fargate task role only. | ✅ Mitigated |
| T-2 | Tamper with frontend JS | CloudFront + S3 | Origin Access Control — only CloudFront can read S3. S3 versioned. | ✅ Mitigated |
| T-3 | SQL injection via Athena queries | Fargate | Parameterized queries with `cast(? as varchar)`. Table/database names from Glue catalog, not user input. | ✅ Mitigated |
| T-4 | Prompt injection via chat | Bedrock | Bedrock Guardrail with content filtering, topic filtering, and PII anonymization. Input validation (max length, regex on session ID). | ✅ Mitigated |
| T-5 | Modify API request in transit | API Gateway | HTTPS enforced on CloudFront and API Gateway. ALB uses HTTP internally (within VPC). | ✅ Mitigated |

### 2.3 Repudiation

| ID | Threat | Component | Mitigation | Status |
|----|--------|-----------|------------|--------|
| R-1 | User denies performing billing actions | API Gateway | Access logging with caller identity, IP, timestamp. CloudWatch logs KMS encrypted. | ✅ Mitigated |
| R-2 | No audit trail for CUR export creation | Fargate | API logs capture all CUR export create/delete operations with correlation IDs. | ✅ Mitigated |
| R-3 | No CloudTrail for billing API calls | Account-level | Documented as production recommendation — enable CloudTrail and Bedrock invocation logging. | ⚠️ Documented |

### 2.4 Information Disclosure

| ID | Threat | Component | Mitigation | Status |
|----|--------|-----------|------------|--------|
| I-1 | CUR data exposed via S3 | S3 | Block all public access. SSL enforced. IAM scoped to task role. | ✅ Mitigated |
| I-2 | Error messages leak internal details | FastAPI | Exception handler returns generic 500 with no stack trace. Powertools Logger for structured logging. | ✅ Mitigated |
| I-3 | Athena results accessible | S3 | Separate bucket with 30-day lifecycle. IAM scoped. SSL enforced. | ✅ Mitigated |
| I-4 | CloudWatch logs expose sensitive data | CloudWatch | KMS encryption on all log groups. | ✅ Mitigated |
| I-5 | Bedrock responses contain PII | Bedrock | Guardrail with PII anonymization filter enabled. | ✅ Mitigated |
| I-6 | CORS allows any origin | API Gateway | CORS `ALL_ORIGINS` on OPTIONS preflight only. All data requests require valid Cognito JWT. CloudFront domain not known at synth time. | ⚠️ Accepted |
| I-7 | ALB access logs expose request data | S3 | ALB logs in dedicated bucket with versioning, SSL, and access logging. | ✅ Mitigated |

### 2.5 Denial of Service

| ID | Threat | Component | Mitigation | Status |
|----|--------|-----------|------------|--------|
| D-1 | API flood | API Gateway | Rate limiting: 50 burst / 100 sustained requests per second. | ✅ Mitigated |
| D-2 | DDoS on CloudFront | CloudFront | WAF WebACL with AWS managed rule sets (Common, Known Bad Inputs, IP Reputation). CloudFront inherent DDoS protection. | ✅ Mitigated |
| D-3 | Large chat messages exhaust Bedrock | FastAPI | Input validation: `max_length` on message field. Bedrock Guardrail content filter. | ✅ Mitigated |
| D-4 | Athena query abuse | Fargate | Queries scoped to specific database/table. No user-controlled SQL. | ✅ Mitigated |
| D-5 | Container resource exhaustion | ECS Fargate | Task definition: 512 CPU, 1024 MiB memory limits. ECS auto-restarts unhealthy tasks. | ✅ Mitigated |

### 2.6 Elevation of Privilege

| ID | Threat | Component | Mitigation | Status |
|----|--------|-----------|------------|--------|
| E-1 | Fargate task role over-privileged | IAM | Scoped policies: Athena/Glue to specific database, S3 to named buckets, Bedrock to region, Billing APIs to specific actions (no wildcards). | ✅ Mitigated |
| E-2 | ReadOnlyAccess managed policy on task role | IAM | Currently attached for MCP server compatibility. Should be replaced with enumerated read permissions. | ⚠️ Accepted risk |
| E-3 | Cognito user self-escalation | Cognito | Self-signup disabled. No admin group logic — all authenticated users have same access. | ✅ Mitigated |
| E-4 | CDK custom resource Lambda escalation | IAM | CDK-managed Lambdas with auto-generated least-privilege roles. Not user-controlled. | ✅ Mitigated |

---

## 3. Attack Surface Summary

| Surface | Exposure | Protection |
|---------|----------|------------|
| CloudFront endpoint (HTTPS) | Public internet | WAF WebACL, TLS 1.2 |
| API Gateway endpoint (HTTPS) | Public internet | Cognito JWT authorizer, rate limiting |
| ALB (HTTP) | Internet-facing | Security group, API Gateway is intended entry point |
| Cognito hosted UI | Public internet | OAuth 2.0 + PKCE, no self-signup |
| S3 buckets (3) | Private | Block all public access, IAM scoped, SSL enforced |
| ECS Fargate container | Private (VPC) | No public IP, ALB health checks only |
| Bedrock API | AWS internal | IAM task role, Guardrail |
| Billing APIs | AWS internal | IAM task role, specific actions only |

---

## 4. Risk Register

| Risk | Severity | Likelihood | Impact | Mitigation | Owner |
|------|----------|------------|--------|------------|-------|
| ReadOnlyAccess on Fargate task role | Medium | Low | Medium | Replace with enumerated permissions when MCP server API surface is documented | Dev team |
| ALB internet-facing without SG restriction | Low | Low | Low | Restrict ALB SG to API Gateway NAT IPs or use NLB + VPC Link | Dev team |
| No CloudTrail enabled | Medium | N/A | Medium | Account-level setting — document for partner to enable | Partner |
| No Bedrock invocation logging | Medium | N/A | Medium | Account-level setting — document for partner to enable | Partner |
| Cognito localhost callback URLs | Low | Low | Low | Remove for production-only deployments | Dev team |
| CORS wildcard on OPTIONS | Low | Low | Low | All data requests require JWT — preflight only | Accepted |
| CloudFront default TLS certificate | Low | Low | Low | Custom domain + ACM cert for TLS 1.2 enforcement | Partner |

---

## 5. Recommendations

### Immediate (before production)
1. Enable CloudTrail in the deployment account
2. Enable Bedrock invocation logging
3. Remove localhost from Cognito callback URLs
4. Configure custom domain with ACM certificate on CloudFront

### Short-term
5. Replace `ReadOnlyAccess` managed policy with enumerated MCP server permissions
6. Add CloudWatch alarms for 5xx errors, unhealthy targets, high CPU
7. Restrict ALB security group to known API Gateway IP ranges

### Long-term
8. Implement RBAC with Cognito groups (admin vs read-only users)
9. Add VPC endpoints for S3, Bedrock, and Billing APIs to eliminate NAT gateway traffic
10. Consider AWS PrivateLink for API Gateway → ALB path
