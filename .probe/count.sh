#!/bin/bash
# Stands for a tool: writes one line for each start, then runs the real one.
n=$(basename "$0"); echo "$n" >> "$TOOL_LOG"; exec "$(dirname "$0")/real/$n" "$@"
