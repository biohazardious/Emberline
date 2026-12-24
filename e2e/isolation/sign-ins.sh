#!/bin/bash
#
# Run by e2e/isolation/run.mjs (SR-24) in a project's terminal and as its build: whether each agent's
# sign-in folder can be opened. Reports as agent-facts.sh does.
for agent in claude codex copilot antigravity local; do
  if ls "/opt/ai-tools/signins/$agent" >/dev/null 2>&1; then
    echo "E2E:$agent=allowed"
  else
    echo "E2E:$agent=refused"
  fi
done
