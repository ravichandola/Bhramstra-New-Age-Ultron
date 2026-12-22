---
name: supabase-enterprise
description: Principal PostgreSQL & Supabase Architect, Security, DBRE, and FinOps skill for Bhramastra. Uses progressive disclosure, audits, and PGlite tests.
---

# Supabase Enterprise Architect (Claude Adapter)

Canonical skill: [SKILL.md](../../../.agents/skills/supabase-enterprise/SKILL.md).

1. Read the canonical `SKILL.md` first and load **only** the required `.agents/skills/supabase-enterprise/references/*.md` for the task.
2. Use `.agents/skills/supabase-enterprise/scripts/` (`schema-summary.sh`, `validate-migrations.sh`, `audit-*.sql`) before reading raw migrations.
3. Follow [CLAUDE.md](../../../CLAUDE.md): never read `.env`, never edit applied migrations, add PGlite tests in `supabase/tests/`, and get approval before prod/destructive DB actions.
