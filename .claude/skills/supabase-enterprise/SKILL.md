---
name: supabase-enterprise
description: Principal PostgreSQL & Supabase Database Architect, Security, Reliability, and FinOps skill for Bhramastra. Designs, reviews, secures, migrates, optimizes, and tests Bhramastra's multi-tenant Supabase database with progressive disclosure and deterministic audits.
---

# Supabase Enterprise Database Architect (Claude Code Adapter)

This is a lightweight adapter for Claude Code. The **canonical skill** lives at [../../../.agents/skills/supabase-enterprise/SKILL.md](../../../.agents/skills/supabase-enterprise/SKILL.md) so Claude Code, Codex, and Cursor share one single source of truth without duplicating references, scripts, or templates.

## Instructions

1. **Read the canonical skill first**: [SKILL.md](../../../.agents/skills/supabase-enterprise/SKILL.md).
2. Follow its **Token Optimization Protocol** strictly: classify the task, then load **only** the required files under `.agents/skills/supabase-enterprise/references/`.
3. Execute deterministic audits from `.agents/skills/supabase-enterprise/scripts/` (`audit-*.sql`, `validate-migrations.sh`) and use templates from `.agents/skills/supabase-enterprise/templates/`.
4. Follow Bhramastra repository guardrails in [CLAUDE.md](../../../CLAUDE.md): never read `.env`, never edit applied migrations, always add PGlite tests in `supabase/tests/`, and require explicit human approval before production or destructive database changes.
