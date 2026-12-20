# CLAUDE.md

The project guide for all agents lives in AGENTS.md and is imported here, so Claude Code and other agents (Codex reads AGENTS.md) follow the same rules:

@AGENTS.md

The feature and behavior maps it links to are worth reading before larger changes:

- docs/agents/FEATURE_MAP.md
- docs/agents/BEHAVIOR_MAP.md

## Claude Code notes

- **Shell:** use the Bash tool (Git Bash) for git and file checks, and node scripts for edits that must keep a file's line endings. Don't use `sed -i` on repo files.
- **Dev server:** `.claude/launch.json` has a `game-dev` entry that starts the dev server on 127.0.0.1:5186 for the browser preview.
- **Three.js work:** for mesh and texture work, the three.js geometry skill at `~/.codex/skills/threejs-geometry/SKILL.md` has the project's techniques.
