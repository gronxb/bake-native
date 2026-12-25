#!/bin/bash
# bootid.sh <simulator id> : names the boot of a simulator: process id and start time of its launchd_sim. Nothing and exit 1 when it is not booted.
# A boot has one such process, a new boot has a new one. Only a process whose program is launchd_sim counts, no shell that names it.
LC_ALL=C ps -axww -o pid=,lstart=,command= | awk -v d="/Devices/${1:?simulator id}/" '$7=="launchd_sim"&&index($8,d){n++;x=$1" "$2" "$3" "$4" "$5" "$6} END{if(n!=1)exit 1;print x}'
