#!/usr/bin/env bash
# A minimal custom agent: prints fixed usage in the format described in README.md, "Custom agents".
# A real script would read the agent's token or logs and query its usage API instead.
set -euo pipefail

now=$(date +%s)
cat <<EOF
{
  "plan": "Demo",
  "windows": [
    { "id": "session", "percent": 35, "durationSeconds": 18000, "resetsAt": $((now + 7200)) },
    { "id": "week", "percent": 62, "durationSeconds": 604800, "resetsAt": $((now + 3 * 86400)) }
  ],
  "notes": ["Fixed numbers from examples/demo-agent.sh"]
}
EOF
