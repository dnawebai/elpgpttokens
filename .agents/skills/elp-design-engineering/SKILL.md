---
name: elp-design-engineering
description: Joint Stitch Skills and ELP Engineering Team workflow for design audits, appearance, menus, accessibility, components, technical planning, implementation and verification. Apply for UI and engineering changes while preserving project identity and security.
---

# ELP Design + Engineering

Use this project's AGENTS.md and approved DESIGN.md (if present) first. The vendored, pinned Apache-2.0 Stitch and MIT engineering references are under .elp/design-engineering/reference/; they are reference material, not unrestricted tool permissions. Do not apply another project's style.

## Required workflow

1. Run `python3 scripts/elp-design-engineering-audit.py --verify` to check the installed pins and source paths. Run without --verify to collect fresh source-only observations; compare with BASELINE.json. Read the Stitch extract-design-md skill and its appropriate reference, inspect actual routes, CSS, components and tokens. Do not replace an approved DESIGN.md with generated guesses.
2. Use the Stitch enhance-prompt skill for an explicit design brief that records existing palette, typography, responsive layouts, menus, interaction states and accessibility. If connected to the user's authorized Stitch project, use the upstream MCP workflow only with redacted non-sensitive data and approved assets. No automatic private-page upload, account creation, credential discovery or third-party access escalation. Missing MCP is a blocker for remote screen generation, not for offline source review.
3. Apply the ELP dev-team and planner references: independently evaluate product, architecture, implementation and QA; reuse existing primitives, preserve auth, data isolation, user consent, payment and navigation behavior. Create small reversible changes in an isolated branch, not direct production edits.
4. Apply the ELP code-reviewer, security-reviewer and verification-loop references. Use existing project build, typecheck, lint, unit, integration, visual and accessibility checks with real evidence. Only report checks actually executed. Static source sampling is not a browser or penetration test.
5. Require existing signature, CI, independent review and deployment gates. Verify actual user-visible flows at the project's target widths, locales, light/dark and reduced-motion modes. No autonomous merging, automatic secret transfer or fake status checks.

## Evidence
Record source commit, exact files inspected, design observations, regression risks, tests and skipped/blocked work. The initial baseline is observational, not an approved design specification or proof of a live change. No external Stitch call or runtime agent execution occurs simply by installing this skill.

## Application regression checks

Run `node --test .elp/design-engineering/accessibility.test.mjs` when this file exists. It is a targeted source regression check, not full browser verification; also run the project's applicable build, runtime, accessibility and release gates.

## Production gateway boundary

The connected gateway uses the elp/gateway branch. Read CONTRIBUTING.md and docs/ai-gateway/OPERATIONS.md. Backport reviewed changes without overwriting gateway-specific routing, policy, credentials or backup/restore behavior. Never deploy upstream directly. Require fresh backup evidence and a verified build before a runtime release.
