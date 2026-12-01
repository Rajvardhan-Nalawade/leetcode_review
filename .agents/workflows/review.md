---
description: Senior-staff code review of the current changes (or a named branch/PR/files), with tests run and findings ranked by severity
---

1. Read `.agents/rules/review-standards.md` and `.agents/skills/code-review/SKILL.md` in full.
2. Work out the scope. If I named a branch, PR, commit or files after `/review`, review that. Otherwise review `git diff main...HEAD` plus uncommitted changes, or the whole project if there's no diff.
3. Run `npm test` and `npm run test:e2e`, and keep the results. If your terminal isn't allowed to run them, ask me to allow it or to run them myself. Don't report that as a code finding.
4. Follow the skill's steps 3–4 exactly. Check every invariant, back each finding with a concrete failure scenario, and verify findings where you can.
5. Report in the skill's format. Don't change any code. End by offering to apply the fixes.
