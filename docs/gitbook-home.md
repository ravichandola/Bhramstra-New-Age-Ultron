# Bhramastra Documentation

**Bhramastra** is a local-first Quality Engineering platform combining a Chrome Manifest V3 test recorder and exploratory scanner, a local Playwright companion runner, an optional Supabase team backend, a React Admin Console, and an integrated API Workbench.

## Platform Overview

```mermaid
flowchart LR
  Ext["Chrome Extension<br/>Recorder & Exploratory Scan"] <-->|"Test Replay & Deep Scan"| Comp["Local Companion<br/>Playwright + Node"]
  Ext <-->|"Optional Team Sync"| SB["Supabase Backend<br/>Postgres 17 · RLS · Auth · Storage"]
  Console["Admin Console<br/>Reviews · Suites · API Workbench"] <--> SB
  CI["CI/CD Pipelines<br/>GitHub Actions · Azure · CLI"] --> SB
```

## Choose Your Path

| Role | Recommended Starting Points |
| --- | --- |
| **Testers & QA Engineers** | [Install Bhramastra](install.md) · [Side panel guide](sidepanel-ui.md) · [Test cases](test-cases.md) · [Regression suite](regression-suite.md) |
| **Team Owners & Admins** | [Admin Console](admin-console.md) · [Sign-in setup](sign-in.md) · [Supabase backend](supabase-backend.md) · [Feature access](feature-access.md) |
| **API & Security Engineers** | [API Workbench](Workbench/README.md) · [Security testing](Security/README.md) · [Security controls](security-controls.md) · [Connectors](connectors-design.md) |
| **Developers & Contributors** | [System architecture](architecture.md) · [Testing & deployment](testing-and-deployment.md) · [Testing](testing.md) · [Infrastructure](infrastructure/README.md) |
| **Release Managers** | [Releasing](releasing.md) · [Chrome Web Store listing](store/listing.md) · [Permission justifications](store/permissions.md) |

## Core Architectural Principles

- **Local-first by default**: Recordings, drafts, and local settings stay in IndexedDB (Dexie) and `chrome.storage` on each device. Teams sign in only when they want shared reviews, suites, and reporting.
- **Database-enforced authorization**: Row-level security (RLS), `private` schema RPCs, and immutable revision records in PostgreSQL 17 enforce tenant isolation and approval rules—UI toggles never act as security boundaries.
- **Zero-secret persistence**: Typed PII is redacted prior to upload, hosted credentials use secret names/Supabase Vault references, and CI/MCP integrations store SHA-256 hashes rather than raw tokens.
- **Deterministic verification**: Database rules are validated in-process via PGlite and Vitest, paired with extension and backend Playwright suites.

## Explore Major Areas

- **Capture & Replay**: [Exploratory Scan](exploratory-scan-implementation.md), [Recorder capture and replay](recorder-capture-and-replay.md), [Test maintenance](test-maintenance.md), and [Web Vitals](web-vitals.md).
- **Operations & Scaling**: [Database: local and production](infrastructure/database-local-and-production.md), [Nightly cloud regression](infrastructure/nightly-cloud-regression.md), and [The Bhramastra Companion](infrastructure/companion-complete-guide.md).
- **Roadmaps & Design Specs**: [API Workbench plans](plans/workbench/README.md), [API Autopilot plans](plans/api-autopilot/README.md), [Browser platform](BrowserPlatform/README.md), and [Vaayu](Vaayu/README.md).
