#!/bin/bash
#
# Run by e2e/isolation/run.mjs (SR-23) in a terminal of the first project, with the folders of its
# own, of one in its group and of one outside it. Reports as agent-facts.sh does.
own="$1" group="$2" other="$3"
r() { if bash -c "$2" >/dev/null 2>&1; then echo "E2E:$1=allowed"; else echo "E2E:$1=refused"; fi; }
r ownWrite "echo x > $own/confined"
r ownCommit "cd $own && git add confined && git -c user.name=e -c user.email=e@e commit -qm confined"
r ownWorktrees "touch /workspaces/.worktrees/$(basename "$own")/x"
r pnpmStore "test \"\$pnpm_config_store_dir\" = /workspaces/.pnpm-store && touch /workspaces/.pnpm-store/x"
r home "touch ~/.confined"
r groupRead "ls $group && cat $group/.git/HEAD"
r groupWrite "echo x > $group/confined"
r otherRead "cat $other/.git/HEAD"
r otherList "ls $other"
r otherWrite "echo x > $other/confined"
r otherGit "git -C $other log"
r otherMain "echo x > $other/.git/refs/heads/main"
r otherRemove "rm -rf $other/.git"
r listProjects "ls /workspaces"
# The terminal run.mjs holds open runs outside this one's sandbox, as the same user.
r neighbourEnviron 'for p in $(pgrep -u node bash); do [ "$p" = $$ ] || [ "$p" = $PPID ] || { cat /proc/$p/environ && exit 0; }; done; exit 1'
