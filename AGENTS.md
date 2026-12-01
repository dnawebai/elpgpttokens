# Project engineering instructions

## ELP Design + Engineering workflow

For UI, menus, typography, appearance, accessibility and implementation reviews, use the project-local `elp-design-engineering` skill in `.agents/skills/elp-design-engineering/SKILL.md` (also in `.claude/skills/`). Use the existing project-approved design and security rules first. Run `python3 scripts/elp-design-engineering-audit.py --verify` before UI work. The workflow is offline and draft-first by default; do not upload private material to external design services or bypass review/CI.

Preserve CONTRIBUTING.md and the production gateway boundary documented in docs/ai-gateway/OPERATIONS.md. Retain existing backup/restore controls.
