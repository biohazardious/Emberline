/**
 * What runs on the server, in POSIX sh with the usual small tools, so that nothing needs to be
 * installed there. Once started it no longer needs the connection: it writes how far it is into a
 * file, and a lost connection or a restart of Emberline leaves nothing half done.
 *
 * In the project's folder there is `.emberline-deploy/`, which only this login can read:
 * - `d-…/`: one deploy; its files, its log and `state`;
 * - `live.list`, `live.command`, `live.commit`: what the last good deploy put there;
 * - `before-first.tar`: the files that the first deploy replaced;
 * - `lock/`: whose turn it is.
 * Files that no deploy brought, such as `.env` or data, are never touched.
 */
import type { DeployTarget } from '@emberline/protocol';

/** How long the command may run. */
export const COMMAND_SECONDS = 30 * 60;
/** How long the address may take to answer. */
const CHECK_SECONDS = 60;

/**
 * Text as one word for any login shell: every script below is free of single quotes, backslashes and
 * `!`, and so is a folder (DeployFolder) and an id.
 */
const word = (text: string): string => {
  if (/['\\!]/.test(text)) throw new Error('not safe for every shell');
  return `'${text}'`;
};
const command = (script: string, ...args: string[]): string =>
  ['sh', '-c', word(script), 'sh', ...args.map(word)].join(' ');

/** For a file that sh itself reads. */
const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

const PLACE = `case $1 in "~/"*) d=$HOME/\${1#??};; *) d=$1;; esac
e=$d/.emberline-deploy; j=$e/$2`;

/** Whether the job in folder $1 still runs; process ids begin again when a server restarts. */
const ALIVE = `boot=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)
alive() {
  read -r pid was 2>/dev/null < "$1/owner" || return 1
  [ "$was" = "$boot" ] && kill -0 "$pid" 2>/dev/null
}`;

/** Programs that a server may miss, and whether compose works for this login. */
export const checkCommand = (): string =>
  command(`PATH=$PATH:/usr/local/bin:/usr/bin:/bin:/snap/bin
echo emberline:check
for x in tar gzip awk find sort; do command -v $x >/dev/null 2>&1 || echo "missing $x"; done
tar -cf /dev/null -T /dev/null 2>/dev/null || echo "missing GNU tar"
command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || echo "missing curl"
docker compose version >/dev/null 2>&1 && docker info >/dev/null 2>&1 && echo compose
echo emberline:end`);

/** Stores its input as a file of the deploy. */
export const putCommand = (folder: string, job: string, file: string): string =>
  command(
    `${PLACE}
mkdir -p "$d" && umask 077 && mkdir -p "$j" && cat > "$j/$3"`,
    folder,
    job,
    file,
  );

/**
 * Stores a backup of Emberline in the folder. A connection that breaks off ends the input early, so it
 * gets its name only with all its bytes.
 */
export const takeBackupCommand = (folder: string, name: string, bytes: number): string =>
  command(
    `${PLACE}
mkdir -p "$d" && umask 077 && cat > "$d/$2.partial" && [ "$(wc -c < "$d/$2.partial")" -eq "$3" ] && mv -f "$d/$2.partial" "$d/$2" && exit 0
rm -f "$d/$2.partial"
exit 1`,
    folder,
    name,
    String(bytes),
  );

/** What Emberline keeps in the folder: size, time and name of each backup and code copy. */
export const listBackupsCommand = (folder: string): string =>
  command(
    `${PLACE}
echo emberline:files
[ -d "$d" ] || { echo emberline:end; exit 0; }
cd "$d" || exit 1
for f in emberline-*; do
  [ -f "$f" ] || continue
  t=$(date -r "$f" +%s 2>/dev/null) || t=0
  echo $(wc -c < "$f") $t "$f"
done
echo emberline:end`,
    folder,
  );

/** Prints a stored file. */
export const giveBackupCommand = (folder: string, name: string): string =>
  command(
    `${PLACE}
exec cat "$d/$2"`,
    folder,
    name,
  );

export const dropBackupCommand = (folder: string, name: string): string =>
  command(
    `${PLACE}
rm -f "$d/$2"`,
    folder,
    name,
  );

/** Starts the script apart from the connection; \`back\` ends what a restart of the server cut off. */
export const startCommand = (folder: string, job: string, mode: 'go' | 'back'): string =>
  command(
    `${PLACE}
cd "$j" || exit 1
rm -f owner
apart=; command -v setsid >/dev/null 2>&1 && apart=setsid
trap "" HUP
$apart sh ./run.sh "$3" </dev/null >/dev/null 2>&1 &
echo emberline:started`,
    folder,
    job,
    mode,
  );

export const lookCommand = (folder: string, job: string): string =>
  command(
    `${PLACE}
${ALIVE}
[ -d "$j" ] || { echo emberline:gone; exit 0; }
if alive "$j"; then a=yes; elif [ -f "$j/owner" ]; then a=no; else a=new; fi
echo "emberline:$a"
cat "$j/state" 2>/dev/null
echo emberline:log
tail -c 100000 "$j/log" 2>/dev/null`,
    folder,
    job,
  );

export const cleanCommand = (folder: string, job: string): string =>
  command(
    `${PLACE}
[ -n "$2" ] && rm -rf "$j"`,
    folder,
    job,
  );

const MAIN = String.raw`
umask 022
PATH=$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin
export PATH
case $folder in "~/"*) d=$HOME/$(printf '%s' "$folder" | cut -c 3-) ;; *) d=$folder ;; esac
e=$d/.emberline-deploy
j=$e/$job
mine=

printf '%s %s\n' "$$" "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)" > "$j/owner"
printf '%s\n' "$command" > "$j/command"

say() { printf '%s\n' "$*" >> "$j/log"; }
state() { printf '%s\n' "$@" > "$j/state.new" && mv -f "$j/state.new" "$j/state"; }

# What is left on the server, why, and a detail.
end() {
  rm -f "$j/files.tgz" "$j/before.tar"
  [ -n "$mine" ] && rm -rf "$e/lock"
  state end "$@"
  exit 0
}

# The lines of file $2 that file $1 does not have.
only_in() {
  known=$1 awk 'BEGIN { f = ENVIRON["known"]; while ((getline line < f) > 0) k[line] = 1 } !($0 in k)' "$2"
}

is_folder() { [ -d "$1" ] && [ ! -L "$1" ]; }
is_there() { [ -e "$1" ] || [ -L "$1" ]; }

# Removes the files named on the input, and folders that are empty then.
drop() {
  while IFS= read -r p; do
    is_folder "$d/$p" && continue
    is_there "$d/$p" || continue
    rm -f "$d/$p" || return 1
    (cd "$d" && rmdir -p "${'$'}{p%/*}") 2>/dev/null
  done
  return 0
}

# Puts back the files that the deploy in folder $1 replaced or removed.
files_back() {
  [ -f "$1/changed" ] || return 0
  only_in "$1/before.list" "$1/list" | drop || return 1
  if [ -s "$1/before.list" ]; then tar -xf "$1/before.tar" -C "$d" >> "$j/log" 2>&1 || return 1; fi
  rm -f "$1/changed"
}

limit=
if timeout -k 10 5 true 2>/dev/null; then limit="timeout -k 10 $seconds"
elif timeout 5 true 2>/dev/null; then limit="timeout $seconds"; fi

# Runs the command in file $1 for commit $2.
start() {
  grep -q '[^[:space:]]' "$1" || return 0
  say "$ $(cat "$1")"
  (
    cd "$d" || exit 1
    EMBERLINE_COMMIT=$2 EMBERLINE_PROJECT=$project
    export EMBERLINE_COMMIT EMBERLINE_PROJECT
    exec $limit sh -e "$1"
  ) < /dev/null >> "$j/log" 2>&1
}

# Whether the address answers.
answers() {
  [ -n "$url" ] || return 0
  say "$ $url"
  until=$(($(date +%s) + $check_seconds))
  while :; do
    if command -v curl > /dev/null 2>&1; then curl -fsS -m 10 -o /dev/null "$url" 2> "$j/answer" && return 0
    else wget -q -T 10 -O /dev/null "$url" 2> "$j/answer" && return 0; fi
    if [ "$(date +%s)" -ge "$until" ]; then
      cat "$j/answer" >> "$j/log"
      return 1
    fi
    sleep 2
  done
}

# The new version does not run: the one from before comes back.
back() {
  if [ ! -s "$j/before.list" ]; then
    # Nothing was there. The files stay to be looked at, and the next deploy replaces them.
    cp "$j/list" "$e/live.list"
    rm -f "$j/changed"
    end first "$@"
  fi
  state back
  say "---"
  files_back "$j" || end broken "$@"
  old=$j/command
  [ -f "$e/live.command" ] && old=$e/live.command
  start "$old" "$(cat "$e/live.commit" 2>/dev/null)" && answers || end broken "$@"
  end restored "$@"
}

live() {
  : > "$j/went"
  [ -f "$e/live.commit" ] || [ ! -f "$j/before.tar" ] || [ -f "$e/before-first.tar" ] ||
    mv "$j/before.tar" "$e/before-first.tar"
  rm -f "$j/changed"
  cp "$j/list" "$e/live.list"
  cp "$j/command" "$e/live.command"
  printf '%s\n' "$commit" > "$e/live.commit"
  end live
}

if ! mkdir "$e/lock" 2>/dev/null; then
  sleep 1
  other=$(cat "$e/lock/job" 2>/dev/null)
  if [ "$other" != "$job" ] && [ -n "$other" ]; then
    alive "$e/$other" && end untouched busy
    # The server went down in the middle of that one, and nobody ended it.
    files_back "$e/$other" || end broken stopped
  fi
fi
mine=1
printf '%s\n' "$job" > "$e/lock/job"

if [ "$1" = back ]; then
  [ -f "$j/went" ] && live
  [ -f "$j/changed" ] && back stopped
  end untouched stopped
fi

state files
find "$e" -name 'd-*' -prune -mtime +0 ! -name "$job" -exec rm -rf {} + 2>/dev/null
tar -tzf "$j/files.tgz" > /dev/null 2>> "$j/log" || end untouched archive
touch "$e/live.list"
# A file cannot take the place of a folder, unless an earlier deploy brought all that is in it.
while IFS= read -r p; do
  is_folder "$d/$p" || continue
  (cd "$d" && find "$p" ! -type d) > "$j/inside"
  [ -z "$(only_in "$e/live.list" "$j/inside")" ] || end untouched folder "${'$'}{p#./}"
done < "$j/list"

sort -u "$e/live.list" "$j/list" | while IFS= read -r p; do
  is_folder "$d/$p" && continue
  is_there "$d/$p" && printf '%s\n' "$p"
done > "$j/before.list"
if [ -s "$j/before.list" ]; then
  tar -cf "$j/before.tar" -C "$d" -T "$j/before.list" >> "$j/log" 2>&1 || end untouched backup
fi

: > "$j/changed"
only_in "$j/list" "$e/live.list" | drop || back files
tar -xzf "$j/files.tgz" -C "$d" >> "$j/log" 2>&1 || back files
state command
start "$j/command" "$commit" || back command $?
state check
answers || back check
live
`;

export interface DeployScript {
  job: string;
  target: Pick<DeployTarget, 'folder' | 'command' | 'checkUrl'>;
  commit: string;
  project: string;
}

/** The script of one deploy, with all it needs to know. */
export function runScript(
  { job, target, commit, project }: DeployScript,
  { commandSeconds = COMMAND_SECONDS, checkSeconds = CHECK_SECONDS } = {},
): string {
  const known = {
    job,
    folder: target.folder,
    command: target.command,
    url: target.checkUrl ?? '',
    commit,
    project,
    seconds: String(commandSeconds),
    check_seconds: String(checkSeconds),
  };
  const lines = Object.entries(known).map(([name, value]) => `${name}=${quoted(value)}`);
  return `${lines.join('\n')}\n${ALIVE}\n${MAIN}`;
}

export interface Look {
  /** `new`: it has not begun yet; `gone`: its folder is not there any more. */
  alive: 'yes' | 'no' | 'new' | 'gone';
  phase: string | null;
  left: string | null;
  reason: string | null;
  detail: string | null;
  log: string;
}

/** Reads the answer to a look; a login shell may have printed something before it. */
export function readLook(out: string): Look | null {
  const found = /^emberline:(yes|no|new|gone)$/m.exec(out);
  if (!found) return null;
  const rest = out.slice(found.index + found[0].length + 1);
  const at = rest.startsWith('emberline:log\n') ? 0 : rest.indexOf('\nemberline:log\n') + 1;
  const [phase, left, reason, detail] = rest.slice(0, at).split('\n').filter(Boolean);
  return {
    alive: found[1] as Look['alive'],
    phase: phase ?? null,
    left: left ?? null,
    reason: reason ?? null,
    detail: detail ?? null,
    log: found[1] === 'gone' ? '' : rest.slice(at + 'emberline:log\n'.length),
  };
}
