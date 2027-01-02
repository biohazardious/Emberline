# Changelog

All notable changes to Emberline are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). While the version is 0.x, any release may change behaviour or configuration; read the notes before upgrading.

## [Unreleased]

## [0.29.0] - 2027-01-02

### Before you update

- `EMBERLINE_TRUST_PROXY=true` has no effect any more. If you use it, set the address of your proxy instead, or a range such as `172.18.0.0/16`; otherwise Emberline may refuse the host name you open it by. The answer then names the address to set.
- On a server whose kernel has no Landlock, no agent starts until you allow it with the button at the top of the page.
- Every project gets a home of its own in the workspaces folder, and can no longer change the runner's home or the installed CLIs and SDKs. Caches start empty, so the first build of each project downloads its packages again and needs disk space for them. Settings of git, npm, pip, Cargo, Maven, Gradle, NuGet and Docker that you made in the runner's home are copied; an SSH key or another login there is no longer open to a project's agents. An agent that installs Flutter or the Android SDK can use it from its next start.
- New projects cannot use the Docker engine until you allow it under **Project settings → Agents**. Projects you already have keep it; turn it off where it is not needed.
- With the new compose file, the key of the stored secrets moves from the `data` volume to one of its own, `keys`. Include it in your backups of the volumes, or download the key under **Settings → Backups**.

### Added

- **A new page for the analysis**: what is new comes first, and the older findings can be hidden. **Leave as it is** puts a finding aside for good, with a reason; it no longer counts. Ideas are listed apart. When you start an analysis, or let it start by itself, you choose whether agents read only what changed or the whole project.
- **The order of tasks**: a new task can start after others, and so can an item of a plan. Plans that an agent writes name what builds on what. New tasks also take a priority.
- **Issues stay in step**: comments come along with an issue, a task says when its issue was edited and lets you choose the text, and Azure DevOps work items can be brought in.
- **Limits for one project**: under **Project settings → Usage** a project can have its own number of tasks at the same time and of automatic starts per day.
- **The last runs of a schedule**, with their result, and the times that were skipped or could not start.
- **What a deploy changes** is listed before you say yes: the tasks and commits that go there, and those that are taken away.
- **Deploying after a merge**: a place can take the newest version by itself once its build and tests pass. It is off until you turn it on, and waits for you after a deploy that failed.
- The playtest in the live browser ends with a clear result: passed, or the errors it found.
- `EMBERLINE_INITIAL_PASSWORD` sets the admin password of a new install. It is taken once; change the password in Emberline afterwards.
- Under **Settings → Account** you can choose that a browser on your own network is not asked for the password. It is asked until you change that.

### Changed

- Large logs, lists, costs and file views are read on instead of anew, and a page loads only the styles it needs.
- Buttons for backups, branches and schedules say what they are doing while they work, and their errors stay until you close them.
- The names of branches are shown as they are called in the project, not always as main.

### Fixed

- A task that stopped at its limit because somebody ended it is not started again when the limit is over.
- An agent's commit no longer fails now and then because Emberline looks at the same files at that moment.

### Security

- Projects are kept apart further: each has a home and a store for packages of its own, no agent can change the CLIs and SDKs that all share, and the Docker engine opens to a project only once you allow it.
- Where the kernel cannot keep projects apart, nothing starts until you allow it.
- The key of the stored secrets lies in a volume of its own, apart from the data it protects.
- Only proxies you name by address are believed about where a visitor comes from.
- Tries to sign in from a browser you have used before are counted apart, so an attack from elsewhere cannot lock you out.
- Git connects only to the address that Emberline checked before, also when the name leads elsewhere a moment later.

## [0.28.1] - 2027-01-02

### Changed

- The Git page says when it pulls, refreshes or switches the branch.
- The form of a schedule explains the permission that is chosen.
- Ideas and plans that are made at once say that they are general examples, made without reading the code.
- On a phone, the list of branches says which branch ahead and behind are counted against.

### Fixed

- A task that **Match origin** set aside stays set aside. After 90 days the clean-up of old logs removed the note about it, and the task could be merged again. Notes that were removed before this version do not come back.
- Screen readers read out how a deploy goes on and how it ends.

### Security

- `glob` 15.0.14 in place of 14.0.9 below `@fastify/static` (CVE-2026-162270, CVE-2026-162268). Emberline did not use the affected part.

## [0.28.0] - 2027-01-02

### Added

- **Skills for a single project**: under **Project settings → Agents → Skills** you can upload folders with a `SKILL.md`, as groups of projects already could. Every agent in the project is told what each one is for and reads it when a task needs it. A project in a group uses the group's skills too; where both have one with the same name, the project's counts.
- **Build and tests for scheduled jobs**: what a scheduled job changed is built and tested like the work of a task, when **Build and test before a merge** is on. A failure goes back to its agent once, then the job waits for you. Nothing is merged by itself. When you go on talking to the agent, each stop with changes is checked.

### Changed

- Uploading a folder with more than 20 skills says so right away, and how to choose a single one.
- The days under **Usage and budget** show their tokens and runs in words, with a line that says what the bar means.
- What a persona does is written in a run's details and in the form of a schedule instead of only in a tooltip.

### Fixed

- Copies that somebody deleted from the second place for backups are noticed and made again. A second place that cannot be reached is reported also when there is nothing new to copy.
- The permission you choose in a task is kept when you close the task without starting it, so a start from the board uses it.
- Errors and messages of schedules, sign-ins, builds, branches, code copies and local models stay in sight when the page is scrolled.
- How far a release is, and that its notes are drafted, is read out by screen readers.

## [0.27.4] - 2027-01-01

### Added

- **Push from the Git page**: a button beside **Pull** sends the working branch to origin and counts the commits that wait. It needs no release and never forces.
- **See what a push does**: a small output shows each step, how far the upload is and how it ended, on the Git page and in **Project settings → Repository**, also after the page is loaded again. The percentage and speed need a Git account or an SSH key set in Emberline; otherwise it shows the size and the seconds so far.

### Changed

- A Git server that cannot be reached ends a push after about 15 seconds, and one that stops in the middle ends it after a few minutes. A push that moves on may take up to an hour.
- A push or **Refresh** that waits for another Git operation of the project says so, and gives up after a while instead of waiting without end.

### Fixed

- **Mark done** in the plan asks first when the task has work that is not in the project yet, and is refused while an agent works on it.
- The permission you choose in a task also counts when you start it by choosing another column.
- A task that you remove from the plan does not come back, and the question says that it stays on the board.
- An agent that was asked for a plan or for ideas and wrote none is told to you. A plan that it wrote in its own folder is taken in.
- Messages and errors of the plan stay in sight when the page is scrolled.
- Tabs are a single stop of the Tab key, and the arrow keys, Home and End go through them.
- What a persona does, and what **Restart** does, is written on the page instead of only in a tooltip.
- The usage and budget of a project say so when they could not be loaded, with a button to try again.
- The steps of a release are read out in your language, and the texts of a page that could not be shown are plainer.
- The Git page no longer speaks of a push when a pull waits for the runner.
- Some errors that name a server are translated into Turkish as a whole.

## [0.27.3] - 2027-01-01

### Changed

- What was done can be taken back for 15 seconds instead of 8, and with **Ctrl+Z** or **⌘Z**.
- In a planned task you choose **Who does it**. Its agent and model change with it, unless you chose them yourself.

### Fixed

- When the server of the second place for backups gets another address or key, Emberline looks at what is there and copies what is missing. Before, it showed the old copies as if they were there.
- A second place that fails is told once, also when it failed first for a backup made by hand.
- Tasks whose last blocker is done, and for which there is no room at once, start when there is room.
- A scheduled task does not start again while its last one waits for its limit.
- When changes from the main branch cannot be merged into a task's branch, what the agent wrote meanwhile stays.
- An idea that you dismissed, or made a task of, does not come back.
- A long item of a checklist in PROJECT.md is taken into the plan only once.
- A request for a plan or for ideas says so when an agent is already working on another one.
- What you choose or type in a card of the assistant stays when the chat is closed, until the page is loaded again. Tokens and passwords do not.
- An error in a task, on the release page or with a comment on the changes is in sight also when the page is scrolled.
- What **Stop here** does, and what an answer to an agent's question needs, is written under the button instead of only in a tooltip.
- Choices of which one is taken are a single stop of the Tab key, and the arrow keys go through them.
- A page that takes a moment to open says that it is loading.
- Deleting a project with many runs, and counting what Codex used, take less work.

## [0.27.2] - 2027-01-01

### Added

- **A text inside the files** can be looked for under **Code**: write it in the search above the list and choose **Text in files**. It also finds what an agent has not committed yet, and a line opens where the text stands.
- **The plan can be changed by hand**: a milestone gets another name, and a planned task another title, another text or another milestone. A task that is on the board already can be moved to another milestone.

### Fixed

- A message is no longer taken for an agent whose folder is being removed or is gone, and a folder stays when its agent just got a message.
- Tasks that are due at the same time all start, also when Emberline stops in the middle of it.
- Looking for ideas no longer removes older ones once there are more than eight.
- An agent that you turn off for a while keeps its place in the roles until you turn it on again.
- A restored backup keeps the server of the second place as it is now, so that the next copies arrive.
- A comment on the changes that could not be saved says so where you write it.
- A deleted comment on the changes can be brought back for a few seconds.
- When Emberline could not check whether changes can be merged, a button tries again.
- A pasted text that is too long for a message is attached as a file. Before, its end was cut off without a word.
- A change to a waiting message is kept over a reload, and goes on in the message box when the agent got the old text meanwhile.
- **Start all ideas** says how many tasks begin and asks first.
- **Open an empty session instead** asks before attached files are lost.
- The list of files shows that files are being uploaded, also when they were dropped on it.
- Files that are pasted or dropped while an agent can only take a message later are no longer ignored without a word.
- Less work in the background: the list of files is sent again only when it changed, a QA check is no longer asked for every three seconds, and the costs of long runs are added up faster.

## [0.27.1] - 2027-01-01

### Fixed

- A task that the assistant started for you and that you postponed waits for its time, also when what it waited for is done.
- A run's folder that you remove by hand stays when an agent goes on in it at that moment.
- The ideas of two brainstorms are both kept when you did not open the plan between them.
- Files added to a message or an answer are still there after a look at the changes or another page.
- On a computer, text in the changes can be selected and copied. A click on a line still starts a comment.
- Comments on the changes that could not be loaded are no longer shown as none.
- A file whose changes could not be loaded says why and can be tried again, and the error goes away with the next file.
- The sign-in button no longer turns for ever when Emberline stops answering right after the password.
- A screenshot can be pasted into the answer to an agent's question.
- An agent's request for permission is answered with one click also while a message to it is half written, and that message stays.
- A folder found by the search under **Code** opens in the list.
- The page under **Code** no longer scrolls into an empty space behind a long list of files.
- The introduction says that **Next** turns off an agent that is not signed in, and where to turn it on again.

## [0.27.0] - 2026-12-31

### Added

- **Code back from the second place**: under **Settings → Backups**, a project that lost its folder gets its code and Git history back from its copy, and one that was deleted comes back as a new project.
- The secrets key of the backups can be downloaded there too, after your password and, where it is on, the second step.
- **Version history for a folder without one**: adding a folder as a project can save its first version. You see before which files go in, and which stay out because they are for keys and passwords.
- Failed checks and review comments on pull requests of Azure DevOps reach the agent, as those of the other Git servers do.
- A notification when a new version of Emberline is out, once for each version. It can be switched off.
- A deploy names the files that will be missing on the server because Git holds only a reference to them, as with Git LFS and submodules.
- The regular analysis has its own choice of topics.
- The live browser takes typing, pasting and scrolling on the page itself, and says when its picture stands still.
- Files go with any message to an agent, also without a word. Files dropped on a folder under **Code** go into that folder.
- An idea shows the full instructions an agent would get, before you start it.

### Changed

- How a deploy ended is told wherever it was started, not only from the assistant.
- Each chat with the assistant keeps its own unsent text and files.
- The live browser's picture is sent only when it changed, and is much smaller.
- The skill for strict TypeScript goes only to projects that use TypeScript.
- The ready-made MCP server for PostgreSQL is no longer offered. Whoever turned it on keeps it.

### Fixed

- An analysis by Gemini reads the project and answers. When another agent has to stand in for the one you chose, the report says who and why.
- A container preview starts exactly the configuration that was checked, and a compose file that has Docker Compose start a program outside a container is refused.
- The Git commands Emberline runs itself start no programs that a repository names.
- What waits for a merged pull request starts only once the merged work is in the project here, and you are told when it cannot be pulled.
- Copies to the second place of the backups go on after an unexpected error.
- A clean-up keeps a run's folder when there was no room to save its build outputs, and while another agent takes the run over.
- A task that was postponed, moved or deleted while the one before it started is not started any more, and one with a start time keeps it while its project is archived.
- **Start now** on an idea starts that idea alone.
- An agent's question is answered by itself only in work the factory started.
- An open file is read again when the agent goes on, so it no longer shows old changes.
- Lists, chats and files that could not be loaded say so and can be tried again.
- What you typed and attached is saved before a task moves to Done or starts an agent.

## [0.26.0] - 2026-12-31

### Added

- MCP servers and skills now reach Codex, Copilot, Antigravity and OpenCode too, not only Claude. Aider cannot use MCP servers, and a run that only plans gets them with Claude alone. The settings page says so.
- An MCP server at an address (`sse` or `http`) takes headers, for example a key. They are stored encrypted and never shown again. Its variables, which did nothing, are no longer asked for.
- Your own task templates also keep the agent, the model and the labels.
- **The code in the second place**: the second place of the backups also gets each project's branches and tags, as one file per project that `git clone` opens. It is on for a place you choose now; for one you had, switch on **Copy the code too**. The Backups page names the projects whose Git history is on this server only.
- **A pull request for finished work**: a project can have it opened by itself once the checks pass, in place of the merge, under Repository in its settings. The task is done when the pull request is merged on the Git server, and what waited for it starts then.
- **An analysis by itself**: a project can be analyzed regularly, on the days and at the time you choose, under Analysis in its settings. It is off until you turn it on. You get a message only when something new is found, and no agent starts on it. The next one is listed under Coming up on Home.
- How many new findings an agent may write for each topic of an analysis is a setting of the project, from 1 to 50. It stays at 25 until you change it. The Analysis page and each report say which limit holds, and that it is a limit and no goal.
- Skills can be limited to projects, as MCP servers already could.
- **A password for previews**: one password for the running apps of all projects, under **Settings → General**. It is off until you set it. Where you are signed in to Emberline, previews open without it. Turning it on or off stops the previews that run. It needs the runner of this version too.

### Changed

- Findings that an earlier analysis had already do not count towards the limit any more, so that they leave room for new ones.
- The token limit per task moved from **Agents** to **Usage** in a project's settings, beside the cost limit.
- The file inspector is no longer among the ready-made MCP servers: every agent reads files itself. Whoever turned it on keeps it.

### Fixed

- An agent that two devices continue at the same moment is started once. Two could start in the same folder.
- A clean-up looks again, right before it removes a run or its folder, whether the run was continued meanwhile, and nothing can be continued while it is being removed.
- The clean-up you start by hand keeps a run whose build outputs could not be saved, as the automatic one does, and says so.
- New task asks before the text you typed replaces an unfinished one in the project you switch to. If you say no, each project keeps its own.
- Moving a task to Done asks first when files are attached to it that are not saved.
- An address typed in the live browser stays until it is opened. Escape brings back the address of the open page.
- The live browser's full screen scrolls when the keyboard or the panel does not fit on the screen.
- A menu closes when you leave it with Tab.
- **Open shell** and **Open Claude** show that they are working, and open one terminal however often they are pressed.
- A screen reader hears which tab of the live browser a close button closes.
- The pages Preview, Worktrees and Browser no longer make the server walk through every task's folder every few seconds: a folder is looked at again once its commit, run or build changed, or after a while.
- A task that names a great many file patterns, or a message made up to be hard to translate, no longer holds up the server.

## [0.25.0] - 2026-12-31

### Added

- Emberline says so when it is reached through a web server that `EMBERLINE_TRUST_PROXY` does not name. Every visitor then looks like the same computer, and five wrong passwords from anyone close the sign-in for all of them. With `EMBERLINE_TRUST_PROXY=true` the log advises to give the proxy's address instead.
- **Backups in a second place**: under Settings → Backups, choose a folder, such as a network share, or one of your servers, and every backup is copied there as well. Emberline tries the place when you choose it, and tells you when a copy fails.
- **Start at a time**: a task can start by itself once, for example at night. Set the time in the New task box or in the task, where it can also be changed or taken back. Its card on the board shows it.
- **Coming up** on Home lists what starts by itself next, in all projects: schedules, and tasks with a time.
- A schedule can work as any persona. The template for the weekly audit uses Security.
- **A second step at sign-in**, if you want one: a code from an authenticator app on your phone, under Settings → General. Recovery codes help when the phone is not at hand, and `reset-password` turns the step off.
- **Costs by project**: Settings → Usage limits shows what each project cost this month, and a project can have a monthly limit of its own, in its settings under Usage. At the limit, only the work of that project on API keys waits.
- **Agents of this project**: a project can have other agents for a persona than all the others, in its settings under Agents.
- **Several places for one project**: name them on the Deploy page, such as Test and Live, and bring the version you tried on one of them to another. The assistant deploys to the one you name, and asks when you name none.
- **Feedback on pull requests from GitLab, Gitea and Forgejo**: failed checks and review comments go back to the agent as they do from GitHub, with one press or by themselves.
- An MCP server can be given to some projects only.
- **Upload a backup** on the same page, for example after moving to a new server. The file is checked, then listed for restoring.

### Changed

- An analysis writes up to 25 findings for each topic. It stopped at 15, so that some were only seen once others were fixed. It is told that this is a limit and no goal: a short or empty list is fine.
- **The live browser's phone and tablet sizes** lay the page out as such a device does. They only made the picture smaller.
- **Download archive** on the Code page gives the files of the version that is selected there. It always gave those of main.
- Emberline stays quick as projects grow. Search uses an index, the larger answers of the server travel compressed, the board loads a task's long texts only when the task is opened or searched, and after a small change only the runs it concerns are read again, not all of them. The assistant's chat is loaded when it is opened, its newest messages first. The server also reads far less for its regular work: each agent's log once instead of twice, and only what is new.
- The setting that allowed automatic starts in all projects is now called **Pause all automatic starts** and does what it says. It had the same name as the switch on each board. Your choice is kept.
- What happens when an agent reaches its limit is chosen in one place, under Agent per persona. Usage limits shows the choice and leads there.
- The board's menu has one **Export…**, where the format is chosen.
- A new Emberline makes a backup of its data every night and keeps seven. An existing one keeps the schedule it has.

### Fixed

- The demo page and the file view follow no link that an agent put in the place of its whole task folder.
- Core no longer stops answering for a while over a task that names files with many opened braces or wildcards, or over very long odd error messages, messages to translate and `pyproject.toml` files.
- A stop that did not reach the runner is sent again, until the agent has stopped.
- One task that cannot start for an unexpected reason no longer takes the others of the same start with it. It is tried again later, and the board names it and the reason.
- The clean-up looks at each task again right before it closes its session, so a task that went on meanwhile keeps its agent.
- A task whose folder could not be deleted stays in the list, and the clean-up says so and tries again. The entry was gone, and the folder stayed unseen.
- **Clean up** with failed tasks leaves alone what waits for its usage limit or for its next try.
- A backup that breaks off leaves no half file that looks like a backup.
- A failure to take files out of the next commit, to check the build and test commands of a project, or to delete an old build file is no longer passed over in silence.
- A command that leaves a program running in the background is over when the command is.
- Changes of a file that is too large to show in full say so, and a renamed file is compared with what it was under its old name.
- File names with letters such as ş, ü and é are shown and found as they are.
- A message about a usage limit that did not get through is sent again, like the others.
- The estimate of the usage of a long run counts all its steps, not only the last 200.
- **Renew secret** and **Turn off** for the web address of a schedule ask first, as they cut off every service that uses it.
- What you type while a message to an agent or the assistant is being sent stays in the field.
- A move from the open details of a task that fails says so there. The message only showed on the board behind them.
- Ctrl+Shift+Enter leaves a terminal with the keyboard, and a line below it says so.
- Escape leaves the full screen of the live browser, and Tab stays in it meanwhile.
- A template for a schedule asks before it replaces what you typed.
- While the question of an agent loads, the page says that. It said that the agent did not say what it needs.
- **Download screenshot** in the live browser saves a file, and **Take screenshot**, which kept nothing, is called **Refresh the picture**. **Open terminal** there opens the terminal.
- A screen reader hears that a file was saved on the Code page, and in which folder a file of the list is.
- The templates for schedules and the task that fixes a console error are in the language of the interface.

## [0.24.2] - 2026-12-30

### Added

- **Values for the containers**, under Project settings, Preview and test accounts. When a compose file asks for a password, a token or another value that is not in Git, the page names it and has a field for it, and can make up a random one. Emberline keeps the values encrypted and gives them to the preview of main and of every task, without a `.env` file.

### Fixed

- The assistant could answer, and name tasks, in a language nobody chose, such as German for a project with German texts. It now writes in the language of the interface, and in another one only when you clearly write to it in that language or ask for it.
- A container preview that lacks such a value says which one in plain words, with a button that leads to its field. It showed Docker Compose's own error.
- **Start ready tasks automatically** says why it does not work. When a failed task turned it off, the board names the task, the reason and what to do. When a task cannot start, for example because the repository has no commits yet, the board shows the reason, and Emberline tries again by itself.
- At the daily limit of automatic starts the switch stays on, the board says when it goes on, and ready tasks then start by themselves. It went off without a word, and could not be turned on again.
- An agent that is not signed in no longer takes every ready task with it: the first one that fails stops the rest.
- The switch moves at once when it is pressed, also while the first tasks take long to start.
- The setting for the daily limit says that every start of the last 24 hours counts. It said that tasks you start yourself do not.

## [0.24.1] - 2026-12-30

### Added

- **A save on the Code page asks first** when an agent or another page changed or deleted the file since you opened it. You can go on editing, replace it with yours, or take the new version.
- **An upload asks first** when a file with that name is there already: keep both, or replace it.

### Changed

- With the review by another agent switched on, work whose review failed no longer counts as reviewed. The review is tried again a few times by itself. Then the task waits for you, with the reason and a button that runs the checks again. A second agent that was never signed in still changes nothing.
- A commit from the page of a run, and the push of an agent's answer to a pull request, stop when the changes could not be read to look for secrets. Until now they went on without a word.
- The search for secrets also reads Java, Kotlin, C#, Dart, PHP, Ruby, Swift, C and C++ and more configuration files.

### Fixed

- A backup that Emberline made before an update can be restored from the page. It always failed.
- Ctrl+S while a file on the Code page was still loading saved it empty.
- When the runner went away while Emberline was connecting to it, the connection could stay lost until Emberline was restarted.
- The search for secrets missed one that came after 40 other findings, and lines that begin with `++`.

### Security

- The demo page served files from outside the project when an agent put a link in place of the build folder.

## [0.24.0] - 2026-12-30

### Added

- **False alarms stand apart in an analysis.** The agent that explains the scans also says which warnings cannot do harm in your project, and why. They stand in a closed list at the end of the report, do not count, and no agent starts on them. You can move a finding there or back, and later analyses remember it. A possible password or key moves there only when you say so.
- **What a month costs, and a limit on it**, under Settings, Usage limits, and on **Home**. The cost of work on API keys is estimated from the agents' logs and list prices. Work that your plans cover is shown apart, as what it would have cost.
- **At the monthly limit**, work on API keys waits and goes on by itself in the next month, or as soon as you raise the limit. Agents signed in to a plan and your own models go on. A notification tells you at 80 % and at the limit. Aider and work paid with AI credits report no costs, so the limit does not see them, and the page says so.
- **Labels on tasks.** Give a task labels of your own in its details, at the top of its page once an agent has worked on it, or under Options in New task, or give and take one for several tasks at once with **Select tasks**. The board shows them and its **Filter** narrows it to one, labels of imported issues included. The assistant can change them too, and an export of the board has them.
- **Agent and model of a saved task** can be chosen on the board, under Options of the task, not only when it is made.
- **Attach files to a saved task**, next to its description.
- **No notifications about this project**, under Project settings, Agents. Nothing about it reaches a phone, ntfy or a webhook; Emberline still shows it.
- The theme can follow the device: **Like the device**, next to Dark and Light.

### Changed

- The permission mode that never asks has one name everywhere, **Never ask**. It was called Unattended on a task and Bypass permissions in a schedule.
- `EMBERLINE_TRUST_PROXY=true` believes the proxy that connects to Emberline, and only the last address it names. A proxy that adds to `X-Forwarded-For` instead of overwriting it no longer lets a visitor make up an address. With several proxies in a row, give a list of their addresses.
- The Compose files pass `EMBERLINE_TRUST_PROXY` on, so it can be set in `.env`.
- The analysis page says how much explaining a code scan really uses: several hundred thousand tokens in a large project, not a few.
- Open pages and running agents cost the server less: the list of runs comes without their prompts, the plan is read when something changed, and the conversation, the token limit and the project summary read only what they need.

### Fixed

- A schedule whose time the clocks skip in spring runs right after the change. It was left out for a day, in the Americas also one in the hour after.
- When a merge fails and cannot be undone, Emberline says so. It said that nothing had changed. A merge that somebody left unfinished in the main workspace is not committed with its conflict markers any more.
- Saving or uploading a file cannot be led outside the project by a folder that an agent swaps for a link at that moment.
- Removing an SDK or a tool waits its turn, so it cannot damage an install that runs at the same time.
- Closing **New task** asks first when files are attached or a prepared text was changed.
- **Remove from the plan** and **Dismiss all ideas** ask first.
- The keyboard can tick **Viewed** in the review's list of files. Space opened the file instead.
- The live browser's side panel stays closed when you closed it, and text that could not be sent stays in its field.
- The assistant's chat says that it is loading, the wizard says when it cannot read the folders in workspaces, and a screen reader reads what a schedule did.

## [0.23.1] - 2026-12-30

### Fixed

- Work whose changes are too large or cannot be read is not merged by itself any more. The secret check took them for empty. It now reads large changes in parts, and leaves what it cannot read to you. It also reads files that `.gitattributes` calls binary, and files whose names have letters such as `ş` or, when new, spaces in them.
- In a project whose main branch is called neither `main` nor `master`, the secret and quality checks look at all commits of a task, not only the last.
- The build and test check also runs when a finished task's agent cannot be continued. It was skipped without a word.
- The **X** in the list of shells asks first while something still runs in that shell, and **Discard** in the code editor asks before it drops your changes.
- When the code editor cannot be loaded, it says so and can be tried again. Before, the file looked empty.
- An open live browser no longer has the server read the events of the last twenty runs every second.

## [0.23.0] - 2026-12-30

### Added

- **Archive a project** you are done with, under Project settings, Archive or remove. It leaves the menu and Home, its app stops, and nothing starts in it. Its code, tasks and settings stay, and the Projects page brings it back.
- **Your own task templates.** New task saves its text and options under a name.
- **Signed-in devices** under Settings, General, each with a button that signs it out.
- A notification tells you when an automatic backup failed.

### Changed

- The time of a schedule is chosen: every day, on weekdays, every week or every month. A cron expression still works.
- A review comment no longer asks for a kind; its priority is enough.
- **The first admin password can be set only from a private network.** A visitor from the internet is refused. On a rented server, use an SSH tunnel or a VPN, or set `EMBERLINE_SETUP_FROM_ANYWHERE=true`. [How it decides](SECURITY.md#the-first-start).
- `EMBERLINE_TRUST_PROXY` also takes a list of your proxies' addresses, so that only those are believed.
- `GET /api/health/deep` tells only a signed-in person which check failed. Everyone else gets the overall status, and the answer code is as before.
- The build takes a new version of a package only three days after its release, only from the registry, and only with the same proof of its publisher as before.
- Open pages use less data and the server does less. While an agent works, a page gets only the new steps, not the whole conversation every few seconds. It is told when a project or a setting changes instead of asking all the time.
- The token limit, **Home**'s token counts and the project summary read only what is new or needed, also in projects with long logs and many finished tasks.

### Fixed

- Emberline never follows a link that stands in place of `PROJECT.md`, `CLAUDE.md`, `package.json` or a file in `.emberline`. An agent could have made it show or overwrite a file outside the project.
- The values of an MCP server's environment variables and the address for notifications are not sent to the browser any more, and the address is encrypted in the database.
- Five wrong passwords block only the address they came from, for 15 minutes. Before, many wrong tries closed the sign-in for everyone.
- Restoring a backup restarts Emberline also when the connection to the runner drops at that moment.
- What you typed in a task stays when its panel closes, until you save it or press **Discard changes**.
- Emptying the assistant's chat and deleting a schedule ask first.
- **Home** counts the tokens of analyses, reviews and the assistant's answers. Claude and Codex keep no log of those, so it showed none for them.
- A deployment does not fail any more when the connection breaks off just as the server starts it.
- When a task waits for you because its agent met a blocker, the project goes on with the next task.
- Label sync reads every labelled issue. Before, it stopped after the 200 changed last and said nothing.
- A schedule that you change, pause or delete while others start keeps what you chose, and one that runs every hour or more often no longer pauses for the hour that comes twice when the clocks go back.
- An agent's CLI, installed in a terminal or not, and an SDK are never installed at the same moment. The terminal of such an install now ends with it.
- Creating several tasks at once creates all or none, and a long text leaves room for the agent it asks for.
- Pressing **Open GitHub issue** twice on a finding opens one issue.
- Of two release candidates, `rc.10` is newer than `rc.9`.
- The board, the live browser's tabs and **Select element** work with the keyboard and a screen reader. A task's menu moves it up or down in its column, and **Settings → General** has a switch that lets a screen reader read terminals.
- The board says that a merge is under way when you drag a task to **Done**, and lets you move no other task until then.
- What you type in a terminal while it connects is sent once it has. While the connection is lost, the terminal says that typing is not sent.
- A run, the schedules or the view of changes that could not be loaded say so and can be tried again. Before, a run was called gone and the schedules empty.
- Fields no longer make an iPhone zoom in.
- `hono`, `@hono/node-server`, `glob`, `minimatch` and `semver` are updated to versions without known vulnerabilities. Emberline did not use the affected parts.
- A file pattern with very many wildcards in a task cannot slow Emberline down.
- **Search** confirms a command that changes something, and the first start says so when the browser did not copy the new password.

## [0.22.0] - 2026-12-30

### Added

- **A Helm chart** installs Emberline on Kubernetes, with an Ingress or the Gateway API if you use them. The Docker engine for agents is off there until you turn it on, because it needs a privileged pod. It comes from `oci://ghcr.io/biohazardious/charts/emberline`. [How to install it](deploy/helm/emberline/README.md).
- `EMBERLINE_TRUST_CONTAINER_DNS`, which the chart sets: Emberline knows its own containers also where each has a network of its own, as in many clusters.
- **TrueNAS.** [docs/TRUENAS.md](docs/TRUENAS.md) installs Emberline as a custom app. `deploy/truenas` holds an app for TrueNAS's own catalog, with a form for the address, ports, storage and limits; it is not in the catalog yet.
- **A stack that fits where the program runs.** The assistant and every agent now settle on the system a program is for before they choose a language, and know what Emberline can build for it. A Windows app starts in C# on .NET and ends in an `.exe`, not in Python, which cannot become one here. New project has a preset for Windows desktop apps, and the Tauri and Flutter presets say which systems they are built for.
- **One place for finished files.** In every project, whatever its tools and folders, agents now copy the finished program, installer or firmware to `.emberline/builds/`. Emberline collects everything in it for **Code → Builds**, also archives, and never commits it. The page says which system each program is for.
- **SDK updates without a new Emberline.** Java with Maven, .NET, Flutter and PlatformIO now show a newer release under **Updates** as soon as their publisher has one, and one press installs it. The download is checked against the publisher's checksum, waits for builds that use the SDK, and the old version comes back when the new one does not start. An agent that installs an SDK never replaces a newer one. The Android SDK and the ESP32 QEMU still come with Emberline: their publishers state no checksum that could be used.
- **Several versions of Java and .NET side by side.** **Project SDKs** has one row for each language, with a list of versions to add that comes from its publisher, so a new one needs no new Emberline. Every project gets the version it needs: what its `global.json` or `.java-version` names, what you choose in its settings under Checks, or what its project files build for. Projects that need none of this stay on the version they had.
- **Stop an answer of the assistant.** While the assistant thinks, **Stop** ends it, and you can ask again or choose another model.

### Changed

- **A forgotten password is easier to reset.** **Forgot your password?** on the sign-in page shows the exact command for your install, ready to copy, and a shorter one for the container shell of TrueNAS, Dockhand, Portainer and similar tools. Once it has run, the page asks for a new password by itself, without a restart or a reload. Before, it named `make reset-password`, which works only in a source checkout on the server.
- **Plan:** asking an agent for ideas is a button beside **Suggest ideas** instead of an entry in its menu, and a line below says how the two differ.

### Fixed

- Large models had only two minutes to answer in the assistant, so a big plan often ended without an answer. They now have ten, and local models fifteen. When it takes longer, the chat says so.
- Builds without an extension are collected. A program for Linux or macOS has none, so of a Go project built for Linux and Windows only the `.exe` was offered. Emberline now recognises programs by their content, wherever they were built.
- **Activity** showed a new task's text twice until the agent began its work, when an SDK was added under **Project SDKs** or the project's group gives instructions.

## [0.21.0] - 2026-12-29

### Added

- **Project analysis.** A new page between Code and Git looks over the whole project and collects what it finds in one report, the most important first, each with one sentence on what is wrong and one on what to do; the rest opens on a press. Pick one part, several or all. The quick scans look for packages with known holes (Trivy), leaked keys (Gitleaks, also in the history) and risky code (Semgrep) and use no tokens. In the deep analysis an agent reads the project for security, bugs, the interface, speed and suggestions, without changing anything, and can put what the scans found into plain words.
- **From a finding to its fix.** An agent starts on a finding with one press: on one, on those you select, on all urgent ones or on everything. As many work at a time as the project allows, the others follow in turn, and the report shows how far each one is. Before an analysis you can also choose what agents start on by themselves once it is done; without that choice nothing starts. A finding can also become only a task, or an issue on GitHub. For a security finding of a public repository Emberline warns first. Keys that were found are never shown, neither in the report nor in an issue. What you hide stays hidden, and the next analysis says how many findings are gone.
- **The report at a glance.** A chart shows how much is urgent, how much there is on each topic (a press shows only that one) and how the last analyses compare.
- **The assistant starts an analysis too**, and Help has a topic about it.
- **Updates** lists the three scan programs and updates them. They are downloaded at the first scan.

### Fixed

- The button that opens a collapsed menu again no longer lies under what follows it when there are many projects.

## [0.20.0] - 2026-12-28

### Added

- **Help.** A page in the menu explains how to use Emberline in plain words: what a run, a persona or a branch is, where to find what, what each status means, and what to do when something is stuck. It opens at the topic of the page you are on, can be searched, and leads to the page or the setting it speaks of. Search (`Ctrl+K`) finds its topics too. On a phone it stands at the top of Settings.
- **An introduction for a new install.** Five short steps explain how Emberline works and what is where, sign in the first agent, ask who merges finished work, and begin the first project, by yourself or with the assistant. It opens once by itself, can be skipped, and stays reachable from Help. If only another agent than the preset one is signed in, new tasks go to that one.
- **The assistant runs your app.** Say "run the app so I can open it" and press **Do it**: Emberline starts the app from main and the card shows an address that opens on your phone too, also for an API, with **Open**, **Copy** and **Stop**. It finds out by itself how to start Node, .NET, Spring Boot, FastAPI, Flask and Go projects and plain pages. When an app does not start, the card says why, and **Let an agent fix it** has it repaired; the app then starts again by itself. Before, the assistant told you to start it on your own computer.
- **The assistant brings a project up in Docker.** Say "run it in Docker": when the Dockerfile and compose file are missing, an agent writes them, then the preview switches to the container, starts by itself, and the card shows the address. It never starts the app without Docker instead, and it says so when the Docker engine is off.
- **The assistant does what you ask in Emberline.** After one press it starts, changes and deletes tasks, answers and stops agents, merges or undoes a merge, pushes and pulls, sets up schedules, makes a backup, updates the agents and cleans up Docker. What needs work in the project's files goes to an agent as before. A deletion says that it cannot be undone and waits for your press, except in Full auto.
- **Three modes for the assistant**, on a button under the message box: **Plan** shows the steps and waits for your yes, as before. **Half auto** does them at once, also merging, pushing and changing settings, and asks before it deletes something or changes the live site. **Full auto** asks nothing. They take the place of **Start without asking**; where that was on, the assistant is now in Half auto.
- **The assistant looks before it answers.** It can read a project's files, its Git state, tasks and what their agents said, the app's output, schedules, backups and Docker, instead of asking you. Files that hold keys are never shown to it.
- **The assistant knows what Emberline shows.** Ask for a curl request and it writes the whole one with the real address of your running app. While the app is stopped it says so and gives no address; one that a model makes up is left out. It also knows whether the app still runs an older main, what it printed, what a task changed, which version is live on your server, how much of their limits the agents have used, and which versions are installed. It still never sees the address, sign-in or keys of a server you deploy to.
- **Code → Preview** starts apps without pages of their own, such as an API in .NET, Python or Node, also when they do not belong to a group.
- **Preview opens an address that answers.** An API with nothing at its root showed only a 404. **Code → Preview** now finds the app's endpoints, opens one that answers, and lists all of them to pick from, or takes an address you type. The live browser has the same list. By themselves they only ever open GET addresses.
- **Go through what waits for you.** With two or more tasks waiting, **Go through them** on Home opens the first one. A strip over the task shows where you are, such as 2 of 5, with **Previous one** and **Next one**; once you have answered or merged one, the next one opens by itself. A message you have begun to write is never left behind.
- **Go back to an earlier message** of the assistant's chat. Its text and files return to the message box, to change and send again, and the talk after it leaves the chat. Before that Emberline says what stays: tasks that were started, with a way to undo their merge, and settings and steps that were done.
- **The assistant manages a whole group of projects.** Pick a group beside the projects: one message reaches all of its projects or those it concerns, and each step on the card names its project. From any chat the assistant makes, fills and renames groups and runs the apps of several projects. Ask for a frontend and a backend as two projects of a group and it creates both, writes down how they talk to each other, and lets the one that uses the other wait for it.
- **Search in the chat** with the assistant, also in its cards. It begins at the newest place and finds words without their accents, so "zarlari" finds "zarları".
- **Copy a message or the code in it** with one press. Under each message stands when it was written, and between two days the date.
- **Stuck tasks recover by themselves.** When an agent waits for a program that never ends, such as a server left open by `dotnet run`, Emberline ends the program and the agent goes on. An agent that hangs, or repeats the same steps again and again, is started again with its files as they were, up to twice; after that another agent takes over where you allow it, or the task says what to do. A build or test that is still at work is left alone. The task's activity shows what Emberline did. Before, such a task stayed open until you stopped it.

### Changed

- **Emberline opens much faster**, above all on a phone and over a slow connection. The first page asks for 6 files instead of more than a hundred, together about a quarter of their size before, and a browser keeps them until the next update.
- **The fonts come from Emberline itself**, not from Google: nothing is asked of another site, and the letters look the same without internet.
- **A check installs .NET or Java itself when it is missing.** Before, the check of a finished task failed and told the agent to install it.
- **The talk about a new project goes with it.** When the assistant creates a project, the messages that led to it move into the chat of that project, and you go on there. The chat they come from says where they went. Before, the project's chat began empty.

### Fixed

- **An agent in a group of projects writes in its own copy.** It was told of the folders of the other projects only, and a small model put its files into the main folder of its project, where no review found them.
- **The assistant no longer grows while you select text on a phone.** Firefox for Android counted the handles of the selection as part of the page, so everything that covers the page became larger than the screen.
- The assistant's chat stays where you read when something new comes, and a button leads to the newest message. It used to jump to the end.
- A long line of code no longer makes the assistant's chat scroll sideways; the code scrolls by itself. The empty space under the last line of an agent's text is gone.
- **No waiting mark for ideas that are already in Plan.** An agent that looked for ideas or wrote the plan stayed Ready to review for good, so its project kept the mark beside it while no task on the board waited. It is now done when it finishes, also one from before this version, and the notification leads to Plan. If it changed other files, it still waits for you.
- **A task saved as "Plan only" stays that way.** Started by dragging it on the board or by the assistant, it ran with full permissions.
- **A task dragged into In progress stays where it was when no agent could start**, and the board says why. It used to stay in In progress without an agent.
- An empty column of the board takes a task wherever you let it go, also on its title and its hint.
- **The assistant asks which project you mean when two have a task with the same key.** In the chat about all projects it took the first one it found. Its card now names the project of each task.
- A card of the assistant that you answer later no longer stops, tells or merges the work of an agent that started after it.
- Two chats that are used at the same time no longer mix up their time zones and addresses.
- **What you type under New task belongs to its project.** The draft used to appear in whichever project you opened next. It now also keeps the permissions you picked.
- **An agent can no longer show Emberline's own files with a link.** A link that an agent puts into its project is shown as a link in the changes; what stands behind it is not read any more, by you or by the assistant.
- **Wrong passwords of an agent no longer lock you out.** Emberline's own containers cannot sign in, and many tries at the same moment count one by one.
- **A backup waits for a deploy.** It can no longer be restored while a project is being deployed, and going back to the state before a restore brings the files you gave the assistant back too.
- **A working agent is not taken for a stuck one** while Emberline cannot see its programs. When a program cannot be ended, the task's activity says so.
- In Full auto the assistant asks before it adds an address that stands in a task or an issue and that you never wrote.
- The token of your Git account is no longer sent when an agent has pointed its worktree at another repository.
- Worktrees of old tasks are cleared away also while nothing runs.
- A comment on a change that you begin while the editor still loads lands on the right line.
- On a phone, added and deleted lines have a + or a − beside their color.
- **`Esc` closes one thing at a time.** In a dialog it closed an open hint and the dialog with it. `N`, `J` and `K` do nothing any more while something covers the page.
- **The live browser** no longer shows the page of the app you looked at before, stops asking for pictures while its tab is hidden, and does not reload when you click into its address.
- A message in the corner stays while the pointer is on it, is read by screen readers, and shows over the live browser in full screen.
- A new or a deleted file is shown over the whole width in a review instead of beside an empty half.
- On a phone the assistant can be opened from a terminal that belongs to no project, and hints no longer run out of the screen.
- With the keyboard, the first `Tab` offers to skip the menu. A system set to less motion gets less motion everywhere.
- Some counts were in English in the Turkish interface.
- **An error of an agent with a tab in it** reached Emberline without its text, so a used-up limit was not recognised.
- A task cannot be deleted any more in the moment its agent starts.
- A program that ignores being closed is ended a few seconds after its terminal is.
- An answer too large to pass on is reported at once instead of never.
- **Whole answers in Half auto and Full auto.** A small model often only announced the answer to a plain question, such as a request for an example, and left the example out.
- **No color codes in the reason of a failed answer.** The assistant showed characters such as `[31m` around it.
- A numbered list under **What the agent is told** on the assistant's card is readable again. Its text was squeezed into a narrow column.
- The edge of the assistant's window shows a thin grey line while the pointer is on it, in place of a thick orange bar that looked like a fault. You can still drag it to resize the window.
- The assistant's window on a phone no longer leaves an empty strip at its lower edge, and an open keyboard no longer covers its buttons. The message box has the full width, with the mode, the files and **Send** in one row under it.

### Security

- **The core and ops containers run without any Linux capability** and can gain none. If your stack has its own copy of the compose file, add `cap_drop: [ALL]` and `security_opt: ['no-new-privileges:true']` to `core` and `ops`. Everything works without that too.

## [0.19.3] - 2026-12-26

### Fixed

- **The live browser's buttons stay where they are while it connects.** The row of tabs appeared only then and pushed everything below it down, so a tap at that moment missed. The status and the picture keep their place from the start as well.

## [0.19.2] - 2026-12-26

### Fixed

- **The assistant shows the card for a new project.** It could describe the new project and then say "It named a project that this chat is not about", most of all in a chat from before the update. An answer that misses a part is now put right before you see it, what it said in an older chat no longer keeps it from creating projects, and it no longer asks about an SDK that the agent installs by itself.

## [0.19.1] - 2026-12-26

### Added

- **The assistant creates projects.** Say "I need a new .NET project" and what it should do, and the card shows the name of the new project and its first task. One press creates the project and starts the task; **Edit** changes the name first. Before, it said that it could not, and offered to put the work into another project.

### Fixed

- The assistant knows which SDKs are installed. Before, it could offer to install one that was there already.
- The assistant's window keeps its header in view in a long chat. Moving to a button with the keyboard could push it out.

## [0.19.0] - 2026-12-26

### Before you update

- Get both images, core and runner. The compose file needs no change.
- The agents' sign-ins and saved conversations move from the `runner-home` volume to the `runner-tools` volume at the runner's first start. Nobody has to sign in again. With many saved conversations this takes a few minutes, in which Emberline says that the runner is not reachable. The disk needs room for a copy of them for that time.
- From now on, deleting the `runner-tools` volume also deletes the sign-ins and the saved conversations. Include it in your backups.
- Going back to 0.18.1 works without signing in again. The usage card can stay empty there, and the activity of runs made with this version can be missing.

### Added

- **The assistant changes settings.** Say what you want in your own words, such as "write in Turkish", "no messages at night" or "don't commit before I say so", and it says what it will change and what that does for you, with the old and the new value on a card. One press applies it, in one project or in all. When a wish could mean two things, it asks first. It also adds Git accounts, repositories, SSH keys, MCP servers, SDKs, API keys, servers and test accounts: it fills in what it knows, and passwords and tokens go into a field of their own that the assistant does not see. The Emberline password, restoring backups and anything that gives agents more access stay in Settings.
- **Look first, for one request.** Ask the assistant for work and add "show me before you commit": that work waits for your review, also in a project that merges by itself. On its card you choose whether this holds for the request, the project or all projects.
- A task's details and the page of its run say which persona does the work, next to the agent and its model.
- **Branch from here.** Under each finished answer of a task's run you can start another try from that point: a copy of the agent goes on in a folder and branch of its own, with the files as they were then and your new message. The original stays as it is. Both stand side by side on the task, and you keep one, as with two agents on one task. Claude Code goes on in the conversation itself, and the box says about how many tokens it reads again; the other agents get the files and a summary of the conversation. It works until the run is merged. Files git ignores, databases and containers are not part of a point, and a run from before this version can only be branched from its last answer.
- **Checks for Java, .NET and Python.** Before a merge, Emberline builds and tests Maven projects (`verify`), Gradle projects (`build`) and .NET solutions (`dotnet build` and `dotnet test`), and runs the tests of Python projects in a virtual environment of their own. Commands under `checks` in `.emberline/worktree.yml` still replace them.
- **Java and .NET** under **Settings → Project SDKs**: Java 21 with Maven, and the .NET 10 SDK. Tests of projects made for an older .NET run on .NET 10.
- **SDKs of your own** under **Settings → Project SDKs → Add an SDK**: a toolchain Emberline does not know, from the address of its archive and its SHA-256 checksum. Its programs and variables are there for every agent and check. Agents can suggest one; you decide.
- **Azure DevOps and TFS** under **Settings → Git accounts**: clone, push, open pull requests, see their state and build, and create repositories, on a server of your own (Team Foundation Server 2017 or later) or in the cloud, with a personal access token.
- **Certificates of your own** under **Settings → Certificates**: add the authority that signed the certificate of your Git server, package registry or model server, and Emberline, the agents, their browser and the checks trust it. No restart is needed. [Custom certificates](docs/CONFIGURATION.md#custom-certificates) says what this covers.
- Tests can start their own databases and queues with **Testcontainers**, in agents' runs and in the checks. With the bundled Docker engine nothing has to be set.
- A project's `worktree.yml` can give single services of its preview more memory, such as `memory: { oracle: 3072 }`, up to 4 GB or `EMBERLINE_PREVIEW_MEMORY_MAX_MB`.
- **Work that nothing checked waits for you.** When a task changed code and the project has no build, lint or test for it, such as a Terraform or Helm project without `checks`, it no longer merges by itself: it says **Nothing was checked**, and you merge it or ask the agent to add checks. Changes to texts, styles, data and pictures merge as before. Turn it off for everything under **Settings → Checks**, or for one project in its settings.
- **The next message.** While an agent works you can write what it should do next: it gets the message when it has finished its turn, and until then you can change it, send it now or remove it, from any device. This also works for Codex, Antigravity, Copilot, OpenCode and Aider, which take no message while they work. The turn before it is not merged; the one after it is.
- **Codex shows its steps.** Activity lists each command Codex runs with how it ended, the files it edits, its searches and tool calls, and what it says between them.
- **A finished plan is there to read.** When Claude has made a plan and asks to go on, the plan stands in Activity and in the answer window. Accept it there, or write what to change, and it goes on planning. The answers and plans of Antigravity show as well, no longer only in the terminal.
- **Remind me later.** An agent's question can rest for 15 minutes, for an hour or until tomorrow at 9:00. It leaves what needs you, then comes back with a new notification. You can answer it before that, and an unattended agent is not stopped while its question rests.
- **Pictures before and after.** A changed picture stands in a task's changes and on the Git page as it was and as it is, with its size. A changed drawing (`.svg`) does too, and its lines are one click away.
- **Finish this, then stop.** On **Running**, or from the search: agents finish what they do and nothing new starts, so you can update or restart the server. You get a notification when the last one is done, a line on every page says that new tasks wait, and after the restart tasks start again by themselves.
- **What failed, in one tap.** Activity has a button that lists only a run's failed steps, each with its output and the message it belongs to.
- **Tasks go on by themselves after a restart.** When a restart of Emberline or its runner cuts a task off, the task goes on in its conversation a few seconds later, and its agent is told not to repeat what already took effect, such as a commit, a push or a deploy. It tries up to three times. A task you stopped, or whose terminal you closed, stays stopped.
- **Tasks go on after you sign in again.** When an agent's sign-in has expired, its stopped tasks and the queue that paused for it go on as soon as you signed in to that agent again. A queue you switched off yourself stays off.
- **Checks that could not run are tried again**, up to three times: when a restart cut them off or the runner was away. Before, the task waited for you, and a build that a restart cut off went back to the agent as failed.
- **Run the checks again.** When a task waits because its checks failed, a button runs them on the work as it is now, and the task goes on when they pass. The box names the error, not only the exit code, and opens what the checks printed.
- **Find and tidy up your uploads.** **Settings → Uploads** has a search and filters for the kind of file, the project, where it was given and whether something still needs it. Pick several files, on a phone by resting a finger on one, and download them as one ZIP file or delete them. Before they go, you see how many there are and which of them an unfinished task or a proposal still needs, and can keep those.
- **A full disk is no dead end.** Emberline warns on every page before the server's disk is full and leads to what you can delete. It keeps 64 MB aside, in the file `reserve` of its data folder, and gives them up when nothing else is left, so you can still sign in and make room.
- **New tasks wait for room on the disk.** With less than 256 MB left, new tasks wait, also scheduled ones and those the assistant starts, and they begin by themselves once 512 MB is free. What already runs goes on. The line on every page says so and leads to what you can clean up.
- **Clone a missing project folder again.** When a project's folder is gone from the server, the Git page and **Project settings → Repository** say what a new clone brings back and what it does not, and one button clones it. The tasks and settings stay, and a folder that is there is never overwritten. Without a Git address they say what else you can do.
- **Every page says when Emberline cannot be reached**, for example while it restarts or when your connection is gone, and goes on by itself afterwards. What you were writing stays where it is.
- A schedule that could not start says why, under **Project settings → Schedules**, and sends a notification that leads there: one for each problem, not one for each missed start. It comes with **An agent needs you** under **Settings → Notifications**, and keeps to your quiet hours.

### Changed

- **Settings you type are saved with Save.** Numbers, times, names and texts in Settings no longer save by themselves when you leave the field: a bar says that something is not saved, with **Save** and **Discard**. Switches and lists still save at once and say **Saved.** When you open another page first, what you typed is still there when you come back, and its section says **Not saved**, also in a project's settings. Passwords and tokens are the exception: they are not kept.
- **Project settings show one section at a time**: repository, checks, agents, preview and test accounts, schedules, usage, and removing the project. On a phone the list comes first. Scheduled jobs are called schedules now.
- **Running shows an agent's question with its answers**, above the agents that work. Before, a computer showed only its terminal there.
- On a phone, the tops of a task, **Running** and **Git** take less of the screen, and a project's tab for its settings is called **Project**.
- **A project's plan starts empty**, or with the checklists of its `PROJECT.md`, not with four milestones that every project got. The ones of older versions go away while nothing is in them. A new task goes to the milestone you are working on, and without one to **Tasks without a milestone**. A plan that Emberline or an agent writes no longer renames milestones you added.
- The search lists a task once, and no longer finds tasks by the background that Emberline adds to their prompts.
- **New project** starts with its first choice selected.
- **Home starts with what holds up the most.** The question or review that most tasks wait for stands first, and says how many wait for it.
- **On a phone, a task's changes are one list to scroll**: every file under the other with its changed lines, and no editor to load. Tap a line to comment on it.
- Settings say in one line what happens when an agent reaches its limit or fails, and who answers when the assistant's model fails. The choices open with **Change**. A persona shows its agent and how many fallbacks it has.
- The assistant's card for a deploy shows the command that runs on the server, and deploys only with the command you saw.
- **Tasks you start by hand are built and tested too**, when the project's settings ask for it, and a failure goes back to the agent. Merging them stays with you. Before, they came to Review unchecked when no other task was Ready.
- **All tasks you let the assistant start are merged by themselves** when **Merge when checks pass** is on. Before, the last one waited for you in Review. Say "show me before you commit" to look first.
- An import recognises .NET and Java projects, projects made of several packages, and more databases and test tools. Its summary names all it found, not only how the project is deployed.
- **Settings → Docker** says when the Docker engine does not enforce the memory and CPU limits of previews, as the bundled one does not.
- **Each agent has its sign-in to itself.** Claude, Codex, Copilot and Antigravity each keep their sign-in, settings and saved conversations in a folder of their own, and a run can open only the folder of its own agent. Builds, previews, checks and setup commands can open none. Terminals you open yourself still reach all of them. As with the rest of the sandbox, this needs Landlock on the Docker host; [SECURITY.md](SECURITY.md#kept-inside-the-project) says what it does not stop.
- An agent no longer picks up another agent's personal files by itself, such as OpenCode reading `~/.claude/CLAUDE.md`. Instructions for all agents belong in the project or its group.
- A Python project whose tests fail no longer passes the checks: before, its files were only compiled.
- Imported and new Python projects install their packages into `.venv`. The runner's own Python refuses `pip install`.
- Tests that the automatic checks run can use the Docker engine, as those named in `worktree.yml` could already.

### Fixed

- On a full disk, some changes looked saved and were not. Now each one either is saved or says that the disk is full.
- An agent that finishes or asks something while Emberline restarts is no longer shown as working for another 20 minutes: Emberline hears of it as soon as it is back.
- A next message is neither lost nor sent twice when Emberline is stopped while it sends it. When it cannot tell whether the agent got it, the message says so, and you send it again or remove it.
- The assistant's cards for a project or a group that was deleted say so, and have nothing to press any more. One for several projects leaves out the deleted one and applies the rest. An answer that could not be saved no longer says **Thinking…** forever.
- When the model server the assistant uses was removed, it says so and leads to the choice of another model.
- Deleting a project while another device starts work in it no longer leaves a folder or a run behind.
- A project whose folder is gone from the server says so on its Git page and when a task starts, not "internal server error".
- One schedule that cannot start no longer keeps the others from starting.
- When one of two results for a task is deleted, the task goes on with the other. Before, it kept asking you to compare two.
- A page you open at the very moment an agent asks something, or a task changes, shows it at once. Before, it could miss the change until the next one.
- An SDK that is being installed still says so after Emberline restarts, and two devices cannot start the same installation at once.
- On a phone, long search results no longer lie over each other, the way back on a project group's page is no longer cut off, and the branch on the Git page keeps its name in Turkish.
- The check of a Go project no longer leaves the program it built in the project's folder, where a commit could pick it up.
- Right after an import, a project no longer says that its `worktree.yml` changed: it says that the file is not approved yet.
- With many projects in the sidebar, the page no longer scrolls as a whole and moves its header out of view.
- A link to one file of a task's changes opens that file. Before, it opened the first one.
- CMake's own test programs are no longer listed among what a task built.
- The end of a long build no longer pushes out the error that stopped it: the agent that has to fix it, and you, see the error first.
- Activity no longer says that a build or its tests passed when the agent's command could not tell, as in `npm test | tail`.
- What Codex answers is shown under **Activity**, and the search finds it. Before, it was only on its last screen.
- The models of your own server no longer say they were first seen decades ago under **Settings → Agents**.
- Gradle builds of two projects no longer get in each other's way. Gradle keeps a build server running that the next build uses, and since 0.17.0 that server can only read the project it was started in, so the build of a second project failed. Every build now has its own, .NET's too.
- A Gradle project that is no Android app, such as Spring Boot, is built with `gradlew build`. Before, it was taken for an Android app and its checks always failed.
- The keys you enter for an MCP server reach Claude Code through its environment and are no longer part of its command line.
- **The language is one setting for every device.** Each browser kept its own, so a phone stayed in Turkish after you chose English on the computer. Now every device follows the language in **Settings → General** the next time it opens Emberline; a page that is open offers to reload. A language you choose on the sign-in page becomes the setting once you have signed in.
- **OpenCode with Plan only ends with a plan.** It wasn't told that it may only plan, and could look for the missing tools until someone stopped it.
- **The token line of a local model is easier to read**: `1.42M tokens read · 5.9K written · 20 per second`. Point at it or press it for the exact numbers.
- **A task started as Plan only can do its work.** The agent stayed blocked from changing files for good, also after **Do the ticket** or a message that told it to start, and the page only said that it finished without changes. Now it says that the task was planned, and **Start the work** lifts the block and has the agent carry out the plan, with what you add. A plan of Claude that you accepted also stays accepted when its session is opened again. A message alone still only changes the plan.
- **A run whose agent could not work says why and what to press.** An expired sign-in, an account without usage left, a model that is no longer offered, an agent that is not installed and a model server of your own that is off are each named in plain words, with a button to where it is solved, **Try again** and the choice of another agent. What the agent printed is one click away.

## [0.18.1] - 2026-12-25

### Fixed

- With **Merge when checks pass** off, a finished task of Claude Code waits for your review and can go on. Before, it said that it was stopped.
- **Plan only** keeps every agent from changing files. Codex works behind a lock on the project's folder, and Antigravity and Aider in their own planning modes; on a server whose kernel can't lock, Codex says so and does not start. Antigravity no longer ends without an answer at the first command it may not run, and if it ever gives up without one, the run counts as failed.
- After restoring a backup, requests to the assistant and deploys that were under way when it was made no longer go on by themselves.
- While an agent works that takes no message before it has finished, you can write one and send it afterwards. Before, sending it failed.

## [0.18.0] - 2026-12-24

### Before you update

- Make a backup under **Settings → Backups** and download it. The notes of project groups move into files, and an older version can't use the database afterwards: to go back, you need this backup together with the older images.
- Get both images, core and runner.
- The compose file's Docker engine is now `docker:dind-rootless`. Put that in place of `docker:29.8.2-dind-rootless` in your own file to get Docker's fixes; with the old line everything still works. Your `.env` stays as it is.

### Added

- Agents write to you in the language of the interface: answers, questions, findings, reviews and the titles of tasks they propose. Code, comments and commits keep the project's language. That goes for the commit Emberline makes of a task too: its subject is the agent's, and the task's title where the agent gave none.
- **An assistant** behind a round button on every page. Say in your own words what you want, for one project or for all of them, and it answers, suggests what to do next, or proposes tasks on a card: who does what, in which order, and what each agent will be told. Name an agent or a model, such as "Claude should do it", and that one gets the work; when it is not ready or at its usage limit, the assistant says so and takes nobody else instead. You can change the words or leave tasks out. **Start** starts them, and a check of the app in the browser waits until the work it checks is merged. In a group it can have a feature planned across the projects. Drag the button where you like: it goes to the nearest edge and stays there on that device. Where a page needs its lower edge, such as a run, a terminal, the code or the commits, the button is in the sidebar, and on a phone in the bar at the top. On a wide screen, drag the sides or the corner of the chat that face away from the button to resize it; each browser remembers the size.
- One of your own agents answers: Claude, Codex, Copilot, Antigravity, Aider or a model on your own server. **Automatic** for Claude takes its small, fast model from what Claude offers at that moment, so it moves on when that model gets a new name or a successor. The first agent that is ready answers until you choose under **Settings → Assistant**, where up to three others, also other models of the same agent, answer when it fails, and a day has a limit of tokens. It uses nothing while you don't write, and has no tools: Emberline checks each step it proposes and makes the tasks itself. **Start without asking** skips the card, except after the assistant read a file, and is off. It can't publish, delete or change settings.
- **The assistant follows a request to its end** after one **Start**. Each task starts when its turn comes, and on the card you see how far each one is. Tick on the card what your yes covers besides the work: merging into main what passes its checks, and pushing once all of it is merged; it is ticked already when you asked for it. The chat tells you when a task needs you, when one fails or can't start, and when everything is done, and the notifications you chose come too. If the check in the browser finds problems, they stand in the chat with a proposal to fix them and check again. A new task can also wait for one that the project has already. This follows fixed rules and uses no tokens, goes on after a restart, and **Stop here** takes the yes back.
- **Deploy to your own server.** Add a server under **Settings → Servers**: Emberline makes a key for it, shows you the line to put on the server, and asks you to confirm that it is yours before it sends anything. On a project's **Git → Deploy** choose the server, the folder and the command that starts the new version, such as `docker compose up -d --build`. **Deploy** then sends the committed files there over SSH and runs that command. When the command fails, or the address you gave doesn't answer, the version from before comes back. Files the server has of its own, such as `.env` or data, stay as they are. You can go back to any earlier deploy, and read what the server printed.
- **Ask the assistant to deploy**: "add a theme, merge it, then deploy it". Once the work is merged it shows you the commit, the server and the folder, and deploys after a yes to exactly that, also with **Start without asking**. Agents and the assistant know a server only by its name; its address, user and key stay in Emberline.
- **Files in the assistant's chat**: choose them, drop them on the chat or paste a picture, at most 5 files of 10 MB each and 20 MB together. The assistant looks at pictures and reads the text of Word, PowerPoint, OpenDocument, PDF and plain text files; the originals go to the tasks that need them, as the card shows. Click a file to look at it over the chat: pictures, text, Markdown, HTML, SVG and tables; a PDF opens in a new tab. Where the answering model can't look into a file, the chat says so. A model on your own server gets pictures if its server says it can see them: test the server again under **Settings → Local models** once.
- **Settings → Uploads** lists every file you gave the assistant or a task: with a preview, its size, date and project, and a way back to the chat or task it came from. Delete one, or all that are older than 30 days and that no unfinished task needs. The chat or task stays and says that the file is gone.
- Messages and answers appear at once in every window and on every device where Emberline is open, and a message in another chat is announced.
- **Instruction files for a group of projects**, in place of its one text area. Upload several Markdown files at once or write them on the group's page, read and edit them there, and switch each one on or off. Every task that starts in the group gets those that are on, up to 16,000 characters together, and the page shows about how many tokens that is. Notes you had become the file `notes.md`. They go to every task now, also where the project summary is off.
- **Skills for a group of projects**: upload folders with a `SKILL.md`, which you can also read and edit on the group's page. Every agent works with them: it knows their names and descriptions, and reads the rest from a folder in its worktree when the task needs it. Nothing of it is ever committed. Skills can hold scripts that agents may run, so add only those you trust.
- **Close all** and **Close others** for the open files on **Code**.

### Changed

- **Git → Commits** fills the window on a computer: the list and the open commit stand side by side, end at the lower edge and scroll on their own, so the open commit stays in view while you go through the list. A long list of files scrolls beside its diff, and a comparison under **Branches** scrolls into view when it opens.
- The file list on **Code** shows the size of every file, not only from 100 KB.
- Codex and Copilot get a model that fits the work where Emberline chooses it: strong ones for planning and code, light ones for light work. Before, every automatic choice on Codex was the first model on its list. Models you picked yourself stay as they are.
- OpenAI's withdrawn models (o3, o4-mini, GPT-4o and GPT-4o mini) are no longer offered. Codex and Copilot offer OpenAI's families instead (Astra, Sol, Terra and Luna), each as its newest version. A saved choice of a withdrawn model stays, and a run on it uses the agent's default model and says so.
- The Docker engine follows Docker's latest stable release (`docker:dind-rootless`) instead of a fixed version. It updates when you pull the images again; [Running an install](docs/OPERATIONS.md#the-docker-engine) says how, and how to go back.
- The images are built on Node.js's current LTS line, now Node.js 26 with npm 11, and follow it from here on. Agents' projects run on it too, unless they bring a Node.js of their own; if one with native modules then fails to load them, install its packages again.
- New versions of the tools in the runner: Docker CLI 29.10.2, Compose 5.8.1, Buildx 0.39.1 and the browser tools for agents (Playwright MCP 0.0.88). Reinstall the SDKs under **Settings** to get Java 21.0.13.1, the Android 37 tools, Flutter 3.50.4 and Espressif's QEMU of November 2026.
- From source, `make upgrade` updates Emberline together with its base images and the Docker engine.

### Fixed

- A review of a long change covers all of it: the reviewer gets the smaller files' changes at once and reads the rest from the whole diff. Before, everything after the first 60,000 characters was left out.
- Antigravity reviews, writes release notes and suggests a setup in a temporary folder of its own, with the whole diff and copies of the changed files.
- Claude and models on your own server review, write release notes and suggest a setup with reading tools only.
- Changed lines are marked wherever Emberline compares two versions: commits and branches on **Git**, and **Changes** of a run. Before, both versions were shown without saying what differed. Long unchanged parts are folded, so a small change in a long file is on screen at once; click a folded part to open it.
- A suggested answer to an agent's question comes from Claude Haiku, as it was meant to; Claude Code used Sonnet for it. It reads only the files of that run.
- Closing a file with unsaved changes on **Code** asks first; before, the changes were lost. The tab of the open file scrolls into view, and closing the last file no longer opens another.
- The estimated cost of a task knows Gemini 3.8 Flash, and the prices Google announced for January 2027 count from their day on.

## [0.17.0] - 2026-12-24

### Before you update

- Get both images, core and runner: the new runner is what deletes the old terminal logs and keeps agents inside their project. The logs are gone for good once it starts. The compose file and your `.env` stay as they are.

### Security

- An agent can only open its own project in the workspaces folder, and read the projects of its group. Before, it was only told to. This holds for every agent and for the terminals, builds, checks and previews of a project. It stops mistakes, not an agent that sets out to get around it: the Docker engine and the runner's home are still shared, see [SECURITY.md](SECURITY.md#kept-inside-the-project). It needs Landlock in the kernel of the Docker host, and the app says so when it is missing.
- The runner no longer writes the output of terminals to disk. Those logs were never deleted or used by anything, took up to 16 MB per terminal, and could hold a password that was shown there, such as a test account's. The ones already there are deleted when the new runner starts. Open terminals, a run's last screen and its activity work as before.

### Added

- **Plan a feature** across a group, from the group's page or by picking the group in **New task**. The Product Owner reads the projects and splits the request into tasks for those it concerns, in the right order: a task waits for the ones it needs, also in other projects. The plan appears on the group's page, and nothing is on a board or starts before you agree. You can read what each agent will be told, take tasks out, ask for changes, or dismiss the plan. **Add and start** starts the first tasks and each next one when what it waits for is merged; **Add to the boards** puts them in the Backlog. The agent that plans can read the folders of all projects in the group, except those that allow only local models when its own does not.
- The columns on **Code** and **Changes**, and the browser beside a run, can be dragged to the width you like. The arrow keys move them too, and a double-click puts them back.
- **Code** opens again with the files and folders you had open. Folders start closed. **Ctrl P** goes to the file search, and Enter opens the best match.
- On a wide screen a run shows its changed files, checks, agent, working time and branch beside its activity.
- After an answer or a merge, the run page offers the next run that waits for you.
- A dismissed idea can be brought back with **Undo** for 8 seconds.
- Every project has a colour, shown beside its name.
- On Home, **J** and **K** go through the runs. The keys **1** to **9** go to an answer the agent offered, and Enter sends it.
- A terminal that fills the page has **Back**, which leaves it running, and **End terminal**, which asks first while something still runs in it.
- **Code → Files** picks several files and folders at once: with Ctrl or Shift and a click, with **Select files**, with a long press on a phone, or with the arrow keys and Space. Picked files can be copied, moved, duplicated, renamed and deleted. A row's menu has the same actions, and **New folder** joins **New file** and **Upload files** under the plus.
- After each of these actions **Undo** takes it back. None of them writes over a file without a question, and an open file goes along with its unsaved edits when it is moved. What was deleted or replaced waits for a day in `.emberline-trash` in the workspaces folder, outside the repositories.

### Changed

- **Token limit**: Claude Code, Codex and OpenCode now pause between two steps, before the step that would pass the limit. Before, one long step could take a task far past it. Only a step much larger than the last one still goes over, or several subagents at once.
- A preview in a group can start as many other projects as it needs; before, 5 was the limit. Projects that don't need each other start at the same time, up to 4. When the server gets short of memory or preview ports, Emberline starts no more, and the preview runs with those that are up. The Preview page says which ones were not started and why.
- A new look for the whole app: the page is a sheet beside the sidebar, and the title, the views and the actions share one bar that stays in place.
- Ideas have one **Add to plan** button. Its arrow has **Add to plan and board** and **Start now**, and it remembers which of the first two you used last.
- The filters on **Tasks** are behind one **Filter** button.
- A run shows what you wrote. What Emberline added for the agent is behind **Show what Emberline added**.
- The sidebar stays folded when you fold it.
- **Git** shows the commits and the open commit in turn on a window up to 1080 pixels wide, where the two had too little room side by side.
- **Home** has two columns on a wide screen: the runs, open ones first and finished ones under them, and Usage on the right.
- On **Home**, the title **Notifications** stands over what happened while you were away and the line that nothing needs you.
- Every dropdown opens as a list in the page, right at its field, on phones too, where the system's popup opened before. Typing the first letters finds an entry, and a group's projects stand under it.
- A run that was stopped, failed or closed without a merge says so. Only merged work is **Done** with a check mark.
- The content of a page starts at the edge of its title instead of in the middle of a wide screen.
- On a phone the project's name heads its pages, Settings pages start with one title, and rows of buttons and fields break where they should.

### Fixed

- A page or screenshot an agent saves from the browser under a plain name, such as `login-page.yml`, no longer lands among the project's files. A check that changed nothing could look as if it had, and what the page showed could be merged. This needs the new runner image.
- An agent's browser step no longer fails on a page whose text holds a Unicode line or paragraph separator. This needs the new runner image too.
- **Home** and other long pages no longer scroll past their end, with a second scroll bar.
- More texts are in Turkish, such as the kinds of project on **Code → Preview** and **Worktrees**.
- **Settings → Updates** no longer shows an older release as the next version of a newer one.
- The bar with the page's title stays in place on **Settings** and **Project settings** too, and on a phone on the pages without a project's tabs.
- In Turkish, a task's title is no longer changed in the lists on **Code**.
- An update, an install or a sign-in in a terminal no longer marks **Code** of the last project as open.
- A page and a Settings section open at their top, not where the one before was scrolled to. The browser's Back returns to where you were.
- A terminal's title is no longer cut on a phone, and the page says when the terminal was ended in another window.
- **Activity** no longer calls a finished step stopped when an agent used several tools at once.
- A new file on **Code** no longer empties a file that has the same name.
- Files under `.git` can no longer be written from **Code**.
- Unsaved edits are no longer lost when you open another page: files on **Code**, also of another worktree, the agents and tools in **Settings**, and the notes of a project or a group. They are there again when you come back, and the browser asks before it closes the window.
- On a phone, deleting the open file on **Code** no longer reports it as missing.

## [0.16.0] - 2026-12-23

### Before you update

- Get both images, core and runner: the browser, the previews and the test accounts need the new runner. The compose file and your `.env` stay as they are.
- An app you signed in to under **Code → Browser** is no longer signed in for agents. If a check has to sign in, save a login made for testing under **Project settings → Test accounts**.
- What starts work or sends something by itself is off until you turn it on: scheduled jobs through a web address, sending GitHub feedback to the agent and pushing its fix, and the token limit.

### Added

- **Project groups**: projects that make one product, such as a backend, a frontend and a landing page, can be put into a group under **Projects → New group**. Each keeps its own Git repository, tasks and settings. The group's page shows what needs you in any of them, holds notes that every agent in the group gets, and says what each project is for, which others it uses and which file describes what it offers. A task is told this and what the projects it uses finished lately, up to about 750 tokens beside its project summary, and without using a model.
- A task can wait for a task in another project of its group. When that one is merged, the waiting task gets its handoff and starts in its own project, if automatic starting is on there. Before a project leaves its group or is removed, Emberline lists the tasks that still wait across it and asks.
- Previews of a group work together. **Start** on a project also starts the projects it uses, from their main, and gives the app their addresses in variables such as `EMBERLINE_URL_API`, so a web app shows the data of its API. One start brings up at most 5 other projects. They are shared between previews, stop with the last one that needs them, and follow merges into their main. The Preview page sums them up in one line that opens into a list, says why one is left out, and can start without them when one fails.
- Main of a project that uses another one, or is used by one, has a preview for apps that run by a plain command, such as `npm run dev`. It runs in a checkout of its own, so nothing it writes gets into the main workspace, and shows edits that are not committed yet too.
- **Restart** on a preview starts it again with the files as they are now. In a group, one of the projects it uses can be restarted alone, at the same address, and **Restart all** restarts everything.
- **Home** can show the runs of one group, and the sidebar lists groups that fold.
- **Code → Browser → Select element**: click a part of the page and say what should change. The agent gets your words, a description of the element (selector, markup and styles) and a picture of it, so an agent that can't open pictures can use it too. On main's app this opens **New task** with everything filled in; on the app of a task it can go straight to that task. What comes from the page is kept in files of its own, marked as page content and cut to size, and without what password and hidden fields hold. Nothing is sent until you press the button.
- A scheduled job can have an agent and a model of its own; without one it uses the agents of the Coder as before. Jobs can be edited now too.
- Another service can start a scheduled job through a **web address**: a `POST` with the job's own secret in the `Authorization` header. It is off until you turn it on under **Project settings → Scheduled jobs**, the secret is shown once and can be renewed or switched off, and it gives access to nothing else. A job starts once a minute at most and within the daily limit of automatic starts. The agent gets the text a caller sends as information, not as instructions. A job can also go without a schedule and wait for its web address alone.
- **Project settings → Token limit** pauses a task once it has used the tokens you choose, and asks whether to go on. Its files stay, and **Go on** continues the same run until it has used as many tokens again. It is off until you set it. Copilot and Aider report no tokens, so it does not stop them, and Antigravity is counted only when it has finished.
- **Let two agents try it**, on a task that has not started or is starting over, gives the same task to two agents or two models. Each works on a branch of its own, and you compare the results and keep one. Only that one can be merged; the other is removed with its branch. It uses about twice the tokens, takes two places among the runs at the same time, and is never on by itself.
- A run whose pull request is on GitHub shows the **failed checks and review comments** it got, and sends them to the agent with one press. **Push the changes to the pull request** then takes the fix there. **Project settings → Pull request feedback** can do both by itself: Emberline asks GitHub every 5 minutes, so nothing has to reach your server, and stops after 3 rounds in a row. Only comments from people who may write to the repository count, and checks that a comment can start are left out. A fine-grained token needs to read Actions and Commit statuses for the checks.
- **Project settings → Test accounts** keeps logins of your app for checks in the browser. When the app asks to sign in, the agent uses one. **New task** shows which (**Signs in as**), and you can pick another, each in turn, or none. A check that could not sign in says so and leads to the settings. The agent gets the password, so save only logins made for testing. Emberline stores passwords encrypted and hides them in the browser's activity list and the run's Activity. The agent's terminal, the runner's saved log of it and the session file of the agent's CLI can still hold them. This needs the new runner image. A sign-in with a code sent by email, or through Google, is not possible yet.
- The CI state beside a pull request counts GitHub Actions too, and no longer says pending when there are no checks.
- An idea has two buttons: **Add to plan**, and **Add to plan and board**, which also makes it a task on the board.

### Changed

- **Tasks → Plan** and **Tasks → Board** filter by status, persona and priority with a list for each, and the text field only searches.
- In the plan, a task that is not on the board says **Not on the board** and has an **Add to board** button. Before, it said "To do", like the tasks on the board, and the action was in its menu.

### Fixed

- In Turkish, token counts are written with a decimal comma, such as 4,32M, like the other numbers.
- The live browser of a project stays quick, and clicks in it arrive, while another project's or an agent's page is open too. Before, every other picture took 3.5 seconds and clicks were lost. This needs the new runner image.
- Each run has a page and cookies of its own in the browser. Before, two checks at work at the same time drove one page, and a check could find itself signed in from an earlier one. A run's page shows that run's own browser page, also while other agents are at work. When two agents check the same address, it says that it can't tell them apart, and **Code → Browser** shows the page that was used last. This needs the new runner image.
- In Turkish, the agent's own result of a check is no longer translated in places.
- **Code → Browser** no longer says that there is nothing to open while it shows an agent's page.

## [0.15.0] - 2026-12-23

### Before you update

- Get both images, core and runner: the browser tools for the other agents and the Antigravity changes need the new runner.
- Look at **Settings → Agent per persona** afterwards. A model you chose that your account no longer offers stays as it is and is marked there; until you pick another one, its runs use the agent's default model.
- An installed Emberline keeps its password. Only a new install, or one after `make reset-password`, lets the first visitor choose it, so open it before the internet can reach it. `EMBERLINE_SETUP_TOKEN` no longer does anything.

### Added

- **Settings → Agent per persona** takes personas of your own: give one a name, instructions and a model strength, or start from a copy. The predefined ones can be edited and reset too. Deleting one asks who takes over its open tasks, and it can be restored.
- **Suggest with AI** picks the agents of all personas from what you have and what you wish for. Like the presets, it shows each change first, and nothing applies until you save. The reasons are in the language of your page.
- When an agent fails, or is not installed or signed in, the next agent of the persona can go on with the task. The switch is under **Agent per persona** and is off until you turn it on.
- **Project summary**: each task starts with a short summary of the project, up to about 1,000 tokens: your notes, the tasks in progress, and what was finished lately with the handoff its agent left. Emberline writes it from what is stored already, without using a model. **Project settings → Project summary** shows it, takes your notes and turns it off. With **Every other task** it compares the tokens and tool calls of runs with and without it.
- **Home** shows usage: tokens of the last 24 hours and of each of the last 7 days, how fast the model writes, and how much of the 5-hour and weekly limits is used, for each agent. The numbers come from the logs of Claude Code, Antigravity, Codex and models on your own servers. Copilot and Aider report none, and the card says so when they are on.
- Antigravity, Codex, Copilot and OpenCode use the live browser like Claude Code does: they open the run's preview, click and type, and their steps show as they happen. Their persona's Playwright switch in Settings counts for them too. Aider can't, because it takes no such tools.
- The page of a run that checks the app shows the browser beside its activity: the agent's page as it is now, its latest steps, and whether it is in the browser, thinking, waiting for you, starting the app or at work elsewhere. **Code → Browser** says the same, also for a check that was started somewhere else.
- A QA check ends with a result. One that passed is Done. One that found problems lists them and offers **Fix the problems**, and one that could not test the app says why.
- **Settings → Usage limits** shows Antigravity's 5-hour and weekly limits, for Gemini and for its other models, and the tokens it used. It needs `agy` 1.5.22 or later.
- Antigravity can run on a Gemini API key. Save it under **Settings → Agents → Antigravity** and choose **API key** as the sign-in method of a persona under **Agent per persona**. Google bills it per token, and it offers Gemini models only. The Google sign-in stays the default, also when a key is already saved for Aider.
- **Code → Browser → Send keys** has a small keyboard with Del, Home, End, the arrows, Shift, Ctrl and Alt. Shift, Ctrl and Alt stay down for the next key, so Ctrl and then A selects everything.
- `EMBERLINE_INSTANCE_NAME` gives an install a short name, such as `Test`, shown beside the logo, on the sign-in page, on a phone's bottom bar and in the browser tab. Two installs on one address no longer sign each other out when one of them has a name.
- **Code → Files** shows Markdown, HTML, SVG and CSV or TSV files as code or as a **Preview**. Unsaved edits show in the preview and stay when you switch back, and a link in a Markdown file opens the project file it names. A PDF has **Open in new tab**, for the browser's own reader. The files can come from anyone, so nothing in them runs: an HTML page shows without its scripts and without anything from the internet, but with its stylesheets and pictures from the project. The **Preview** tab still runs the whole app.
- **Settings → Notifications → Quiet hours** sends nothing between two times of the day, in the time zone of the browser that turned them on. When they end you get one message with what still matters: a question answered meanwhile, or a run you have seen, is left out.
- A task shows its **Usage**: the tokens of all its runs, those that were cleaned up later included, and what they cost. Runs on an API key get an estimate from the provider's list prices. Runs on an agent's sign-in or your own server have no price of their own, and the task says so, as it does when a price is not known or an agent reports no tokens.

### Changed

- The first start asks only for a new admin password. The setup token from the log is gone.
- **Agent per persona** shows every agent of a persona in the order they take over, and marks one that is not ready. **Presets** replace **Apply preset**: balanced, best quality, save usage, split the work, my own models and add fallbacks. They use only agents that are ready, and never add one that is paid per token as a fallback.
- A run's activity lies on a card, and shows the latest steps while the agent works. After half a minute without a new one it says so. **Changes** lies on cards too, with all its buttons in one row.
- Signing in to Antigravity uses `agy login`, which prints an address and takes the code. An `agy` older than 1.5.28 still opens its own screen.
- **Settings → General → Updates** shows which `agy` is installed and whether Google has a newer one.
- Token counts under **Settings → Usage limits** include the work of Claude's subagents, and a finished run's log is read once instead of at every refresh.
- What the browser tools save goes to `.emberline/browser` in the run's worktree and is never committed. It went to `artifacts`, and from there into the project.

### Fixed

- The tokens of a Claude run were counted almost three times, because Claude logs one answer on several lines. This also made the comparison under **Project settings → Project summary** too high.
- Antigravity showed as not signed in, and its runs refused to start, after signing in with a newer `agy` (seen with 1.6.2), which keeps its sign-in in a file with another name.
- The sign-in command shown under **Settings → Agents** works on every install: it is the CLI's own, for an Emberline terminal, instead of a `make` command that only a source checkout has.
- **Update** did nothing for Antigravity and still said it was done: Google's installer leaves an `agy` that is already there alone. Emberline now runs `agy update`.
- After signing in to an agent, its model list stayed the one Emberline ships until the next day or a manual refresh, so Codex offered models such as `o3` that a ChatGPT account can't use, and its runs failed at once. Emberline now reads the list within seconds of a sign-in, or of turning an agent on.
- The model pickers leave out models the agent's own list doesn't have, and when Emberline or a planning agent picks a model, it is one from that list. A Copilot account that only has automatic model choice is offered just that.
- A model saved for a persona could run as a different one: `gemini-pro` on Antigravity started the weaker `gemini-pro-orchestrator` where the account lists no Gemini Pro. It is now marked as not offered, like `gemini-flash` there, and its runs use the agent's default model until you pick another one.
- Claude Code's new question about its fullscreen renderer stopped Emberline from reading Claude's model list, and could take an answer meant for the agent. Runs and the model reader no longer get it.
- The message on a failed run could name a note or a tool call as the cause. It now says what ended the run, such as a runner restart. A failed Codex run shows the error itself instead of the lines before it.
- When another agent took over a task, the earlier agent's run was listed as "Done". It now says why it ended.
- **Code → Browser** and the run's page said "passed" for a QA check whose agent never opened the browser, while its task was held as not tested. They now say it was not tested, and why.
- The daily limit on automatic runs, and the usage of the last days beside it, left out finished runs that Emberline had already cleaned up. As it keeps the newest 10 of each project, a busy project could go past its limit. Every run counts now, so such a project may pause where it did not before; the limit is 40 a day unless you changed it.
- **While you were away** left out runs that were cleaned up before you came back. It counts them now, and says how many are no longer listed.
- A task that Claude finished and Emberline merged by itself was listed as "Stopped", so **While you were away** and **Home** did not say that it was merged.
- A QA check that found nothing to change was held as "Finished without changes".
- On a phone, the list under **Code → Files** was squeezed into a small box. It now has its full length, with rows that are easy to tap. On a computer, a long list scrolls inside the window beside the open file.
- **Send keys** had no Del key, and typing `Del` wrote the word into the page. A full stop sent as a key deleted text instead of being typed.
- Several places had large gaps or squeezed text, mostly on a phone: the browser's **Send keys** and side panel, project settings, the agents under **Settings → Agents**, and the changed files of a worktree. A run with a long title and an open question left its activity and its terminal only a few lines; now the page scrolls.
- Files the agent of a QA check had changed went into the project without a word: by themselves when the check passed, and after "There is nothing to merge" when you marked its task done. Emberline now names them and merges them only when you say so, on the run's page, on the board and under **Code**. A fix you asked for with **Fix the problems** is still merged like other work.
- **Home** says how a held QA check ended, such as "The app was not tested", instead of only that it was checked, and its button says **Decide** when there is no problem to fix.
- The code hygiene and secret checks could blame a run for files it never touched: with only new, uncommitted files, or no changes at all, they read the last commit of `main`. An automatic run was then asked to clean up code that was not its own, or held for a person. They now read only what the run changed.
- In Turkish, texts with a number or a list of files in them stayed in English or came out half translated: on **Changes**, in the reasons and suggestions of a held run, and in the messages of a pull on the **Git** page.
- In Turkish, some other messages had an English part too, such as "Testler passed" in a run's activity, the notifications about a used-up quota or a stopped release, and the refusal of a compose file with fixed names.
- The reason a run is held changed the first letter of a branch name to a capital, such as "Main moved on". Messages that open with a host or a path keep it as it is too.
- A small text with a very wide table, or with links full of spaces, could freeze the page that showed it as formatted text.
- **Code → Browser** kept the message about an address it can't open after the next one had opened.
- Two visitors finishing the first setup at the same moment could both set the password; now only the first one does. The others are taken to the sign-in page.

## [0.14.0] - 2026-12-23

### Changed

- A new look for every page, in both themes. Lists, settings and forms lie on cards in the middle of the page instead of thin lines at its left edge; buttons, fields and lists to choose from share one height and style; switches that are on are green, and each status has a clearer mark.
- **Home** groups finished work by day and shows each run on one line with its task, project and time. **Running**, the board's empty columns and other empty places say what goes there.
- The board's columns look alike, a milestone in the plan shows its progress as a bar, and **Git** shows commits, branches and the release on cards, with a diff that uses the height of the window.

### Fixed

- The browser no longer fills your Emberline password into **Settings → Local models**, from where it could have been sent to a model server as its key.
- **Start playtest** in **Code → Browser** uses the page it is on. It fills in fields, picks options, presses buttons and follows links of the app, and leaves alone what deletes, pays or signs out. A page that is a game is played with Space, the arrow keys and clicks. It says each step under **Activity** and ends with the number of console errors.
- **Run QA check** can be watched in **Code → Browser**: the page stays open when the check starts, and one line says what the agent does now, with a link to its task. The picture marks where an agent or the playtest clicks and types.
- **Activity** in **Code → Browser** says each step in words, such as "Clicked Sign in".
- **Code → Browser** opens the project's container preview when it runs. It stayed on the static demo, "No playable demo bundle found", until you chose **Open project demo**.
- A click in **Code → Browser** landed below the place you clicked, for example in the password field instead of the e-mail field above it.

## [0.13.0] - 2026-12-22

### Added

- Emberline speaks Turkish. Choose the language under **Settings → General** or on the sign-in page; English stays the default. The interface, the errors and statuses, and the notifications are translated. Prompts, logs and what agents write stay as they are. [docs/TRANSLATING.md](docs/TRANSLATING.md) says how to add another language.
- **Settings → Backups** makes a backup of Emberline's database, daily or weekly by itself if you like, and lists, downloads, deletes and restores them. A restore first makes a backup of the present state, checks the chosen one on a copy, and restarts Emberline. Your password, sign-ins and backup schedule stay; tasks that were under way in the backup are stopped instead of started again. Code and git history are not part of a backup. The schedule is off until you turn it on.
- **Undo merge** takes one run's work out of the working branch again and keeps everything merged after it. It is in the run's menu, on its **Changes**, and in **Git → Commits** on the commit of the merge. It names the files that change first, makes a new commit instead of rewriting the history, and sends the task back to Backlog, where nothing starts it by itself. **Bring merge back** reverses it. Where later work changed the same places nothing is touched, and a task can do it instead. **Roll back to this commit** still moves the whole branch back.
- **While you were away** on Home: after half an hour or more without you, one line says how many runs merged by themselves, failed, came to need you or became ready to review. **Show these** leaves only those runs on the page, and **Got it** closes the line on every device.

### Fixed

- A merge or a review no longer misses an edit that keeps a file's length and is made within a second of the run's checkout.
- A run that Emberline merged by itself is dated by the merge, not by the end of the agent's turn before it.
- **New task** (or N) right after a page opens no longer shows the project wizard when you already have projects. It opens the task box as soon as they are loaded.

## [0.12.0] - 2026-12-22

### Changed

- The bar at the bottom of a phone's screen is one low row, with each icon beside its name.
- On a phone a run and a terminal show their project's pages at the top like the rest of the project.
- What runs now has its own page, **Running**, in the sidebar and in the phone's bottom bar, with a count. It was behind **Watch several** on Home, which a phone never showed. On a phone it is a list with each run's agent, model and time.
- The **Done** column of the board shows its ten newest tasks, and the rest behind **Show all**. A task you move to Done yourself goes on top, as one that a run finished does.
- **Settings** on a phone opens on a list of its sections instead of a dropdown. Each section is a page of its own, and Back returns to the list.

### Fixed

- In Firefox on Android an empty strip as tall as the system's buttons stood under that bar, and under the buttons of the new project steps.
- On a phone, tapping a file in **Code** or a commit in **Git** seemed to do nothing: it opened far below the list. The list and what you open now take turns, and Back returns to the list where you left it.
- On a phone a whole row on **Home** and **Projects** opens it, not only the words of its title.
- On a run of another project than the last one opened, the sidebar showed the wrong project's pages.
- **Code → Preview** was a little wider than a phone's screen.
- Back closes an open task and stays on the board, instead of leaving the project.
- A table in an agent's answer split words over several lines in its narrow columns. Its columns now fit their words, and a wide table scrolls.
- **Usage limits** said **resets in 0s** for a limit that had already reset.
- The badge of a signed-in agent in **Settings** had two check marks.

## [0.11.2] - 2026-12-22

### Fixed

- **Container previews** all failed with **docker compose up failed (exit 1)**: Emberline wrote their memory limit in a form that its version of Docker Compose refuses.
- A **More** menu could open past the edge of a phone's screen or behind the bar at its bottom, for example in **Code → Browser**. Menus now stay inside the screen, open upwards where there is more room, and scroll when they are too tall.
- **Antigravity** runs on **Flash** or **Argon** failed after Google withdrew those models: Emberline went on asking for the last one it had seen. Such a run now uses Antigravity's default model and says so on the run.
- When an agent's CLI refuses to start and prints a long list after the reason, the run shows the reason instead of the end of the list.
- What a build or a merge says no longer touches the view under it in **Code → Preview**.

## [0.11.1] - 2026-12-22

### Fixed

- **Pasting into a terminal on a phone**, for example the code of a CLI's sign-in: the keys under the terminal have **Paste**, which opens a field where the phone's own Paste works (also over plain HTTP), and **Enter**.
- A terminal opened before its font had loaded grew taller than its place at the next resize and covered what was under it.
- On a first start the agents' CLIs could show **Install failed: the runner is not reachable**: core tried before its runner answered, and not again. It now waits for the runner.
- An agent nobody has signed in to is no longer asked for its model list, which left a notice that the list could not be read.
- The address of a deleted project says that the project is gone and leads to **Projects**, instead of an empty board with a **Retry** that could not work.
- An old run whose session log is gone said that its terminal has everything, though that terminal is closed. It now says what is left.
- `.env.example` says which preview ports to use on TrueNAS, whose own monitoring holds 4317 and stops the start.

## [0.11.0] - 2026-12-22

### Added

- **Home** lists every run once, in every project, by what it needs: **Needs you**, **Ready to review**, **Working**, **Waiting**, **Done**. A question opens in place with the agent's options, so answering is one click. **Watch several** shows the running agents' terminals side by side.
- **One status everywhere.** The board, the run page, the project list and notifications show the same five statuses. **Waiting** says what for and until when. What you have seen or dismissed holds on every device.
- **One page per run**, opened from everywhere, with three views:
  - **Activity** shows each turn as your message, what the agent did, its answer and its test results. It is read from Claude Code's session log; the other CLIs get a simpler version. If the log can't be read, the page says so and opens the terminal.
  - **Changes** is the diff and its comments.
  - **Terminal** is the agent's own screen. Watching it no longer resizes the agent's session.
- What an agent asks stays above the message box, permission prompts with the CLI's own choices. A message you were writing survives a reload.
- **New task** from anywhere, in any project, also with the `N` key: text, files, **Start** or **Save for later**, with the agent, model, persona and permissions under **Options**. It can plan a larger idea as several tasks first. If a task can't start now, it says why and offers the fix: install the CLI, sign in, use another agent or allow one more at once.
- A task keeps the permissions you chose for it, also when Auto-start starts it.
- **Changes** says first whether the work can be merged and, if not, why: failed checks, conflicts, open comments. Each check shows its result and output, and comments can be sent back as one request.
- **Roll back** in **Git → Commits**: open an earlier commit of the working branch and choose **Roll back to this commit**. It names the commits that go, waits for a running merge, refuses while there are uncommitted edits, and keeps the old state as a backup.
- **Local models.** Add a server with your own models in **Settings → Local models**: Ollama, LM Studio, llama.cpp, vLLM or another one with the same APIs. **Test connection** runs from where the agents run and says in plain words what is wrong, which models are there, how much context they have and whether each can edit files.
  - **OpenCode** is a new agent and the recommended one for local models. Codex and Aider can use them too, and Claude Code as an experiment that Anthropic does not support.
  - Each server has its own number of places. Its tasks need no slot of the cloud agents, and a usage limit does not hold them up. If the server is off, they wait and continue when it is back.
  - A local model can stand in an agent's fallback chain. The run then says that it switched, and shows tokens and speed.
  - **Use only local models** in a project's settings: no agent, review, suggested answer or plan there uses a model in the cloud. This is not a network block.
  - Your logins and cloud keys are never sent to such a server.
- **Notifications in your browser**, also while Emberline is closed: **Settings → Notifications → Notify this browser**, per device. Needs HTTPS; on plain HTTP the page offers ntfy instead. Tapping a message, in ntfy too, opens the run it is about. Nothing new is installed for it.
- **Emberline installs as an app** on a phone or computer, over HTTPS.
- **The first three steps on Home**: connect an agent (a login or your own model server), add a project, start a task. They pick up where you left them.
- **Search** (`Ctrl K`) also finds tasks, runs, what an agent said or was told, and single settings.
- A bar at the bottom of the screen on phones, with Home, Projects and Settings.

### Changed

- **One navigation.** The sidebar holds Home, your projects and Settings; the open project shows **Tasks**, **Code**, **Git** and **Project settings**. Old addresses lead to the new places:
  - Overview, Inbox and Fleet are now **Home**.
  - Board and Roadmap are **Tasks**, with the roadmap as its **Plan** view.
  - Build outputs, Live browser, the live demo, worktrees and shells are views of **Code**.
  - Docker is a tab in **Settings**. Scheduled jobs and the budget are in **Project settings**.
- Finished work is **Ready to review** until it is merged, dismissed or sent back; opening it no longer hides it. Work that Emberline merged by itself goes to Done and stays on top of it until you have seen it.
- **Merge when checks pass** is one switch, in Settings and per project. It replaces the separate settings for merging and for moving a task to Done.
- The board has one filter field for text, agents, personas and labels, and **Start ready tasks automatically** is a switch on the board.
- **Settings has two levels**, Basic and Advanced, with one search over every setting. **Agents**, **Usage limits**, **Finished work**, **Git accounts** and **Notifications** are pages of their own. Old `?tab=` links still work.
- One type scale, one corner size per kind of element, fewer boxes and badges, and monospace only for code, paths and ids.
- Project settings show one row per check: the default, on or off.
- You get a notification when a run fails, as you do for a question.
- Messages about Emberline itself are one line on top of the page, the most urgent first.
- A ticket without files to merge is closed with **Mark done**.

### Removed

- The run panel on the board, the answer window, the separate review page, the **Start run** form, the request box, the board's quick-add and the quick tweak. The run page and **New task** do their work; old review addresses lead to **Changes**.
- The top bar, the all-projects switches, the Fleet's fixed layouts, thumbnails and prompt to all, the **Next steps** cards and example prompts, and the checkpoint list (rolling back is in Git now).
- The routing presets that set every persona to one level, and the settings `personaAgents` and `personaModels`, which `personaRoutes` replaced in 0.2.0.
- API: `/api/projects/:id/recommendations`, `/api/projects/:id/checkpoints`, `/api/projects/:id/rollback`, `/api/projects/:id/factory-request` (now `/api/projects/:id/tasks`) and `/api/runs/:id/screen-text`.

### Fixed

- A run whose agent is still working or waiting can no longer be merged halfway.
- An agent CLI that has ended is no longer shown as asking a question.
- The report of a second agent's review no longer shows up among a run's changed files.
- A review by another agent that could not run says what went wrong.
- A time zone that is not a name, such as `TZ=UTC+3`, no longer makes the usage figures of a project fail; core says at start which one it uses instead.
- The version Emberline shows is the released one again: 0.10.0 said 0.9.3 and kept offering itself as an update.
- Switches and help buttons keep their shape on phones, and light theme text and outlines have enough contrast.

### Security

- Updated `ws`, `cross-spawn` and `vite` to versions without the high and critical advisories published in December 2026.

## [0.10.0] - 2026-11-16

### Added

- **Sticky Save / Discard bar in Settings.** Unsaved settings stay in place when you switch tabs or views, and a bar stays on screen to save or discard them.
- **Settings → Providers has three views** (`?tab=providers&view=agents|routing|sdks`):
  - **Agents:** one row per CLI (Claude Code, Antigravity, Codex, Copilot, Aider) showing its status, version, an on/off switch and at most one next step (**Install** or **Sign in**). Expand a row to see its description, terms, sign-in and `make …-login` command, API key, CLI maintenance and model list. Install errors, sign-in warnings and stored keys still show when the row is collapsed.
  - **Routing:** one row per persona showing its first route, how many fallbacks it has and its capability rank. Expand a row to see its fallback chain and tier quick-match. **Apply preset** and the quota-policy selects sit above the list.
  - **SDKs:** the project's SDK toolchain list.

### Changed

- **Calmer, shorter screens across the web app.** Each page now starts with its state and your next step, with plain headings and short button labels. Longer explanations, command lines and secondary actions are one click away under **Details** sections, **?** help hints or **More** menus. Nothing you could see or do in 0.9.3 has been removed. This covers Overview, Roadmap, Board (header, cards, ticket drawer and issue import), Code, Live browser, Git, Docker, Build outputs, Inbox, Fleet, the run inspector, the answer dialog, Project settings, the New project wizard and every Settings tab.
- **Overview shows project status and the live demo as separate views** instead of one long panel.
- **Lighter sidebar, top bar and command palette.**
- **Renamed navigation items.** In the sidebar and command palette: **Factory Overview** → **Overview**, **Roadmap & Brainstorm** → **Roadmap**, **Kanban Board** → **Board**, **Code Explorer** → **Code**, **Build Outputs** → **Build outputs**, **Live Browser** → **Live browser**, **Fleet Multiplexer** → **Fleet**, **Factory Settings** → **Settings**.
- **Renamed Settings tabs:** **Auto-Pilot & Theme** → **Automation**, **Multi-Agent & Model Matrix** → **Providers**, **MCP & Plugins** → **MCP and skills**, **Quota & Concurrency** → **Usage limits**, **Forge & Webhooks** → **Forges and webhooks**. Existing `/settings?tab=<id>` links still open the same sections.

## [0.9.3] - 2026-11-15

### Added

- **Model discovery.** Emberline reads each CLI's own model list, so a new model shows in the pickers without an Emberline release. Claude Code is read from its `/model` picker, Antigravity from its own listing, Codex from `codex debug models` (only with a Codex login: signed out, the CLI lists a catalog that is not yours) and Copilot from its own session. It reads when a runner first connects, once a day, after a CLI is installed or updated, and on **Refresh models**. Reading a picker opens it in a background terminal and changes none of the CLI's settings.
- New models appear in the pickers but are never picked for you: a route or an agent keeps the model it had.
- **Inbox** notices: one when new models were found (naming them), one when a provider's list could not be read, and a one-time notice that routes set to Fable now run Fable.
- **Settings → Providers** shows each provider's model list with **Refresh models**, and lets you add a model by hand or remove one.
- Known limits: a free Copilot account lists no model beyond Auto. Aider's list is every model it knows of rather than the ones your keys reach, so it is not read: add its models by hand. Aider's own names (`sonnet`, `opus`, …) work as before.

### Removed

- **The Gemini CLI provider.** Google ended consumer access to Gemini CLI on 2026-06-18, so it can no longer be signed in with a Google account. It is gone from Settings, the route and model pickers, the agent list and the CLI installer; `make gemini-login` is gone too. Antigravity keeps its Gemini models. Runs it already made stay listed as **Gemini CLI (removed)** and can be handed off to another agent; any not yet finished (queued, starting, working, waiting or rate limited) are ended on the first start, so they free their ticket slot and the hand-off works.

### Fixed

- Each CLI is launched with its own model id, not Emberline's name for it, and a model from the list is accepted wherever a model is chosen.
- Routes set to Fable run Fable; before, they ran Opus.
- Copilot runs get `--model`; before, they ran with Copilot's default whatever the route said.
- A route whose model matches nothing the provider lists runs with the CLI's default model, and the run says so.
- Switching the agent on the run form keeps the model if the new agent has it, and otherwise picks that agent's default.
- Codex and Copilot sign in with a device code (`make codex-login` and `make copilot-login` too): the browser's redirect went to localhost on the runner, never reached it, and the login never finished.
- A Claude whose credentials were emptied (after a logout or a failed refresh) and a fresh `~/.copilot` folder no longer show as signed in, so routing no longer picks them and runs no longer sit at a sign-in screen. Claude needs a token in its credentials file, or the key an Anthropic Console login keeps; Copilot needs a user in its config or a `gh` token.
- A pull that stopped keeps the ticket **Resolve with a ticket** made for it when origin moves on in the meantime: asking again answers with the same ticket instead of a second one, and **Match origin…** closes it instead of sending it back to Backlog.

### Upgrade notes

**Gemini CLI route steps are dropped.** On the first start, a route step that named Gemini CLI is removed and the chain's next step runs; a chain left with no step runs on the default agent. The step is never moved to Antigravity, even when Antigravity is enabled: Emberline does not add Antigravity to a chain for you (see Provider terms in the README). Add it to a route by hand under Settings → Providers if you want it. A default agent of Gemini CLI (stored, or Gemini CLI first in the enabled list) becomes the first enabled provider other than Antigravity; when Antigravity is the only provider left on, it becomes the default, and the notice says so; with no provider left on, Claude Code. One Inbox notice, "Gemini CLI was removed", lists each route that fell back and where the default agent went. Nothing changes on a fresh install.

**Antigravity needs its own Google sign-in.** It no longer runs on a Gemini API key, and a step that used its key now runs on its sign-in. Sign in once under Settings → Providers (or `make agy-login`). Its card shows signed in only when agy's own sign-in file is there, the same check its runs make. Saving a Gemini key enables no provider.

**The Gemini API key stays for Aider.** It is now on the Aider card; nothing to re-enter. A stored key shows there even while Aider is off, with **Remove key**.

**Old Gemini runs.** They stay readable, but cannot be resumed or answered: Emberline says "Gemini CLI is no longer supported. Hand this run off to another agent." and the hand-off continues the work with another agent. A run not yet finished at the upgrade (queued, starting, working, waiting or rate limited) is ended as failed with that message, so it no longer holds one of its project's ticket slots.

**The installed Gemini CLI is removed once** from the runner's tools volume (`npm uninstall -g @google/gemini-cli`); a failure only logs. `~/.gemini` stays, as Antigravity's sign-in lives under it.

## [0.9.2] - 2026-11-15

### Fixed

- A finished run no longer holds back **Match origin…**, a working-branch switch or a branch deletion when its ticket is done or a newer run of the same ticket took over: only a run that can still merge waits to merge.
- **Match origin…** can set aside the runs that would merge the old history back: live ones are stopped, finished ones are marked stopped, and their tickets go back to Backlog with a note saying why and that their next run starts from the current main (with Backlog auto-pickup on, the factory may start them again, and the dialog says so). Their branches and worktrees stay as they are. A run set aside never merges: the factory skips it, and a person's merge (dragging its ticket to Done, **Merge to main**) is refused and offers to move the ticket without merging.
- When runs keep **Match origin…** from going ahead, its dialog stays open and lists them, each with a link to its ticket and whether it is running or waiting to merge, and offers **Set them aside and match origin**, which sets aside only the runs it listed: a run that started blocking since then is listed first, and nothing is set aside while an unfinished merge in the main workspace, the branch checked out in another worktree or a backup that cannot be kept would stop Match origin anyway. A refused working-branch switch links the tickets of its runs too.
- The ticket **Resolve with a ticket** makes names at most ten conflicting files, then how many more, instead of listing every one.
- **Match origin…** no longer stops on a main workspace whose files were only copied, restored or touched: git's `reset --keep` read such a file as an edit. The same goes for taking main back after a release that was not pushed and for **Undo promote**.
- Whatever in the main workspace matching origin would overwrite (an edit, or an untracked file where origin's history adds one) is found before any run is set aside or a backup kept, and the refusal names it; before, the runs could be set aside while main stayed as it was.
- The ticket **Resolve with a ticket** made for a pull that stopped is closed by **Match origin…** on that branch, with a note, since nothing is left to merge; it no longer goes back to Backlog, where the factory could start it again. The dialog says so.
- The Commits tab can show another history: **History of** offers the working branch, main, origin's branches as last read and the backups Match origin kept. When origin has commits the working branch lacks (new ones or a rewritten history), a line above the list says how many, with **Show origin/…**.
- With main as the working branch, the Git page no longer says "main is not behind" (main against itself); the latest tag stays.
- The secret and anti-slop guards judge only what a run wrote. The run of the ticket **Resolve with a ticket** made merges origin's history in, and its merge was held over lines origin already had (a fake key in a test fixture, marked `gitleaks:allow`); now the lines it brings in from the tip Emberline recorded when the pull stopped are not judged again.
- The images build from a checkout made under a strict umask (folders 0770 or 0750, as on a NAS share): the runner's ptyd could not read its own files, and the check stage failed, so on such a host the factory's checks and every build of main failed. Only what lacks read access is changed.
- A failed build or check ends its output with the command's own error and how it ended (an exit code, a timeout), instead of repeating the first lines of a long build after the real error.
- The Code Explorer's file list starts right under its filter, not at the bottom of the column.
- The overview shows each stack badge once, and none for a layer left to the agent.
- A binary file in a commit's or a comparison's file list says "binary" instead of +0 −0.
- When the latest read of origin failed, the Git page says "read failed" instead of "read … ago" beside origin's state as last read.
- A project folder that was never a git repository (a shared project) no longer shows "couldn't read worktree.yml from the repository" on its board.
- Core's start no longer warns that the `ops` service is missing while ops is only starting.
- After **Refresh**, the Git page no longer keeps the last pull's notice ("Pulled …", "main now matches origin") beside origin's newer state; a stop that waits for you stays until you act on it.
- The review page of a run that was merged into main says **Merged into main** instead of "Merge gate ready", while its branch has nothing main lacks.

## [0.9.1] - 2026-11-13

### Fixed

- **Refresh** and auto-pull read all of origin: every branch, not only main and the working branch, and origin's tags. A tag origin has and the project lacks is created as origin has it, so main's latest tag, the suggested release version and "commits since the last tag" are right again; a local tag is never moved, and the Git page says which ones differ from origin's. A tag named like a branch is never created, and the branch checked out is read in full, so a tag such as `main` no longer makes Emberline misread the branch.
- The Branches tab lists the branches that are only on origin (such as a backup branch pushed from elsewhere). They can be compared, checked out here with **Check out**, picked as the working branch, and, when fully merged, deleted on origin with the tick.
- A pull onto a history origin rewrote while keeping its old base (filter-repo, a rebase) no longer tries a merge that conflicts in every file: when nearly all of the branch's commits are on origin under new hashes, the pull stops as rewritten and says how many, and **Match origin…** takes origin's history and keeps the old tip as a backup.
- A pull that stops on a conflict offers **Match origin…** next to **Resolve with a ticket** when the branch's history has diverged from origin's, and Match origin now asks for confirmation first.
- A pull conflict names at most ten files in its message and banner, then how many more; **Show all N files** lists the rest.

## [0.9.0] - 2026-11-13

A Git page for every project. The factory can work on a branch of its own (for example `develop`), so main changes only when you approve; commits pushed elsewhere come in by themselves; the history, each commit's diff and the branches are on one page; and Promote & release merges the working branch into main, tags it and publishes the release on the forge, with notes an agent drafts for you. Read the upgrade notes: auto-pull is on for existing projects too.

### Added

- **Git page.** Each project's navigation has **Git**: a status strip (the working branch with a picker, how far main is behind it and main's latest tag, origin's state and when it was last read, the **Auto-pull** switch, **Refresh**, **Pull** and **Promote & release…**) and three tabs:
  - **Commits:** the working branch's history, newest first, with branch, tag and origin labels, the factory's commits told apart from yours, each commit's ticket (a link to it), and the commits that came in from origin marked. The selected commit shows its message, its files with +/− counts and the diff, with `j`/`k` through the files as on the Review page.
  - **Branches:** every branch with ahead/behind against main and against origin and whose it is. **Compare with…** shows the diff between two branches; **New branch** starts one from main or from the working branch; a fully merged branch can be deleted, on origin too only with **Also delete on origin** ticked. Run branches (`emberline/…`) are hidden behind a count, and the backups Match origin keeps are listed.
  - **Release:** what the release carries (the commits on the working branch that main lacks and the tickets they name, or main's commits since its last version tag when main is the working branch; the checks it runs), the suggested version, the notes, the steps it will take, and its progress.
- **A working branch per project.** Pick a branch on the Git page and the main workspace checks it out: the factory's runs branch from it and merge into it, and main changes only when you promote. A switch is refused while a run is live or waiting to merge, with the list of those runs, and the page warns when the main workspace is checked out on another branch (the factory's merges wait until it is back).
- **Auto-pull.** Emberline reads origin every 2 minutes (and on **Refresh**) and brings new commits in: a fast-forward when it can, else a merge of origin into the working branch, never a rebase; purely additive conflicts are healed as in a ticket's merge, with the project's checks. New commits on origin's main (a pull request merged on the forge) move local main forward and are merged into the working branch. Any other conflict stops the pull with the branch left as it was: the strip names the files and offers **Resolve with a ticket**. A rewritten origin (after a force-push) is explained, and **Match origin** takes origin's history on your confirmation, keeping the old tip as `refs/emberline/backup/<branch>-<date>`. With auto-pull off, the strip shows the new commits and waits for **Pull**.
- **Promote & release.** **Approve and publish** merges the working branch into main (`Merge <working> into <main>`, a merge commit), runs the project's approved `.emberline/worktree.yml` checks on main, adds the notes to `CHANGELOG.md` when main has one (`chore(release): <version>`), pushes main, creates and pushes the annotated tag, creates the release on GitHub, GitLab or Gitea, and moves the working branch up to main. **Promote only** merges, checks and pushes main without a tag or release. Red checks stop it before anything is pushed; **Retry** goes on from the step that failed, and **Undo promote** puts main back while it is not pushed. With the default branch as the working branch, there is no promote: the release runs the checks on main, adds the notes to `CHANGELOG.md` in a release commit when main has one, and tags that commit; the factory's merges into main wait until it has finished. Without a forge account the tag is pushed and the release page is not created.
- **Release notes drafted by an agent.** **Draft notes with an agent** has a signed-in Claude or Antigravity read the working branch's commits since main's last version tag (commits, tickets, files changed) and write Keep a Changelog notes and a SemVer bump (`v0.1.0` for a first release). You edit both before you approve; a draft that finishes after you started editing waits behind **Use the new draft**.
- **Notifications** for Git: a pull that stops (a conflict, a rewritten origin) and a finished or stopped release, under their own switch in Settings → Notifications.

### Changed

- **Keep main pushed is now Keep pushed.** With a working branch other than the default branch, it pushes the working branch after each factory merge, and main is pushed by Promote and Release on the Git page; Push main to origin and the choice between an integration branch and the default branch are then hidden. A project working on its default branch keeps both, as before. Project settings → Repository links the Git page.
- SECURITY.md describes the new pushes: a release pushes main fast-forward only and a new tag only when origin has no tag of that name, a branch on origin is deleted only with the explicit tick, auto-pull never pushes, and a release's checks run in a compose project of their own.
- `make e2e` covers the Git page: a commit pushed to origin from elsewhere is pulled by auto-pull, a ticket run on `develop` merges there and leaves main alone, and a promote and release with agent-drafted notes pushes main, the tag and the forge release; the Playwright suite opens a commit's diff and cuts a release from the Release tab. `make e2e-upgrade` checks that an upgraded project has auto-pull on and its default branch as the working branch.

### Upgrade notes

**Auto-pull is on.** Auto-pull is on for every project, existing ones included: Emberline brings origin's new commits in every 2 minutes. Turn it off on the Git page.

**The working branch.** Every existing project keeps its default branch as the working branch, so the factory merges where it did before and Keep pushed (formerly Keep main pushed) pushes what it did before. Nothing changes until you pick another branch on the Git page.

## [0.8.0] - 2026-11-12

The first release Emberline largely built on itself: its own factory planned and ran 32 tickets on this repository (conflict self-heal, Codex and Gemini adapters, bulk board actions, a keyboard-first review page, the supply-chain gate, signed images). Review of that work found bugs and process gaps, and this release also fixes those: commits get a configurable identity and their ticket's title with no AI trailers, automatic pushes can go to an integration branch instead of main, files a repository ignores are no longer committed unasked, and a project's checks can be the same as its CI. Read the upgrade notes: projects that already push automatically keep pushing their default branch.

### Added

- **Conflict self-heal (M5).** Parallel tickets that edit the same files no longer end in "Could not merge … (conflicts in …)" for a person to fix. Three layers, cheapest first:
  - **Prevent:** a ready ticket whose `## Target Files` overlap the files a busy run claims or already changed waits until that run is merged or held, and its card names the ticket it waits for. Shared files (`PROJECT.md`, `CHANGELOG.md`, `README.md`, `docs/**`, lockfiles) never make a ticket wait. Factory setting **Don't run tickets that edit the same files at the same time** (on by default).
  - **Heal:** when a merge into main conflicts only where both sides added lines at the same spot, core merges main into the run's branch, keeps both additions, runs the project's checks again and merges. A real edit/edit conflict, a lockfile conflict, failing checks, or no checks at all undo the heal. Factory setting **Auto-resolve additive merge conflicts** (on by default).
  - **Escalate:** otherwise the run's own session gets the resolution prompt; when it cannot take one, a _resolver run_ starts on the same ticket and branch. The board and the ticket drawer show auto-resolved merges, resolver runs and overlap waits.
  - A person's merge (drag to Done, **Merge now**) takes the same ladder. `POST /api/projects/:id/sync-worktree` answers with `resolution` (`auto_resolved`, `agent_resolving`, `resolver_started`, `manual`) and `resolverRunId`.
- **Keyboard-first review page.** `j`/`k` move between files, `n`/`p` between comments, `c` comments, `b` toggles blocking, `?` shows every shortcut. A large diff gets a virtualised file tree with comment and blocking counts per folder, and one diff editor keeps the recently opened files loaded.
- **Commit identity.** Settings → Commit identity sets the name and email on every commit Emberline makes (merges, snapshots, adopted files, `worktree.yml`, new projects) and on the agents' own commits in every CLI. The default stays `Emberline AI Factory <factory@emberline.local>`; Project settings → Repository can override it for one project.
- **Push to an integration branch.** Project settings → Repository → Keep main pushed can push main to an integration branch (default `emberline/integration`) for you to merge on the forge, instead of to the default branch. Pushes are fast-forward only and never forced; when someone else pushed to that branch, the status says so. **Push main to origin** still pushes the default branch.
- **Board export.** The board's Export menu downloads its tickets as JSON (with the whole board's status counts) or CSV (RFC 4180, cells that would start a formula neutralised): `GET /api/projects/:projectId/tickets/export?format=csv|json`.
- **Dashboard and board filters.** The dashboard filters runs by state (live, working, needs attention, queued, done, failed) and the board filters tickets by persona and text. A page that fails shows the error with **Try again** and **Reload page** instead of a blank screen; the rest of Emberline keeps working.
- **Bulk board actions.** The board's **Select** toggle turns cards into checkboxes (click, Space or Enter; shift-click picks a range; each column header offers All/None), and a toolbar moves, reprioritises, reassigns or deletes every picked ticket in one request (`POST /api/projects/:projectId/tickets/bulk`, up to 100 tickets). Tickets an agent is still working on, and tickets whose run branch would skip its merge when closed, are left as they were, stay selected and are listed with the reason. Escape leaves selection mode.
- Compose previews run one stack per worktree with per-container caps: `EMBERLINE_PREVIEW_CPUS` (default 1) and `EMBERLINE_PREVIEW_MEMORY_MB` (default 1024, no swap). A ticket moved to Done takes its runs' preview stacks down with their volumes. `GET /api/projects/:id/container-preview/environments` lists every stack as starting, healthy, failed (with the end of its output) or stopped.

### Changed

- Run commits are named after their ticket: `feat(KEY): <title>`, `test(KEY): …` for QA and `docs(KEY): …` for Product Owner, at most 72 characters. A run without a ticket uses `feat: <run title>`. Before, every one was `feat(KEY): factory run output`.
- Agent sessions write no `Co-Authored-By` or "Generated with" lines: Claude Code's commit and PR attribution is off, and Aider runs with its author, committer, message and co-author attribution off.
- The import and adopt wizards leave files the repository's `.gitignore` ignores unticked, with "ignored by .gitignore — committing it forces it into the repository". Ticking one still commits it. Saving `.emberline/worktree.yml` in a repository that ignores it says it was committed anyway.
- The anti-slop gate no longer flags `: any`, `@ts-ignore`, `TODO` or `console.log` inside strings, template literals or JSX text; comments still count. Agents are told to report a false positive instead of rewording content to get past the gate.
- Planning runs see the project's existing tickets and are told not to create duplicates and to list each ticket's files under `## Target Files`. UI/UX agents check interaction and performance claims in a real browser, not only in unit tests. No agent force-adds files the repository ignores.
- The scheduler keeps its queue and quota pauses in SQLite and re-arms one timer for the next stored resume or retry, so a restart loses no pause or queued start.
- Finished runs older than `EMBERLINE_EVENT_RETENTION_DAYS` (default 90, `0` keeps everything) are compacted to their state changes, summary, handoff note and usage totals. New indexes keep the Inbox and the board fast on large event logs.
- A worktree's `setup` installs the pnpm version the project's `packageManager` names when the runner has none, instead of failing with exit 127.
- Agent-written factory files (`.emberline/new-tickets.json`, roadmap and brainstorm output) are validated against their schemas; a malformed one is renamed `*.rejected.json` and a toast names the first problem, so nothing is half-imported.
- `make e2e` now also runs a Playwright regression suite (`e2e/ui/run.mjs`) after the smoke test: it imports a project from a git URL through the wizard, runs tickets with a scripted agent, answers an Inbox question, checks that a blocking review comment keeps the merge gate closed until it is resolved, and waits out a usage limit until the run resumes by itself. CI runs it in the end-to-end step (10-minute limit) and uploads Playwright traces on failure.
- `make e2e` (and CI's end-to-end step) now runs an isolation regression suite (`e2e/isolation.sh`) after the smoke test: every guarantee of SECURITY.md's "The shared runner" is a named test (SR-01 to SR-20, listed in `docs/TESTING.md`), checked from an agent terminal (ptyd's socket, user and capabilities, other sessions' terminals in sessions and commands, core's and ops' processes and environments, private SSH keys, the browser daemon) and from the other containers (session cookies replayed from ops and from a container named `docker`, the git gateway, a root scan of every runner and ops volume, who mounts what). Without the 0.7.0 fix for inherited terminals it fails. `E2E_TAG` picks the e2e images' tag, so runs on one Docker engine stay apart.
- SECURITY.md now says that an agent can open another session's terminal device (`/dev/pts/N`, owned by `node`) and read keystrokes typed into it or write to its screen; it still cannot reach the end ptyd holds.
- CI now runs the upgrade paths (`make e2e-upgrade`, `e2e/upgrade-paths.sh`): it seeds data volumes as 0.5.2, 0.6.2 and 0.7.0 left them, starts the current images on each release's own compose file and fails if a migration ran without a snapshot or broke a seeded row. See "Upgrade paths checked in CI" under Upgrade notes.
- A compose file that sets `container_name`, a volume or network `name:`, or an `external` volume or network is now refused for a preview, with an error naming each one. Before, `container_name` was dropped silently and named volumes and networks were shared by every run's preview.
- Codex and Gemini CLI have adapters of their own (`packages/adapter-codex`, `packages/adapter-gemini`); core reaches every CLI through one registry keyed by agent id.
- Codex runs read the reset time of a usage limit from Codex's own message ("try again at 3:42 PM", "try again at Oct 15th, 2026 9:05 AM"), and, when the output does not say, from the session's latest rate-limit record, so they resume at the reset instead of retrying every 15 minutes. "Quota exceeded. Check your plan and billing details." is a billing problem, not a limit.
- Gemini runs read "Your quota will reset after 2h31m12s", "Please retry in 38.06s" and the interactive "Access resets at 3:45 PM GMT+3". A Gemini limit that names a model (Pro, Flash, Flash-Lite) pauses only that model's lane; a model with no quota at all on the account's tier (`limit: 0`) is no longer waited for.

### Fixed

- The board no longer fails to load, and dispatch no longer stalls, when a ticket's `## Target Files` names a glob such as `src/{*.ts,*.tsx}` or `src/[z-a].ts`.
- A person's merge never auto-resolves conflicts in a worktree an agent is working in, and never throws away edits an agent made while the checks ran.
- An auto-resolved file with an emoji or another character outside the BMP at a 30,000-character boundary is written intact (it was committed with U+FFFD).
- Conflicts in `uv.lock`, `bun.lock`, `Gemfile.lock`, `composer.lock`, `flake.lock`, `pubspec.lock` and `npm-shrinkwrap.json` are never union-merged; like the other lockfiles they go to the agent.
- **Open resolver run** after a manual merge opens the resolver run, never the held one.
- The board and dispatch no longer load every run with its telemetry for overlap checks, slot counts and the daily budget.
- Review page: scrolling the file list no longer jumps back to the selected file; moving between files keeps the diff editor instead of rebuilding it, and shows the previous diff under a loading cover instead of "Select a changed file"; going back to a file before a slower one's diff arrives no longer leaves the pane blank; `j`/`k` right after typing a filter only moves through the files it shows; a diff that fails to load says so.
- Project settings → Repository: the hint for a project whose shared SSH key does not exist yet keeps its **Settings → SSH key** link inside the sentence instead of breaking it over three lines.
- A session cookie from an address that belonged to one of Emberline's containers until it was removed is no longer refused for up to a minute: core confirms the address before it refuses (at most one lookup per 5 seconds, and none for a browser's address).
- A Codex run that fails to sign in (401, not logged in) shows that error instead of pausing the Codex lane as a usage limit. A usage limit is read only from the run's own recent session rollout with a reset still ahead, never from another run's rollout or an old one.

### Security

- Every GitHub Action in CI is pinned to a commit SHA, including the SBOM and cosign steps of the job that signs and publishes images.
- The supply-chain gate also fails on a critical advisory in a dev dependency, with the same allowlist. Vitest 4 replaces Vitest 3, whose worker pool (tinypool) had two critical advisories; no advisory is allowlisted.
- The build-script check catches the `.npmrc` list form (`only-built-dependencies[]=…`) and other spellings of the settings that get around it.
- The isolation suite's private-key scans catch every PEM private key header, PKCS#8 and encrypted keys included, also in a process's command line and environment.
- **Supply-chain release gate.** A new CI job, `supply-chain`, must pass before any image is published. It fails on a high or critical `pnpm audit --prod` advisory that `scripts/supply-chain/audit-allowlist.json` does not accept (each entry needs a reason and an expiry date). It also fails when `pnpm.onlyBuiltDependencies` grows beyond `better-sqlite3`, `esbuild` and `node-pty`, or when any other dependency brings an install script that nobody reviewed. `cpu-features` and `ssh2` are reviewed and stay unbuilt (`pnpm.ignoredBuiltDependencies`), and `strictDepBuilds` makes every install fail on a new one. Run it locally with `pnpm supply-chain` or `make supply-chain`. gitleaks now runs with `.gitleaks.toml` passed explicitly.
- **Signed images with SBOMs.** Every published linux/amd64 image is signed with cosign keyless signing (GitHub OIDC, Sigstore) and carries a signed attestation of its SPDX SBOM's SHA-256 (the runner's SBOM is too large for Sigstore's public log, so the attestation names the digest). Releases attach the SBOMs. SECURITY.md explains how to verify both.
- Upgraded dependencies with high advisories: `drizzle-orm` 0.45 (SQL injection through improperly escaped identifiers, GHSA-gpj5-g38j-94v9), `@fastify/static` 10 (route guard bypass and path traversal, GHSA-83w8-p2f5-377r and others), `body-parser` 2.4 through `@modelcontextprotocol/sdk` (DoS, GHSA-27r3-jxmh-p828). Also upgraded: `fastify` 5.12.6, `fast-uri`, `glob` and `minimatch`. `pnpm audit --prod` now reports no known vulnerabilities.

### Upgrade notes

**Integration branch and commit identity.** A project that already had Keep main pushed on keeps pushing its default branch; choose the integration branch in Project settings → Repository to stop pushing main directly. A project that turns it on from now on pushes `emberline/integration` unless you pick the default branch. Commits keep the `Emberline AI Factory` identity until you set one in Settings → Commit identity.

**Self-heal needs checks.** An additive conflict is auto-resolved only when the project's checks (build, lint or test in `.emberline/worktree.yml`) ran and passed on the healed branch. With the build gate off or no checks, the conflict goes to the agent instead.

**Upgrade paths checked in CI.** `make e2e-upgrade` upgrades a data volume from each of these releases to the current images, on that release's own compose file, and runs these checks. The job fails on the first that does not hold:

- From 0.5.2, 0.6.2 and 0.7.0: the volume holds that release's migrations, a project, a ticket, a run, a review comment and a stored secret (plaintext for 0.5, sealed for 0.6 and 0.7, with its key in `/data/secrets.key`).
- **Snapshot:** the first start writes `emberline.db.pre-migration-<time>.bak` holding the database exactly as the old release left it (same last migration, same rows), and every pending migration runs after it. A migration that runs without a snapshot fails the job.
- **Rows:** the project, ticket, run and review comment are unchanged after the upgrade and listed by the API; every migration of this release is applied.
- **Secrets:** the stored secret is sealed after the upgrade (0.5) and opens to the same value under the same key; `secrets.key` is byte-for-byte unchanged.
- **Ops banner:** with 0.5.2's or 0.6.2's compose file, `/api/system` reports `opsMissing`, starts are refused with `ops_missing`, and the page shows "Update the compose file". With the current compose file the banner is gone, without restarting core. With 0.7.0's compose file it never shows.
- **Rollback drill:** the oldest snapshot put back as `emberline.db` (stop core, delete `emberline.db-wal` and `-shm`, copy the `.bak` over) is at the old release's schema: its own migrations find nothing to run and every row is there. Starting the current core on it upgrades again, with a new snapshot. Old release images are not started by the job; for a real rollback also put the old images and compose file back.
- **Every migration step:** the job upgrades a database from each migration of this release (not only from the three releases) and requires exactly one snapshot, taken at that state, and no seeded row lost.

## [0.7.0] - 2026-11-11

A security release with a compose change: Emberline's own commands move out of the agents' reach (a new `ops` service, and the runner's service and the Live Browser's daemon under users of their own), and Emberline reaches ssh repositories with SSH keys it makes and keeps in core, like forge tokens. Read the upgrade notes first: the compose file changes, and projects with an ssh origin need an Emberline key.

### Added

- **Settings → SSH key.** Emberline now makes an SSH key (ed25519) of its own, shared by every project, and shows its public key, fingerprint and date with **Copy**, **New key** and **Delete** (both ask first). Add the public key to GitHub (Settings → SSH and GPG keys), GitLab (Preferences → SSH Keys) or your own server, and Emberline imports, refreshes and pushes repositories with an ssh address (`git@github.com:you/app.git`, `ssh://…`) with it. The private key stays in core's database, encrypted like forge tokens: it never reaches the runner, an agent or the browser.
- **A key for one project.** Project settings → Repository offers **Emberline's shared key** or **This project's own key**, a deploy key for that one repository (its Settings → Deploy keys, with write access, so pushes work), with Copy, New key and Delete. Switching back to the shared key keeps the project's key, so switching again needs no new deploy key. Deleting the project's key asks first and keeps the project on its own key, so nothing falls back to the shared key unasked; deleting the project deletes its key.
- **The new-project wizard** shows, for an ssh address, which key the clone will use and its public key, with **Use a key for this project only**. With a key of its own, the project is created and its clone waits: add the key to the repository, then select **Clone now**. With no key at all, the step says so and offers both ways to make one. A failed ssh clone shows its fix (make a key, trust the server's host key, add the key where the message says), and **Try again** clones into the same project, keeping its key.
- An import whose clone waits for its key, or whose ssh clone failed, can be finished in Project settings → Repository: the project's public key and where to add it, **Clone now** or **Try again**, and removing the project (it asks first). The project's main page points there, so closing the wizard leaves nothing stranded.
- **Host keys you trust.** GitHub's, GitLab's and Bitbucket's host keys come with Emberline. For any other server, the first clone in the wizard, or **Connect**, **Refresh** or **Push main to origin** in Project settings → Repository, stops with "Trust this host key (SHA256:…)?": compare the fingerprint with the one the server's admin publishes, trust it, and the operation runs again. Settings → SSH key → Trusted host keys lists them, with Remove. A server whose host key changed is refused, with what that may mean, until you remove the old key there; for GitHub, GitLab and Bitbucket only the keys that come with Emberline count, whatever key type a server offers. No host key is ever trusted without you seeing its fingerprint.
- A banner on every page names the projects that reach their repository over ssh with a key that does not exist (after this update, or after a key was deleted), and links to Settings → SSH key.

### Changed

- **A new `ops` service runs Emberline's own commands:** git for imports, merges, pushes and Refresh, the merge's file steps, and the Docker CLI for previews and clean-up. It is the runner image with a service of its own; it shares its socket with core only and does not mount the runner's home, AI tools or logs. Agents have no process there, so they cannot see these commands, their command lines (with the git gateway's one-time addresses) or their environment, or trace them, whatever the host's ptrace setting. Installs, builds, tests and the checks from `worktree.yml` still run in the runner, beside the agents.
- While the `ops` service is missing (a compose file from before 0.7.0) or on an older image, core starts nothing anywhere: every page says "Update the compose file: the `ops` service is missing", with a link to these notes, and API calls that would start something answer 503 with the code `ops_missing`. Running agents keep running and you can watch and stop them, but not type into them. Creating a project then fails with that reason too. Everything works again as soon as `ops` answers, without restarting core.
- **The runner's service (ptyd) runs as a user of its own**, `ptyd`, and starts every agent and terminal as `node`, with node's groups (`dialout` for a USB board too) and no capabilities. Its socket is in a directory only ptyd and core may enter, so an agent can no longer list, watch, type into or stop other sessions, or read an import clone's one-time address from a session's command line. This replaces 0.6.1's lock on the socket's directory: "Runner starting…" (`runner_starting`) is gone, and "Runner not secured" (`runner_not_secured`) now means that ptyd could not start sessions as `node`.
- **The Live Browser's daemon runs as a user of its own**, `browser`, from a script in the runner image. Agents keep using it (Playwright, its socket), but can no longer replace its script or the Playwright hook, or stop it. The browser daemon 1.6.0 replaces 1.5.3 on first use. Claude's usage and limits panel is now read by core, from the runner's home that core mounts read-only, instead of by the daemon.
- The warning on every page about the host's ptrace setting is gone: with `0`, agents can still trace each other, but no longer ptyd or Emberline's own commands. `/api/health/deep` still reports the setting (`runnerPtrace`) as information only, and no longer degrades for it. It now also reports the ops service (`checks.ops`, and `ops` with its connection, protocol and whether it is secured) and whether the runner's ptyd runs apart from the agents (`checks.runnerSecured`).
- Emberline's own git reaches an ssh address only through core's git gateway, with the project's chosen key: core makes the ssh connection itself, and git in `ops` talks only to the gateway. The runner's `~/.ssh` (keys and `known_hosts`) is no longer used for Emberline's git; it stays the agents' own, for git in their terminals.
- Over ssh, an address without a user name logs in as `git`, as every forge expects. When the server refuses the request (for example GitHub's "Repository not found"), Emberline shows its own plain message instead of the server's text; when it refuses the key, the message says where the public key is shown, to add it to the repository or account. An ssh address whose host is an IPv6 address is refused: use a host name. A **Refresh** that meets an unknown or changed host key counts as a failed read of origin, and offers the fix.
- `EMBERLINE_CONTAINER_HOSTS` now defaults to `runner,ops,docker`, so a session cookie that arrives from `ops` is refused too, and `EMBERLINE_RUNNER_HOSTS` (who may use the git gateway) to `ops`.
- The dev stack (`make dev`) has no `ops` service: core's commands run in the dev ptyd there, and core starts the browser daemon and the Playwright hook from the checkout.

### Fixed

- Creating a project while the runner or ops could not run commands (restarting, outdated, or `ops` missing) answered with a project that had no git repository. It now fails with why (503, with the same code as the banner) and leaves no project and no folder behind; an empty folder of your own is kept, empty. A folder import says the same instead of "no commit yet".

### Security

- Every session and command the runner's service started held the terminals of the sessions open at that time, so an agent could read and type into other agents' sessions, your shells and the provider Login terminal. Each session and command now starts with only its own terminal.
- A coding agent can no longer reach ptyd (list, watch, type into or stop sessions, read an import clone's one-time address), see or trace the commands core runs or read their environment, or replace or stop the browser daemon. See SECURITY.md ("The shared runner") for what an agent can still do, and what holds.
- No private SSH key exists in the runner or ops, in a file, a log, a command's arguments or environment, or any volume they mount: core holds the keys and uses them in its git gateway, as it does forge tokens. The runner's own key is not taken over (see the Upgrade notes).

### Upgrade notes

- **Replace the compose file, then update both images.** 0.7.0 adds the `ops` service (the runner image with another command), its `ops-socket` volume and core's mount of it, so `make upgrade-core` alone is not enough. From source, run `git pull && make up` (the compose file comes with the checkout). With the published images, download the current `deploy/compose.yaml` (from the release's tag or `main`) and put it in place of yours, keeping your own changes (such as `EMBERLINE_WORKSPACES` or the USB lines), then run `docker compose pull && docker compose up -d`; on TrueNAS, edit the app, replace its YAML with the new file, and update it so both images are pulled. Both ways restart the runner, which stops running agents, so update when they are idle. With the new images and the old compose file, every page says "Update the compose file: the `ops` service is missing" and Emberline starts nothing until `ops` runs; with core 0.7.0 and an older runner image, every page says "Security update required: update the runner image".
- **Projects with an ssh origin need an Emberline key.** Emberline's git no longer uses the runner's `~/.ssh`. After the update, a banner names every project whose ssh repository has no key yet, and its Refresh, **Push main to origin**, **Keep main pushed** and run pushes fail with "Create a key in Settings → SSH key, or in this project's settings." Create the shared key in Settings → SSH key and add its public key to your forge account or server, or give a project its own key in Project settings → Repository and add it to the repository's deploy keys with write access. Emberline does not take over the key in the runner's `~/.ssh`, which agents could read: treat it as possibly leaked and remove it from your forge (your account's SSH keys, a repository's deploy keys, or the server's `authorized_keys`). Git in an agent's terminal still uses the runner's `~/.ssh` if you leave a key there.
- **Servers other than GitHub, GitLab and Bitbucket must be trusted again**, as Emberline no longer reads the runner's `~/.ssh/known_hosts`: the first clone, **Connect**, **Refresh** or **Push main to origin** stops with "Trust this host key (SHA256:…)?"; compare the fingerprint with the one the server's admin publishes, then trust it.
- A project whose ssh origin was set only by hand (with git, not by **Connect** or an import) is not named in the banner, and its run pushes over ssh fail with git's own message. Connect the address in Project settings → Repository, and Emberline uses the project's key for it.
- The runner still starts as root (to make its services' directories), so `docker compose exec runner …` opens a root shell; use `docker compose exec -u node runner …` for the agents' user (the `make *-login` targets do). The runner cannot run as another user: with `user:` set for the runner, it stops at once and its log says to remove `user:`, and core does not start either. Remove `user:` from the runner service. The `ops` service runs as `node` by itself.
- An engine of your own (`EMBERLINE_DOCKER_HOST` with `EMBERLINE_DOCKER_ENGINE=0`) needs its client certificate (`ca.pem`, `cert.pem`, `key.pem`) in both the runner and ops at `/run/emberline-docker-certs`. A workspaces host path (`EMBERLINE_WORKSPACES`) must be writable by uid 1000 for ops too, as it is for the runner. If you set `EMBERLINE_RUNNER_HOSTS` or `EMBERLINE_CONTAINER_HOSTS` yourself, add `ops`.
- Core adds the SSH keys, the trusted host keys and each project's key choice to its database, and snapshots it before. Nothing else to migrate: the workspaces, the runner's home and the AI tools folder keep their owners; only ptyd's socket directory and logs and the browser daemon's directory are made afresh.

## [0.6.2] - 2026-11-10

A bugfix release: importing a repository over ssh no longer hangs on ssh's host key question.

### Fixed

- Importing a repository from an ssh address (`git@github.com:…`) whose host the runner had never connected to stopped at ssh's "Are you sure you want to continue connecting (yes/no)?" in the clone terminal, which no one could answer, and the wizard waited for ever. Emberline's ssh now never asks: the runner image comes with GitHub's, GitLab's and Bitbucket's published host keys, so these hosts just work, and the clone from any other unknown host fails at once with what to do (add its key to the runner's `~/.ssh/known_hosts`, checked against the fingerprint the host publishes). A host key that changed fails the same way. A passphrase-protected key no longer waits for its passphrase either; the clone fails instead.

### Upgrade notes

- Update both images: the host keys of GitHub, GitLab and Bitbucket come with the runner image, and core's ssh no longer asks about an unknown key. From source, run `git pull && make up`; with the published images, `docker compose pull && docker compose up -d`. Both restart the runner, which stops running agents, so update when they are idle. After `make upgrade-core` alone, an ssh import or push from these hosts fails with the host key message until the runner is updated too, unless the runner user's `~/.ssh/known_hosts` already has their key.
- Nothing to migrate, and the compose file is unchanged.

## [0.6.1] - 2026-10-24

A clean-up release: every known bug and piece of technical debt left after 0.6.0, from the Answer dialog to held tickets, restarts, previews, project delete and how repository addresses and credentials are shown.

### Fixed

- Saving `.emberline/worktree.yml` from Project settings while the runner was out of date said the runner was not reachable. It now says the runner is outdated and to update it (run `make up` again).
- **Stop** on a Docker preview whose containers could not be taken down said it was stopped and freed its port while they kept running. It now reports the error, shows the preview as failed with **Stop Preview** still on its Review page, and keeps its port reserved until a stop works. A clean-up that could not take a preview down marks it the same way; as the clean-up removes the run's worktree, the port is freed then, and the automatic Docker clean-up takes the containers left behind down within 30 minutes (or remove them on the Docker page). Deleting a project tries a Docker project that could not be taken down once more.
- Deleting a project with its files could remove the project folder, and the `.git` inside it, while a slow `worktree.yml` teardown was still running, so teardown commands that use git failed. The folder now goes once the teardown ended.
- Deleting a project took each run's Docker containers down twice, also beside a slow `worktree.yml` teardown still taking them down. It now does it once, which makes the delete faster.
- The README's from-source steps said `cd emberline`, which fails on case-sensitive file systems. They now say `cd Emberline`.
- With Claude's question picker open, the Inbox card said "Permission · Claude needs your permission". It now shows the run as a question with the picker's questions, as the Answer dialog does. A real permission prompt is still shown as a permission.
- An answer that could not be delivered after its files were stored (the agent started working meanwhile, its session ended, or a later file failed) left the stored files in the run's worktree. They are now removed again. A working agent, or a successor whose agent can't start (no API key, out of quota), is refused before anything is stored. An answer that already reached the agent keeps its files when a later step fails (for example starting the new run that takes it over), since the agent's prompt names them.
- Sending an answer with the same file again within the same second failed with "Couldn't store … in the run's worktree". Stored file names now carry the time to the millisecond.
- For Claude's picker with several questions, the Answer dialog offered the first question's options as chips, so a chip answered without saying which question it was for. Such a picker now offers no chips: type your answer.
- When a Claude session ended with its question picker still open, the Answer dialog still treated the picker as open, and an option chip restarted the session with a bare number as the prompt. The end of the session now closes the picker.
- A long agent message cut short for the Inbox, the Answer dialog's options or a suggestion could end in a broken character when the cut fell inside an emoji. Cuts now keep whole characters.
- An option chip in the Answer dialog replaced what you had typed; with Claude's question picker open, it sent the option alone and threw away your typed answer and attached files. With an answer typed or files attached, a chip now adds the option to your answer (a second chip swaps it, unless you edited the answer since), and Send sends all of it.
- The Answer dialog opened from a held run's block in the ticket drawer or the run dock closed by itself, with the files you had attached, when the run changed (for example when the hold ended) or when the run dock switched to its Terminal tab. It now stays open until you close it.
- Reopening the Answer dialog for a new question could briefly show the previous question's option chips, and a click on one picked that number in the new question. The dialog now loads each question fresh.
- Dropping a folder on the Answer dialog added it as an empty file, or failed at Send. It is now refused with "… is a folder. Add the files inside it instead."
- An option's explanation in the Answer dialog showed only as a hover tooltip, which touch screens never show. It now shows under the option.
- Screen readers now hear why **Suggest an answer** is off, and each problem with an attached file as it appears.
- A prompt to a Codex, Gemini or other one-shot agent that had just finished its turn could wait up to a minute or more while the background clean-up ran. It now checks only that agent's session and goes on at once.
- **Prune worktree** on a run whose agent had just exited could fail with "stop the active run before pruning its worktree", and **Clean Up Finished** or **Clean Worktrees** skipped a run that had just ended. They now notice the exit first.
- A run sharing its worktree with another run (after a handoff) could start a preview while that worktree was being torn down and removed. The preview is now refused until the removal is done.
- When core restarted while a finished ticket run waited for its checks and merge, the ticket stayed in Review without them unless the project's factory chain was on. After a restart, such a ticket now gets its checks and merge in every project, as it would have without the restart. A finished run without a ticket (for example one that wrote a tickets file) gets its cut-off checks too, so its tickets file is read.
- **Run pipeline** (and a running factory picking up its next ticket) could merge a ticket you had started yourself and left in Review, and move it to Done, when the factory was off as that ticket finished. Such a ticket now stays in Review for you.
- When an agent stopped again while the checks of its previous stop were still running (a slow build, the critic's review), its ticket could be merged with the newer work unchecked, even past a secret or a failed build found in it, merged twice, or asked to fix a ticket that was already Done. A run's checks now go one stop at a time: only the agent's latest turn is checked, merged once, and asked for fixes. Work the agent adds while the merge is being prepared waits for its next stop.
- A merge refused at the last moment (the agent had started working again, or a merge you started met open blocking review comments) had already committed the run's work on its branch as "factory run output", in the middle of the agent's turn or without a merge. A refused merge now leaves the run's branch, staged changes and files as they were. A run whose agent left a `git merge --autostash` unfinished is not merged but held with a note to finish that merge first, so its stashed changes never end up on the stash list other worktrees share.
- When an agent wrote both `.emberline/new-tickets.json` and `.emberline/tickets.json`, its stop imported only the first; the second waited for a next stop, which a finished run never has. Both are now imported at the same stop.
- After the agent fixed what the build checks or the critic asked for, its fix was merged without building or reviewing it again. The fix is now checked again; if it still fails, the ticket waits for you in Review, without a second automatic request, and each later stop of the agent is checked again too, so the ticket is merged only once its build and review pass. A critic's request for changes on a run that could no longer take a prompt was merged anyway; it now waits for you too.
- When core restarted right after a check asked the agent for a fix (the build checks, the worktree config checks, the secret or quality guard, the critic, or the reminder to call `ticket_complete`), the request could be lost: the ticket stayed in Review, nothing reached the agent, and nobody was told. After a restart, the request is now sent, in full, and one that cannot be delivered leaves the ticket for you.
- **Clean Up Finished**, **Clean Worktrees** and the automatic clean-up could archive a run's build outputs again and start its teardown while you were pruning that run's worktree, and could remove a run whose worktree (shared after a handoff) another run's prune was tearing down. They now leave such a run for the next clean-up, and **Clean Up Finished** and **Clean Worktrees** say so in their result.
- The **Default branch** field of a Git URL import had no effect: the clone always checked out the repository's default branch. The branch you type is now the one cloned, and finished runs are merged into it; a branch the repository doesn't have, or a tag, fails the import and says so. The field now starts empty, which keeps the repository's default branch.
- With **Keep main pushed** on, a push the runner could not run (it was restarting, or did not answer) waited without a word in Project settings → Repository, and when the runner was connected but did not answer, the push waited until the next merge. The Repository block now says "Waiting for the runner; main is pushed when it answers.", and a runner that did not answer is asked again after 30 seconds.
- A run's pull request (open, merged, closed, CI status) stopped refreshing when the forge account in Settings had lost its token, even with `EMBERLINE_FORGE_TOKEN` set for the same server. It now refreshes with the token that works, and sends no request with an empty one. When only such an account matches, the pull request form on the Review page now says "Add a forge account for this repository's server" too.
- A repository address in the `host:path` form with an `@` before any `/` (such as `server:app@v2`) was shown as `server@v2`, and two different addresses of this kind could count as the same repository. Now only the plain `user:password@host:path` form is shown without its password. Any other address of this kind that may hold a password (such as `server:app@v2` or `user:token@host/path`) is kept as it is, shown with `***` in its place, never taken for another repository, and still refused by **Connect**. A password containing `@` (`alice:p@ss@host:path`) was partly shown; it is now fully masked.
- **Connect** accepted an ssh URL whose user name holds an `@` followed by a password (`ssh://user@domain:password@host/…`) and stored it with the password. It is now refused like any other URL with a password.
- An origin set by hand as `user:token@host/path`, or as `user@domain:password@host:path` (or `…@host/path`), kept its token in git's errors and in a push's output, and the second one was shown in full in Project settings → Repository. Both are now masked there, and **Connect** refuses the second one too. An origin whose password holds an `@` (`user:p@ss@host:path`) now finds the forge account of `host`.
- An origin set by hand whose password holds (or starts with) whitespace, a quote mark, `:`, `/`, `\`, `@`, `#` or `?` could show part of the password in git's errors and in a push's output, and some such addresses were shown in full in Project settings → Repository. Now the password of origin never shows in git's errors or a push's output, nor in the Basic value of it a server may echo, whatever it holds (one of one or two characters is hidden where it follows the user name); this holds for every address a run's push may reach (all of origin's URLs and push URLs, also one changed while it pushes), and for an http(s) user name, which may be a token. For a Git URL import, an address whose password git would print in the clone's terminal (an ssh address with a password, or an http(s) one with a `\` before its `@`) is refused, the clone's terminal is no longer written to a log on disk (where another agent could read what a server echoed into it), and the password of any address never shows in the import's progress. git's messages stay readable: `fatal: unable to access 'https://***@github.com/o/r.git/': …` keeps git's words, the host and what follows, and `error: failed to push some refs to 'git@github.com:o/r.git'` is shown as it is. More than a password can be hidden around an address, such as a user name, an email or a path with an `@`. Project settings shows `***` where it cut an address that may hold a password, such as an scp-style address with an `@` after its first `/` (`server:***@v2.git`), an address with a port and an `@` in its path (`https://***@v2/repo.git`) or one with a `\` before its `@` (`https://***@github.com/o/r.git`), never another address in its place, and **Connect** refuses an http(s) address with a `\` in it.
- The new-project wizard keeps its draft in the browser's session storage without the repository address's password, but kept part of one that held an `@`, `/`, `\`, `?`, `#` or `:`, all of an scp-style `user:password@host:path`, and a token in the address's query. No part of them is kept now, and the draft shows `***` where it cut the address (`user:***@host:path`), never another address in its place; an address with a port and an `@` in its path is cut there too (`https://***@v2/repo.git`), as it may be one of them.
- For an origin set by hand that may hold a password (shown with `***` in its place), **Connect** in Project settings → Repository was filled in with that masked address, which it then refused. The field is now left empty, and the note above it says to type the address again without the password. Two such origins that look the same once masked could also share one last read of origin; a read now counts only for the origin it was made for (one 0.6.0 made still counts after the upgrade), and Connect to another address starts without one.
- For an origin with a `?…` or `#…` part and no user name or token, the note in Project settings → Repository and **Connect**'s question said it held a user name or token. They now say it holds more than the repository's address, such as a user name or token.
- A run's push, with `submodule.recurse` or `push.recurseSubmodules` set in the repository, also pushed its submodules, which ran commands their own config sets. Emberline's git commands that reach a remote (a run's push, **Push main to origin**, **Refresh**, **Connect** and a Git URL import) never recurse into submodules now.
- A repository's git config can no longer make a git command Emberline runs against a remote do anything but talk to that remote. Such a command (a run's push, **Push main to origin**, **Refresh**, **Connect**'s and the import's reads, and the account's own git) ignores config an agent could plant — in the repository, in the runner's shared global config, in a submodule, or in a local-path repository git would otherwise step into — that runs a program (hooks, `core.askPass`, `credential.helper`, `core.fsmonitor`, `core.sshCommand`, `core.alternateRefsCommand`, a submodule's `receivepack`), routes the traffic through a proxy, or rewrites the address; it reaches only `https://`, `http://` and `ssh://`, never a local path, `file://`, `git://` or `ext::`, and never recurses into submodules.
- A coding agent could put a program named `git`, `ssh`, `cp` or `docker` in the runner's AI tools folder, which agents can write and which comes first in the runner's search path, and it ran instead of the real one whenever Emberline merged a run, pushed, refreshed, imported or checked a preview, so it could see and change what Emberline did. Emberline now runs its own git, ssh, file steps, Docker CLI and preview checks from the runner image's system folders by their full paths, without any of the runner's environment settings (git, proxy, certificate or loader variables) and without the runner user's own git or Docker settings, and the runner starts its own service the same way. A repository's git config also can no longer turn off certificate checks, trust another certificate, route through a proxy or add a header when Emberline reaches a remote.
- When a command core ran failed, the error written to core's log could hold the password of an address in its command line or output, and listed the command's environment and its whole output. Addresses in it are now masked, and the environment and output are left out.
- **Push main to origin** and **Refresh** refused an origin that named the connected repository with its host in other letters (`GitHub.com` instead of `github.com`) as "not the repository connected for this project". Host names now compare without case.
- After **Mark done ✓** failed in the ticket drawer, moving the ticket to another column and back brought the old error and its **Merge anyway** or **Move to Done without merging** button back. The first move now clears them.
- **Start Auto-Interact** in the Live Browser said "Auto-Interact runs only in the shared browser, not in an agent's own browser" also when it did not start because the project's browser tab was not open or not shown. It now says why it did not start.
- When the page could not reload the settings right after **Use container preview** was saved, the box stayed and offered the save again, which then failed. The box now goes away as soon as the save works.
- Changing the admin password could, rarely, land you on the sign-in form although the change worked. The sign-in state is now checked again with the new key.
- On a first visit, the Inbox, Docker, Fleet and the dashboard briefly showed every project (or the first one) before narrowing to the active project. They now wait until the active project is known.
- When the server named the active project more than 5 seconds after a first visit began, the pages kept the first project for that visit. They now switch to it, start afresh for it and say so, unless you picked a project meanwhile. A page whose project was deleted waits for the next one instead of asking for the deleted one.
- **Prune worktree** on a run whose `worktree.yml` teardown took longer than the request looked as if nothing happened. It now says "Teardown is running; the worktree is removed when it ends." until the worktree is removed, and if the worktree cannot be removed when the teardown ends, it says so (the run's events too, and it keeps saying so when more happens on the run), so you can prune it again.

### Security

- A coding agent could set `http.curloptResolve` in a repository's git config (in any project: projects share the runner) and so send Emberline's own git for a remote (**Push main to origin**, **Refresh**, **Connect**, a run's push, also through a forge account) to a listener of its own. That listener could answer in the remote's place: a push was then reported done although nothing was pushed, and **Refresh** could read commits the remote does not have. Emberline's git now ignores that key, and on every command that reaches a remote, with a forge account too, it refuses a repository whose config sets any `http.*` key other than a few that change nothing about where the traffic goes or how it is secured.
- A coding agent could remove the runner's service socket (`/run/emberline/ptyd.sock`) and listen in its place; after core's next restart (`make upgrade-core` too), it saw and could change every command Emberline runs, for every project. A rebuilt runner (see the Upgrade notes) now locks the socket's directory as soon as its service says it listens, and only for the service's own socket; until then the service starts nothing, and core starts nothing in a runner whose socket is not locked: for the first seconds of a start it says "Runner starting…" (`runner_starting`), and if the lock does not follow, or the runner says it cannot lock it, every page says "Runner not secured" and API calls answer 503 with the code `runner_not_secured`. The runner reports healthy only once the socket is locked. The service and every agent still run as the runner's user. A link left in the socket's volume by an older Emberline's agent is removed, never followed. A terminal opened while core reconnects to the runner, or to a runner it does not trust, can no longer type into it.
- With the Docker host's `kernel.yama.ptrace_scope` at `0`, or a kernel without Yama, a coding agent could trace the runner's service and take over every command Emberline runs, and nothing said so. A rebuilt runner now reports the setting: every page shows a warning while it allows this, `/api/health/deep` reports it, and SECURITY.md says how to set it to `1`.
- Emberline's Docker CLI (previews, compose checks, clean-up) read the runner user's `~/.docker`, which agents can write: a `docker-compose` plugin put there ran instead of the real one and could fake what a preview start or a clean-up reported, its `config.json` could send builds and containers through a proxy, and a builder defined there took the builds. The Docker CLI now uses the runner image's own empty configuration and a buildx folder no agent can add a builder to.
- The Live Browser's fallback screenshot ran Chromium with the runner user's own profile and settings, which agents can write; it now gets a fresh profile and home each time. The provider Login terminal started `bash` from the runner's search path, where an agent could put its own; it is now the image's.
- After `make upgrade-core` alone, an older runner image kept a way for a coding agent to become the runner's own service, and Emberline only said a runner update was available. Core now refuses a runner image older than its own: it starts no agent and runs no command in it until the runner is updated, and says "Security update required: update the runner image" on every page, in `/api/health/deep` and in API errors (`runner_outdated`).
- SECURITY.md now says plainly what a hostile coding agent can still do in the shared runner (change other projects, including moving `main` that **Push main** would push, use the runner's service, read other processes, fake the shared browser), that checks and reviews are quality controls rather than a security boundary, and what does hold.

### Upgrade notes

- Emberline now reaches a repository only over `https://`, `http://`, `ssh://` or an scp-style `host:path` address (such as `git@host:owner/repo.git`). A project whose origin had been set by hand to a local path or a `file://`/`git://` address (never possible through **Connect** or the wizard) can no longer refresh or push to it; set an https or ssh origin instead. This closes a way a coding agent could have run commands on the host through git.
- **Connect**, **Refresh**, **Push main to origin** and a run's push, with or without a forge account, now refuse a repository whose own `.git/config` sets an `http.*` key, plain or for one address (`http.<address>.…`), other than `postBuffer`, `lowSpeedLimit`, `lowSpeedTime`, `keepAliveIdle`, `keepAliveInterval`, `keepAliveCount`, `version`, `userAgent`, `maxRequests`, `minSessions`, `noEPSV` and `emptyAuth`: for example a TLS option (`http.sslCAInfo`, `http.sslCert`, any `http.<address>.ssl…`), a header, a cookie file, redirects or `http.curloptResolve`. They ignore its plain `http.sslVerify`, `http.proxy`, `http.extraHeader` and `http.curloptResolve`. The message names the keys; remove them from the repository's config. For a forge with a private or self-signed certificate, use an ssh origin, or add a forge account: core's git gateway then makes the TLS connection, and `NODE_EXTRA_CA_CERTS` in the `core` service's `environment` (pointing at your CA's PEM file in a volume core mounts) gives it the CA.
- **Update both images together: 0.6.1 needs the runner image of 0.6.1.** `make upgrade-core` alone is not enough for this release. From source, run `git pull && make up`; with the published images, `docker compose pull && docker compose up -d`. Both restart the runner, which stops running agents, so update when they are idle. The compose file is unchanged. The runner image closes security gaps (how it starts its own service and locks that service's socket, running Emberline's commands without its environment, and the Docker CLI's own folders), so core 0.6.1 refuses an older runner: until the runner is updated, every page says "Security update required: update the runner image", and Emberline starts no agent, terminal or command in the runner (no git, checks, merges, pushes or previews; an API call that would start one answers 503 with the code `runner_outdated`). Agents that were already running keep running: you can still watch and stop them, but not type into them, and their checks and merge wait until the runner is updated. The runner image's Chromium fallback also removes the PPA key it no longer uses. The browser daemon 1.5.3 replaces 1.5.2 on first use.
- The runner container now starts as root, only to lock its service's socket; the service and every agent still run as the runner's user (`node`). So `docker compose exec runner …` now opens a root shell: use `docker compose exec -u node runner …` for the runner's user (the `make *-login` targets do). The runner can no longer run as another user: with `user:` set for the runner in a compose file, it cannot lock that socket, so every page says "Runner not secured" and Emberline starts nothing in it (or, once a 0.6.1 runner has locked the socket's folder, it does not start at all: its log says why, and after a few seconds every page and `/api/health` say the runner has not answered, to see `docker compose logs runner` and to remove any `user:`). Remove `user:` from the runner service.
- Check the Docker host's ptrace setting with `cat /proc/sys/kernel/yama/ptrace_scope`. Emberline now warns on every page while it is `0` (or the kernel has no Yama); SECURITY.md ("The host's ptrace setting") says how to set it to `1`.
- Nothing to migrate, and existing settings keep working.
- The first start after the update cannot tell whether checks that were running during the update (the build, the critic, the merge after an agent's last stop) finished. In a project whose factory chain is on, with **Auto-Sync Completed Worktrees into Main Host Workspace** or **Auto-Move Verified Factory Tickets to Done** on in Settings (a project's own **Auto-merge to main** setting counts for auto-sync), such a ticket waits in Review with "Checks cut off by an update" and shows in the Inbox: **Run the checks again** asks the agent to finish its turn again, which runs its checks and merge as usual, also if the project's chain has been turned off since. Letting running checks finish before you update avoids this.

## [0.6.0] - 2026-10-23

An Answer dialog for agents that wait on you: the agent's own question, its options as chips, a suggested answer on request, and file attachments.

### Added

- **Answer dialog.** **Answer** in the Inbox opens a dialog with the agent's own question (its last message, its blockers, the hold's reason, or the questions of Claude's picker), the options the agent offered as one-click chips, a large answer box, file attachments and Send. Drafts are kept per run in the browser. In the Inbox, the ticket drawer and the run dock, a recovery suggestion that comes with a prompt opens the dialog with that prompt filled in. A held run that can't take a prompt any more offers no **Answer**; its hold block says why and offers Copy.
- **Suggest an answer** in the dialog: Claude Code drafts a reply read-only in the run's worktree, only when you press it, with the model `EMBERLINE_SUGGEST_MODEL` (default `haiku`) and a 60 second limit. It says why when Claude Code is not signed in or the runner is not reachable.
- **Attachments** to an answer: up to 10 files, 10 MB each and 25 MB in all. They are stored under `.emberline/attachments/answers/` in the run's worktree, never merged into main, and the prompt lists their paths.
- With Claude's question picker open, typed text cancels the picker and arrives as the answer. For a picker with one single-choice question, a chip answers the picker directly; for several questions or several choices, a chip fills the answer box. A real permission prompt is answered in the terminal; the dialog says so and offers **Open terminal**.
- The Inbox shows the agent's own question (its last message, up to 2,000 characters) instead of "Claude is waiting for your input".
- One answer at a time per run: a second one gets "An answer is already being sent."

### Upgrade notes

- The compose file is unchanged. Only core (with the web app) has changes of its own, but updating with the published images (`docker compose pull && docker compose up -d`) also replaces the runner container, which stops running agents, so update when they are idle. From source, `make upgrade-core` updates core alone.
- Nothing to migrate, and existing settings keep working. The nginx limit of 45 MB from 0.5.0 already covers attachments.
- Pages for a waiting agent now quote the start of the agent's question (up to 300 characters) instead of "Claude is waiting for your input".
- **Suggest an answer** spends Claude usage (your subscription or key) only when you press it. `EMBERLINE_SUGGEST_MODEL` (default `haiku`) chooses the model; add it to the `core` service's `environment` to change it.

## [0.5.2] - 2026-10-23

A fix for held tickets whose merge failed for another reason than conflicts.

### Fixed

- A merge that failed for another reason than conflicts (for example a file in the main workspace that the runner cannot write) said "The branch merges cleanly into main now" and offered **Merge now**, which failed the same way. The held ticket now names git's reason and offers **Try the merge again**; when the reason is "Permission denied" it says to give the file back to the runner's user (uid 1000). The run's event list also shows why a merge failed.

### Upgrade notes

- The compose file is unchanged. Only core (with the web app) has changes of its own, but updating with the published images (`docker compose pull && docker compose up -d`) also replaces the runner container, which stops running agents, so update when they are idle. From source, `make upgrade-core` updates core alone.
- Nothing else to do: no migration, and existing settings keep working.

## [0.5.1] - 2026-10-22

Clean-up after 0.5.0: the items its reviews left open, two escape hatches for unusual setups, and formatting checks for contributors.

### Added

- `EMBERLINE_FORGET_SECRETS=1`: for a database restored without its secrets key. Core clears the stored secrets the current key cannot read instead of refusing to start, keeps a snapshot of the database first (`emberline.db.pre-forget-secrets-*.bak`) and logs which secrets it cleared, never their values. Enter them again, then remove the variable. A forge account whose token was cleared is not used until you enter the token again; Emberline says so instead of sending an empty token.
- `EMBERLINE_CONTAINER_NETWORKS`: comma-separated CIDR ranges (IPv4 and IPv6) that container trust accepts besides the private ranges, for Docker address pools such as 100.64/10 or public IPv6. An address must still be on one of core's own networks. Entries that are not CIDR ranges are logged at start and ignored.

### Fixed

- The first start creates `/data/secrets.key` on volumes without hard links, such as SMB/CIFS mounts.
- After a runner restart, forge-account git works again within seconds instead of being refused for up to a minute.
- The main container preview reads its status with one `docker compose ps` per poll, and compose output that is not JSON no longer takes a running preview down.
- Keep main pushed binds a queued push to the repository it was queued for: if the project's repository changed meanwhile, it does not push and says why.
- Saving `worktree.yml` while the runner is down says the runner is not reachable instead of "not on a branch".
- A prompt to a finished one-shot run starts it again even while Emberline is tidying up runs, instead of being refused.
- A run you stopped no longer shows "exited unexpectedly with exit code 0". After a failed merge, the ticket drawer keeps core's own message and offers **Merge anyway** or **Move to Done without merging**, as the board's dialog does, while the ticket is still in that column.
- Repository settings keep the owner you chose when you open Create again.
- A browser that blocks site storage gets its own sign-in notice, and signing out forgets the browser's key even when the request fails.
- Live Browser: refusals from another project's Auto-Interact are recognised reliably, and Start on an agent's own browser says that Auto-Interact runs only in the shared browser.
- The Container preview link from Preview & Build scrolls to the box and keeps it in view while the page above it loads.

### Changed

- The runner image checks the Chromium PPA key's fingerprint after downloading it, and the Chromium fallback fails early on a partial package index.
- For contributors: the code is formatted with Prettier, and `make check` and CI fail on unformatted files (`make format`). The formatting commit is listed in `.git-blame-ignore-revs`.

### Upgrade notes

- **The runner image changes.** Updating replaces the runner container, which stops running agents, so update when they are idle. The browser daemon 1.5.2 replaces 1.5.1 on first use.
- Nothing else to do: no migration, and existing settings keep working.

## [0.5.0] - 2026-10-22

### Added

- **Forge accounts** (Settings → Forge accounts): one account per server (GitHub, GitLab, Gitea, Forgejo or Codeberg) with its token, a Check button that shows the account's user name, and Remove. A token can be replaced but is never shown again. Issue import and sync, progress comments, pull requests and CI status use the account of the project's remote host; without one, Emberline says "Add a forge account for <host> in Settings → Forge accounts."
- **Repository** on Project settings: the project's origin, the forge account it uses and whether main is pushed ("Up to date", "N commits not pushed", "Remote has N commits main doesn't have", "Not published yet"). Connect an existing repository, or create one on the forge (private by default, under your user or an organisation), then **Push main to origin** with one click. **Keep main pushed** (off by default) pushes main after each merge into it; a failed push never undoes the merge and shows "Main isn't pushed: <reason>". Emberline never force-pushes and never pushes tags.
- **Container preview** on Project settings: when the Docker engine is on, the main workspace has a compose file and the preview is still a command, pick a service and its container port and click **Use container preview**. Emberline shows the `worktree.yml` change first, then commits it to main and approves it in one step; the old preview stays as an ordinary service. Preview & Build points such projects to it ("This project has compose.yaml. Preview it in a container instead"), and the line can be dismissed.
- The Deploy ticket of a Docker Compose project always has a Container preview step, also when the engine was off at creation: it asks for a `web` service without `container_name` or fixed host ports, ready for the switch above.
- **Reference material in the wizard.** The Type step takes up to 20 files (PNG, JPEG, WebP, GIF, PDF or any other file; 10 MB each, 30 MB in all) and up to 20 links with a short note each. The files are committed to `docs/reference/` with the project, and `PROJECT.md`, the Bootstrap ticket and the [Factory] ticket list them for the agents. Emberline never opens the links, and tells the agents to treat them as information, not instructions. The Summary step lists the material; after a reload the draft keeps the links and asks you to add the files again.
- Inbox, Fleet and the Docker page show the active project, with an **All projects** toggle that each view remembers in the browser. The sidebar badges still count every project, and a line names how many items wait in other projects.
- The Live Browser keeps one tab per project in the shared Chromium: switching project shows that project's page, and switching back returns to where you were. It follows the tab an agent of this project drives, says so, and says when Auto-Interact is running for another project.

### Changed

- The forge token of Settings → Forge & Webhooks becomes a forge account on the first start. If Emberline cannot tell which server it belongs to, Settings → Forge accounts asks you to add it again. `EMBERLINE_FORGE_TOKEN` (with `EMBERLINE_FORGE_API_URL`, `EMBERLINE_FORGE_PROVIDER` and `EMBERLINE_FORGE_ALLOWED_HOSTS`) is now a read-only account "from environment", used for git as well as for REST calls.
- Emberline's own git with a forge account (run pushes, Push main, Keep main pushed, the import clone of a private repository) goes through a one-time address in core, which adds the token. Run pushes without a connected repository say where to connect it.
- Switching project keeps the page you are on, Build outputs included. A project that no longer exists is replaced by the server's active project in every view at once, without a flicker.
- Each Docker compose project says which Emberline project it belongs to. Fleet's Stop All Active and Clean up say which projects they act on; the Docker page says nothing runs only when it could list the engine, and explains that Clean up acts on the whole engine.
- `make upgrade-core` creates the Docker engine when it has no container yet. An engine of your own (`EMBERLINE_DOCKER_HOST`) works with `EMBERLINE_DOCKER_ENGINE=0`, and any value of `EMBERLINE_DOCKER_ENGINE` other than 0 or 1 is reported at start.
- Held tickets: a person can start an explicit Autonomous run when a review send is refused for an agent without a terminal; recovery names the merges that moved main and the `worktree.yml` hold; Discard and Mark done use the suggestion's own wording, and merge errors from the ticket drawer show in the drawer.
- Saving `worktree.yml` explains a missing git repository or a failed commit, and Reload asks before it drops your edits.
- The runner image retries apt and the Chromium download, and falls back to a pinned, checksum-verified Chrome for Testing build when the Chromium PPA cannot be reached; the build log names the source.

### Fixed

- Held work is followed across handoffs, so a ticket's later runs are checked and merged like the first. A prompt sent while a session closes, or while the ticket changes, no longer gets lost, and the handoff context of a successor run is shortened to fit instead of failing.
- A run whose `worktree.yml` differs from main's only by line-ending conversion is no longer held as if it had changed the file.
- After a restart, Keep main pushed resumes a push it had not finished, once the runner is connected; a merge into another branch is reported as such.
- The Live Browser matches an agent's navigation to a bare host name, ignores changes of the page's `#` part, cleans up the tabs of deleted projects and keeps a chosen tab until this project's agent stops.
- The Docker page re-checks an engine that stopped or came back. Preview links follow `EMBERLINE_PREVIEW_HOST`. A removed run's abandoned preview, and a main preview whose containers vanished (an engine reset), are taken down and free their port.
- Reading a compose file for the container preview never fetches a remote `include`, and a file compose cannot read is named in the error.
- An import URL with a user name or token is stored without them, so the repository stays connected after a restart.
- A preview frame policy that would be too long for a reverse proxy's header buffer names the preview host on any port instead of each port.
- Container trust keeps working on a host where core cannot list its network interfaces.

### Security

- **Secrets are encrypted at rest.** Provider keys, forge tokens, the notification token, the demo signing secret and MCP server environment values are stored with AES-256-GCM under `EMBERLINE_SECRETS_KEY` or `/data/secrets.key`. Existing values are encrypted on the first start, and stored repository URLs lose their `user:token@`.
- **Each sign-in gets a key kept in the browser.** Changes and live connections (terminals, the event stream) need it, so a session cookie that leaks to a preview can read but not change anything. A new sign-in ends that browser's older session.
- **Forge tokens never leave core.** The runner and agents never receive them: REST calls go only to the account's own server, and git goes through a one-time address that core accepts only from the runner, for one repository and one operation, and for a push only the planned branch and commit. Remote URLs, errors and request logs never show a token or a one-time address.
- Container trust (refusing a session cookie that comes from Emberline's own containers) accepts only loopback or private addresses on core's own networks, so a machine on your network that happens to be called `runner` or `docker` is neither trusted nor refused.
- The web UI frames previews only on the preview port ranges of the preview host, not on every port.

### Upgrade notes

- **Sign in once on every device.** Sessions from before 0.5.0 are refused with "Signed out: Emberline now ties each sign-in to this browser. Sign in again.", and tabs left open ask to be reloaded. Each browser keeps its own key.
- **Back up `/data/secrets.key`** (or your `EMBERLINE_SECRETS_KEY`) apart from the database. The first start creates it and encrypts the stored secrets. `make backup` copies the database only, and a backup cannot be restored without that key. To keep the key out of the data volume, set `EMBERLINE_SECRETS_KEY` in `.env` to the contents of `/data/secrets.key` (with the published images, use the current `deploy/compose.yaml`, which passes it on); a different value stops core. Compose files from before 0.5.0 work without it.
- **Delete the old plaintext snapshots** once you no longer need to roll back. Core names them in a warning at the first start: `emberline.db.pre-migration-*.bak` and earlier `backups/emberline-*.db`.
- **Rolling back to 0.4.x means restoring the pre-migration `.bak`.** 0.4.x cannot read encrypted secrets or the new sessions.
- **If core keeps restarting with "Emberline can't read its stored secrets: the secrets key changed or is missing."**, put the original key file back or set the original variable. Nothing in the database was changed.
- **Repository URLs lose their credentials.** Stored repository URLs that held `user:token@` are cleaned in the database, but the workspace's `.git/config` origin still holds the token. To use Push main or Keep main pushed for such a project, add a forge account for its server and connect the clean URL in Project settings → Repository.
- **`EMBERLINE_FORGE_TOKEN` is now an environment forge account.** With `EMBERLINE_FORGE_API_URL`, `EMBERLINE_FORGE_PROVIDER` and `EMBERLINE_FORGE_ALLOWED_HOSTS` it defines read-only accounts (one per server host) that Emberline also uses for git on those servers, not only for REST calls. A forge account stored for the same host wins over it.
- **Both images change.** The runner image has the Chromium fallback and the apt retries. Updating with the published images (`docker compose pull && docker compose up -d`) replaces the runner container, which stops running agents, so update when they are idle; from source, `git pull && make up`. An old runner keeps working with the new core until it is replaced. The browser daemon 1.5.1 replaces 1.4.0 on first use, and Chromium keeps running.
- `make upgrade-core` now creates a missing Docker engine. `EMBERLINE_DOCKER_ENGINE` accepts only 0 or 1. An engine of your own (`EMBERLINE_DOCKER_HOST`) now works with `EMBERLINE_DOCKER_ENGINE=0`.
- **Preview frames are allowed only on the preview port ranges of the preview host** (on any of its ports when the list would make the header too long for a reverse proxy). An IPv6-literal preview host gets an `http:` frame source.
- **Container trust accepts only private addresses on core's own networks** (10/8, 172.16/12, 192.168/16, fc00::/7). With a Docker address pool outside those ranges (for example 100.64/10, or public IPv6), forge-account git through the gateway is refused, and setting `EMBERLINE_RUNNER_HOSTS` or `EMBERLINE_CONTAINER_HOSTS` does not help.
- **`/data` must support hard links** for the first start, when core creates the key file. Named volumes and ZFS datasets do; SMB/CIFS mounts do not. Setting `EMBERLINE_SECRETS_KEY` avoids the key file.
- Behind a reverse proxy, the wizard's reference files need a larger upload limit (nginx: `client_max_body_size 45m;`). Otherwise the wizard says the files are larger than the server accepts.
- Existing projects keep their command preview. Once the engine is on and the repository has a compose file, Project settings offers the switch.

## [0.4.0] - 2026-10-21

### Added

- `.emberline/worktree.yml` can be edited on Project settings (Edit, then "Save and approve"): the editor checks the file as you type, and saving commits it to main and approves it in one step. Runs use it from their next start. When the file in the repository can't be used, the Board banner has Edit too. The Code Explorer lists the file read-only and links to the editor.
- A container preview whose app does not allow being shown inside another page (`X-Frame-Options` or `Content-Security-Policy: frame-ancestors`) now says so, with the header, and offers "Open in new tab" instead of a blank frame. When Emberline can't tell, a line under the frame says to open it in a new tab if it stays blank.

### Fixed

- A new project's Bootstrap or Deploy ticket could write its own ticket plan while the [Factory] ticket planned the same work, so the board got two overlapping plans. The [Factory] ticket is now the only planner of a wizard project: a tickets file from Bootstrap or Deploy creates no tickets while it is open ("Ticket plan left to the [Factory] ticket"), and their instructions, the generated CLAUDE.md and the architect's prompt say so.
- A tickets file draft with the same title as an open ticket, or as an earlier draft in the same file, is skipped; drafts that depended on it depend on the existing ticket.
- An Auto Bootstrap (stack left to the agent) that finished without writing the commands into `.emberline/worktree.yml` was merged and the build gate silently fell back to detection. It is now held and asked once to add them.

### Upgrade notes

- The compose file is unchanged. Only core (with the web app) has changes of its own, but updating with the published images (`docker compose pull && docker compose up -d`) also replaces the runner container, which stops running agents, so update when they are idle. From source, `make upgrade-core` updates core alone.
- Projects created before 0.4.0 have no recorded wizard tickets: their tickets files are imported as before.

## [0.3.6] - 2026-10-21

### Fixed

- A ticket run that ended without changing anything and without saying what it did (for example an agent that was refused every command) used to count as "already merged" and moved its ticket to Done. It is now held in Review as "Finished without changes", with suggestions: do the ticket, mark it done anyway, or discard it. Runs that reported with the completion tool (Claude) why nothing was needed, runs whose tickets file created tickets, runs whose work was already merged, and the Factory planning ticket are not affected.
- Antigravity, Copilot and Gemini run without a terminal to answer in, so in Ask and Accept edits modes they silently refused every command. Starting one in those modes is now refused with a message (start it in Autonomous mode or pick another agent), and a run that switches to one of them later (a quota handoff or a fallback) fails with that message instead of finishing empty. Plan mode is unchanged.
- A run that adds an invalid `.emberline/worktree.yml` (for example an unknown `checks` key) is stopped before the merge and the agent is asked once to fix it; main no longer receives a file Emberline would ignore. A file the run inherited unchanged doesn't count. `worktree.yml` errors now list the allowed keys, for example `checks: Unrecognized key: "container" (allowed: build, lint, test)`.

### Upgrade notes

- The compose file is unchanged. Only core has changes of its own, but updating with the published images (`docker compose pull && docker compose up -d`) also replaces the runner container, which stops running agents, so update when they are idle. From source, `make upgrade-core` updates core alone.
- If the repository of an existing project already has an invalid `.emberline/worktree.yml` on main (Settings shows "worktree.yml in the repository can't be used"), fix the file in the repository. Runs keep using the approved version meanwhile.

## [0.3.5] - 2026-10-21

### Changed

- The isolated Docker engine for agents and compose previews is on by default: `make up` and `docker compose up -d` start it without any change to `.env`. `EMBERLINE_DOCKER_ENGINE=0` in `.env` turns it off; then no engine container is created, and Emberline treats the engine as off even when `EMBERLINE_DOCKER_HOST` is still set. Where Emberline used to say "enable the Docker engine (COMPOSE_PROFILES=docker)", it now says that the engine is turned off and how to turn it on again. When the engine does not answer, the Dashboard and the Docker page add that a host which cannot run it (privileged containers, overlay) can set `EMBERLINE_DOCKER_ENGINE=0`. When core has no engine address and nobody turned the engine off (it was started from a compose file older than 0.3.5), Emberline says that no Docker engine is configured and to use the current `deploy/compose.yaml`, instead of claiming that `EMBERLINE_DOCKER_ENGINE=0` is set; an engine that has not answered yet is no longer reported as turned off either.
- The upgrade box on the Settings page first downloads the `deploy/compose.yaml` of the release it offers (keeping a copy of yours as `compose.yaml.bak`), and no longer says that running agents keep working: the runner restarts when its image or settings change.
- `make up-docker` is removed: `make up` starts the engine.
- The runner no longer receives `EMBERLINE_DOCKER_HOST`; nothing in the runner read it. Agents still get `DOCKER_HOST` from core for each run.

### Upgrade notes

- **Installs that never turned the engine on get it with this upgrade:** a new container, `docker`, that runs privileged (a rootless Docker-in-Docker; see "Docker engine" in the README and SECURITY.md). If you do not want it, add `EMBERLINE_DOCKER_ENGINE=0` to `.env` before you upgrade.
- The first start pulls `docker:29.8.2-dind-rootless` (a few hundred MB) and creates two volumes: `docker-data` (the engine's images, containers and volumes) and `docker-certs` (its certificates).
- The engine publishes the compose preview ports 4325-4349 (`EMBERLINE_PREVIEW_PORTS_DOCKER`) on `EMBERLINE_BIND`; with `EMBERLINE_BIND=0.0.0.0` these 25 extra ports listen on your network. If another program on the host uses one of them, the engine's container cannot start: `make up` or `docker compose up -d` (or the stack in Portainer or TrueNAS) reports an error for the `docker` service, while core and the runner keep running and the Dashboard shows the engine as unreachable. Set `EMBERLINE_PREVIEW_PORTS_DOCKER` to a free range, or turn the engine off.
- On ZFS (TrueNAS, for example) the engine needs OpenZFS 2.2 or later. On older ZFS it keeps restarting and the Dashboard shows it as unreachable; turn it off there.
- Once the engine answers, agents get `DOCKER_HOST` and a compose project of their own, and the new-project wizard writes a compose preview (a `version: 2` `worktree.yml`) for the Docker Compose deploy target instead of a command preview.
- The cleanup sweeps run in the engine: every 30 minutes Emberline removes leftover `emberline-…` compose projects of runs that are gone, and once a day it deletes dangling images and build cache older than 72 hours. Compose projects with other names are never touched.
- To turn the engine off, add `EMBERLINE_DOCKER_ENGINE=0` to `.env` and run `make up` (with the published images, `docker compose up -d`). Remove the line and run it again to turn the engine back on.
- If you had turned the engine on before, the `COMPOSE_PROFILES=docker` and `EMBERLINE_DOCKER_HOST` lines in `.env` are not needed any more. They do no harm if they stay; you can delete them.
- Update the whole stack, not only core: from source `git pull && make up`; with the published images, also download the current `deploy/compose.yaml` (the old file keeps the engine behind its profile), then `docker compose pull && docker compose up -d`. An update that only pulls new images and keeps the old file (Portainer's "pull and redeploy", Dockhand, a TrueNAS image update) starts no engine; Emberline then says that no Docker engine is configured. `make upgrade-core` restarts only core, which would then look for an engine that was never started. The runner image has no changes of its own in this release, but compose recreates the runner because its settings changed (it no longer gets `EMBERLINE_DOCKER_HOST`), and that stops running agents, so upgrade when they are idle.

## [0.3.4] - 2026-10-21

### Fixed

- A ticket the factory held for you (for example "Merge failed") can be prompted and resumed again. Its run used to be stopped when the ticket was held, so a prompt, a Resume or an Inbox reply got "this run was stopped; start a new run". The run now only closes its session and continues where it left off when you send it something.
- One-shot agents such as antigravity now get the automatic conflict fix too. They had already exited when the merge ran, so their merge conflicts always went to a person.
- When main moves on after an agent resolved a merge conflict and the next merge conflicts again, the agent is asked to resolve it again instead of the ticket going straight to you: one attempt each time main has moved, at most 3 per run. A second conflict while main has not moved still goes to you.
- Resume on a held ticket tells the agent what is wrong. It used to send a bare "Continue where you left off.", so the agent repeated its work and the ticket was held again for the same reason. A ticket held because the agent is blocked and waits for your answer still gets the plain continue; answer it with its suggestion instead.

### Added

- Recovery suggestions for held tickets in the ticket drawer, the run dock and the Inbox: one line on why the ticket is held (for a failed merge, from a fresh comparison with main, naming the conflicting files) and up to three ways out, the best first. A suggested prompt opens prefilled and editable and goes to the agent with **Send** (in the Inbox it fills the reply box); the others are Discard (after a confirmation, moves the ticket to Done without merging), Merge now (merges the branch, then moves the ticket to Done like accepting it), Resolve by hand (the files and the git commands) and Open review. Discard and Merge now work in the ticket drawer; the dock and the Inbox show them as links to the ticket. When another finished ticket already added the same files, Discard comes first ("EL-10 already added these files").
- `GET /api/runs/:id/recovery` returns a held run's suggestions, and `POST /api/runs/:id/recover` sends a prompt to it, into its session or to a new run on the same branch, and says which.

### Changed

- The code audit's hold reads "Code audit asked for changes" (it was "Critic blocked").
- Resuming a gemini, codex, copilot or aider run, which starts a new conversation, now always gives the agent the handoff context (the ticket, the worktree's state and its last answer) before your text. It used to get it only with a bare Resume.

### Upgrade notes

- Tickets held before the upgrade had their runs stopped. They continue in a new run on the same worktree and branch, with the same agent and model, when you use one of their suggestions; the ticket follows that run, and when it finishes its work is checked and merged as usual. A run you stopped yourself stays stopped: its suggested prompts can only be copied, and the ticket can be discarded or started again.
- Only core changed: `make upgrade-core`, or with the published images `docker compose pull && docker compose up -d`. The runner does not need an update for this release.

## [0.3.3] - 2026-10-19

### Added

- A Docker page (sidebar **Docker**, shown while the Docker engine is on) lists Emberline's own compose projects in the engine, grouped as Agents, Previews, Build & Verify and Leftovers, with their containers, state and published ports (ports of the compose preview range are links). You can read a project's logs, stop or remove it after a confirmation (leftovers can only be removed) (for a running agent's project it warns that the agent may be using it, but does not block), see the engine's disk use and when the cleanup last ran, and start the cleanup now. Projects with other names are never listed or touched.
- Preview & Build says when and from which commit each target's static build was made ("Built 5m ago from 0123456"), shows "main changed since this build" (or "changed since this build" for a run) when the workspace moved on, and "Rebuilding…" while a build runs. Opening a stale target starts its build.
- Main's demo is rebuilt after every merge into main, by the factory or by you, in the background with the approved setup and checks (the same as **Run Build & Verify**). It never holds the ticket; quick merges run one build at a time with at most one more queued, and a failed rebuild shows on main's target.
- A container preview of main: when the approved `worktree.yml` previews a compose service and the Docker engine is on, main can run its own preview (compose project `emberline-main-<id>-preview`, on a port of `EMBERLINE_PREVIEW_PORTS_DOCKER` that no run preview takes). After a merge a running main preview is rebuilt with the new code. The Docker page lists it under Previews as "Preview of main", and deleting the project removes it.
- Container previews in Preview & Build: for a project with a compose preview service and the engine on, main and every run open on their container preview, with its state, **Start** / **Stop**, the end of the output when it fails, the page itself and **Open** for a new tab (from an HTTPS page, a plain-HTTP preview opens only in the new tab). The static build stays one click away under **Static build**, with its freshness line. Projects without a compose preview service, or with the engine off, show the static build as before.
- QA runs open their own work. Claude runs get a second `emberline` tool, `preview`: it starts the run's preview when it is not running (container or dev server, as `worktree.yml` says), waits until it answers and returns the address the agent's browser can open. It is pre-allowed only in the `auto` and `bypassPermissions` modes; in the other modes it asks first, like Bash, because a preview runs the worktree's own dev script or compose build. The QA and UI/UX personas use it, and fall back to `$EMBERLINE_DEMO_URL` without it.

### Changed

- `$EMBERLINE_DEMO_URL` now points at the run's own static build instead of main's.
- Live Browser's **Open Project Demo**, **Auto-Interact** and **Run QA Browser Check** start the target's container preview first when it has one, wait until it answers and open it in the shared browser; otherwise they open the static build. When there is nothing to open, Live Browser says so. The QA check's request no longer contains an address: the QA run opens its own preview with the `preview` tool.

### Fixed

- Live Browser's **Open Project Demo**, **Auto-Interact** and the QA check load the page again. They sent the shared browser to the demo address of the web UI, which needs a login; the runner's browser has none, so it got HTTP 401. It now gets an address that works without a login: the running container or dev-server preview, or the demo's capability URL.

### Security

- Logins are bound to the network address that signed in, and a session cookie that arrives from Emberline's own containers (the runner, the Docker engine) is refused with HTTP 403. Browsers send Emberline's cookie to previews on the same host name, where an agent's code could otherwise replay it. `EMBERLINE_SESSION_BIND_IP=false` turns the address binding off. For full isolation, set `EMBERLINE_PREVIEW_HOST` to a separate host name so previews never get the cookie (it is now passed through `compose.yaml`); see SECURITY.md.
- Reading a workspace's git HEAD (for the build freshness) and the files the build gate plans from (`package.json`, `platformio.ini`) no longer follows FIFOs or symbolic links and is size-capped, so a crafted workspace can no longer hang core or make it read files outside the workspace.
- The web UI may now frame pages from the host you opened it by on any port (or from `EMBERLINE_PREVIEW_HOST`), for the container preview in Preview & Build. The frame is sandboxed and, in Chromium-based browsers, loaded without Emberline's cookies.

### Upgrade notes

- Everyone is signed out once: logins from before the upgrade have no address recorded. From then on a login ends when your network address changes, for example a laptop moving to another network; the login screen then says "signed out: your network address changed". Set `EMBERLINE_SESSION_BIND_IP=false` in `.env` if that happens often. Behind a reverse proxy, set `EMBERLINE_TRUST_PROXY=true`, or every login is bound to the proxy's address.
- Update the runner too, not only core, so Claude runs get the `preview` tool: with the published images `docker compose pull && docker compose up -d`, from source `make up`. Restarting the runner stops running agents, so update it when they are idle. Until then agents fall back to `$EMBERLINE_DEMO_URL`, which now points at the run's own work.
- The rebuild after a merge runs main's approved setup and checks after every merge (an `npm ci`, for example), so busy projects spend more build time. It runs outside the merge lock: if the build rewrites tracked files, those changes land in the next merge's "snapshot workspace edits" commit, as after a manual **Run Build & Verify** on main. Keep build output in `.gitignore`.
- Demos built before the upgrade have no build record: Preview & Build shows "Build not recorded" with "may be out of date" until they are built again. Opening such a target in Preview & Build the first time builds it, which runs the project's approved setup and checks (for example an `npm ci`).
- A refresh of the main preview after a merge that fails takes the main preview down. Preview & Build shows the error with "the refresh after the last merge failed — Start to retry".

## [0.3.2] - 2026-10-18

### Added

- An optional Docker engine for agents and previews (compose profile `docker`: set `COMPOSE_PROFILES=docker` and `EMBERLINE_DOCKER_HOST=tcp://docker:2376` in `.env`, or run `make up-docker`). It is a rootless Docker-in-Docker container of its own; it runs privileged, never gets the host's Docker socket, and its API takes only the runner's client certificate. Agents get `DOCKER_HOST` and a compose project of their own, and the Dashboard shows whether the engine is on. See the README and SECURITY.md before you turn it on.
- Compose previews: a `version: 2` `.emberline/worktree.yml` can preview a service of the project's own compose file (`compose: { file, service, port }`). Preview builds and starts it in the engine on a free published port, ignores the file's fixed host ports, shows "starting" while it builds, and shows the end of the output when the build or the container fails.
- The wizard writes a compose preview for the Docker Compose deploy target while the engine is on, and keeps the dev command as a service without preview. With the engine off it writes the command preview as before, and the summary says to enable the Docker engine to preview the container.
- Pruning a worktree (per run, **Clean up worktrees**, automatic clean-up, project delete) also takes down its compose project and the preview projects of its runs, with their volumes and the images they built. Every 30 minutes Emberline removes leftover `emberline-…` compose projects of runs that are gone, and once a day it deletes dangling images and build cache older than 72 hours. Files that containers left in a worktree under another user no longer stop the worktree from being removed.

### Changed

- Previews now use published host ports: command previews 4300-4324 (published by the runner), compose previews 4325-4349 (published by the engine), both on `EMBERLINE_BIND` and set by `EMBERLINE_PREVIEW_PORTS_RUNNER` and `EMBERLINE_PREVIEW_PORTS_DOCKER`. They used to be 3100-3899 and were not published, so a stock install could not open them. The preview link now uses the host name you opened Emberline by (`EMBERLINE_PREVIEW_HOST` still overrides it). **Upgrade note:** the runner now publishes 4300-4324 on every install; if another program on the host uses those ports, the runner does not start until you set `EMBERLINE_PREVIEW_PORTS_RUNNER` to a free range. They are published on `EMBERLINE_BIND`: with `0.0.0.0`, anyone on your network can open a running preview without logging in (see SECURITY.md).

### Fixed

- Run Build & Verify (and the build gate) runs the project's approved `setup` commands from `.emberline/worktree.yml` before its `checks`, so a fresh main workspace no longer fails with errors like `astro: not found`.
- A merge conflict found after a run's session had gone idle no longer leaves the ticket held as "Merge failed": Emberline resumes the session to resolve it, and no longer closes an idle session while its checks and merge are still running.

## [0.3.1] - 2026-10-18

### Fixed

- A factory project could create the same tickets over and over when a tickets file an agent had staged ended up committed to main; Emberline now never commits its scratch files, ignores a tickets file a run inherited from main, removes ones already committed on the next merge, and never imports the same tickets file twice.
- Deleting a ticket whose run was held (for example "Merge failed") now takes that run out of the Inbox instead of leaving it there for up to a day.

## [0.3.0] - 2026-10-18

### Added

- Rebuilt project wizard: a dialog on desktop and a full-screen flow on phones. Pick a type (including static sites), then choose frontend, backend, database, auth and deploy independently, each with None, Let the agent decide or Other. The summary shows the exact `PROJECT.md`, `CLAUDE.md` and `.emberline/worktree.yml` that will be written. A Bootstrap ticket builds the skeleton, a Deploy ticket is added when you choose a target, and you finish with **Create and start** (the factory starts at once) or **Create project**.
- Wizard: an **Auto** preset, listed first and selected by default for every type, leaves the stack to the Bootstrap agent, which picks it from your vision (required, at least 20 characters), gives a one-line reason for each choice in `PROJECT.md` and writes the worktree commands for you to approve. Each preset says what it is best for and what it costs, and each Stack row says what the choice affects and what the selected option suits.
- Import a project from a Git URL or from a folder in the workspaces volume. Detection reads files only and runs nothing. Adopt writes only the files you tick, makes one local commit and pushes nothing. A URL import merges runs into the branch the clone checks out. The summary says when a `worktree.yml` is approved on import: its setup runs in every run worktree and an install may run the repository's own install scripts.
- `.emberline/worktree.yml`: copy or symlink files into each run worktree, `setup` and `teardown` commands, `services` for Preview and `checks` for the build gate. Runs always use the approved version. A changed or removed file (including an agent's edit merged from a run) shows "worktree.yml changed — review" on the Board and on Project settings until you approve it; a file that cannot be used (a symbolic link, over 64 KB, invalid) shows its errors and cannot be approved. When the diff is too long to show whole, Approve waits until you open **Show full file**. Caps: 10 min per setup command and 30 min for the whole setup; a `copy` entry over 200 MB or 5000 files and directories is skipped. A prune or clean-up waits up to 60 s for teardown commands, which then finish in the background.
- Per-project gate overrides on the new Project settings page (Inherit / On / Off).
- Inbox: all runs that need you across your projects, grouped by what they need (permission, question, held, failed and so on). Reply to a question right in the list and Dismiss a failure you have seen. Alt+N opens the oldest one. The Fleet Active view is now grouped into Needs you, Ready for review, Working and Recently finished.
- Claude runs now confirm that a ticket is finished. They get an `emberline` tool, `ticket_complete`, with a summary, an optional handoff note for dependent tickets and an optional list of blockers. In the factory, a Claude ticket advances to merge and Done only after that signal; other agents still finish by their exit code. If a Claude run ends its turn without the signal, the agent is asked once to confirm; if it still does not, the ticket stays in Review for you. A signal that lists blockers also holds the ticket. You get a page for a held ticket when notifications are on with **Agent waiting on you / factory paused** (Settings → Forge & Webhooks). The handoff note and any blockers go into the prompts of the tickets that depend on it, for every agent; a new run of the ticket clears its old completion. The ticket drawer shows the completion (summary, handoff, blockers, run and time), the run timeline shows each step, and a Fleet card shows a "blocked" badge when the agent raised blockers. **Settings → Auto-Pilot & Theme → Require agents to confirm completion** turns this off (on by default). A Claude run whose agent never got the tool (a runner that was not updated, or a session started before the upgrade) keeps the old behaviour and advances when its turn ends. **Upgrade note:** update the runner too, not only core: with the published images `docker compose pull && docker compose up -d`, from source `make up`. After `make upgrade-core` alone, new Claude runs have no `ticket_complete` tool and advance the old way until the runner is updated. Restarting the runner stops running agents, so update it when they are idle. Review tickets left over from runs before the upgrade had no tool either, so they finish the old way.
- Import GitHub, GitLab and Gitea issues from the Board (**Import issues**): one ticket per issue, with already-imported issues shown as linked. The persona and priority come from labels `persona:<id>`, `priority:high|critical|low` and `P0`-`P3`. Tickets show an `#123` chip that opens the issue, its labels, and a "closed" chip. The issue text is marked in the ticket as the author's request, not as instructions. The forge token needs issue read/write scope.
- Optional label sync for issues: every 10 minutes Emberline imports the most recently updated labelled issues, up to 200 (on Gitea: the 100 most recently created); use manual import for older ones. A **Sync now** button runs it at once. Only issues from trusted authors go straight to Ready; everything else lands in Backlog with a "needs triage" chip, and no automatic dispatch (Backlog auto-pickup, **Run pipeline**) starts it until you move or edit the ticket. Deleting an imported ticket keeps its issue from coming back.
- Progress comments on the issue when a pull request is opened or the work is merged locally (by the factory, or by you when you drag the ticket to Done), and an optional close of the issue when the ticket moves into Done. An issue that was already closed by then is left alone, also if someone reopens it later, and turning the option on does not close tickets that are already Done.
- Review comments are typed: each has an intent (Fix, Change, Question, Approve) and a priority (Blocking, Important, Suggestion), and the composer takes several lines (Ctrl/Cmd+Enter adds it). **Add file comment** comments on a whole file, including deleted and binary files. Comments follow their code when lines move, and show as outdated, with the old line's text, when it is gone. A file you marked viewed shows "changed" when its content changes, even with the same line counts.
- Review rounds: feedback that was not resolved comes back with the next request. When the agent finishes its turn a comment turns to addressed, and you choose Verify (resolved) or Not done (reopened). Request changes (n) lets you send to this run or to a new run from main; a new run does not contain the earlier attempt's worktree, and the comments are carried into its prompt. If a run can no longer take a prompt, the dialog offers "Start a new run instead".
- Open blocking comments keep the merge gate closed: the factory holds the ticket ("Blocking review comments"), and dragging a ticket to Done on the Board, or syncing a run to main, asks first. **Merge anyway** goes ahead and the override is recorded in the run's timeline. Blocking feedback sent to a new run from main keeps that run's gate closed until you check the new attempt and press **Verified** in its review. Comments on files that are no longer in the diff are listed apart, so you can still resolve them.

### Changed

- The Dashboard's separate new-project form is gone; the wizard replaces it. Starter tickets are replaced by the Bootstrap ticket for new projects (the Board's **Seed Starter Backlog** stays for existing ones). The build gate runs the approved `checks` when present, and Preview uses the approved `preview` service.
- Creating a new project through the API with three or more of frontend, backend, database, auth and deploy left to the agent (including the Blank and Polyglot presets) now needs a vision of at least 20 characters.
- Creating a project (the old API form) in a folder that exists and is not empty now answers 409 instead of writing into it.
- Removing a project asks inline instead of in a browser dialog: **Remove from Emberline** keeps the folder, **Remove and delete files** deletes it. A project imported from a folder keeps its files unless you choose the second; for it the confirm says that this deletes your repository folder. Live runs stop before the project's teardown commands run.
- Phone and webhook pages are sent once per thing that needs you: a permission prompt and Claude's later reminder about it are one page. They are never repeated after a restart, and are not sent while you have that run open in a visible tab. Every kind of hold (merge failed, build checks failed, guard blocks, no completion signal, blocked) now pages when **Agent waiting on you** is on. Waits from before the update do not page. Failure pages still follow **Run finished**.
- One count everywhere: the sidebar Inbox, the header and the Fleet badge show the same number of things that need you, across all projects. The Fleet badge used to show the number of active runs.
- The sidebar's "N need you" button is replaced by the Inbox entry, and **Enable desktop alerts** moved to the top of the Inbox page. The header's "need you" pill now opens the Inbox.
- A held or blocked ticket needs you only while it is in Review and only for its latest run: moving the ticket on, or starting it again, clears it from the Inbox. A hold of a run without a ticket shows for 24 hours.
- A hold that the agent was already asked to fix (build checks, the slop and secret guards, the critic, a merge conflict) neither shows in the Inbox nor pages while the agent works on it. If that request cannot be sent, the hold shows and pages once.
- Forge API calls now time out after 15 s. A redirect is followed only within the same server (a renamed repository, up to 3 hops). A redirect elsewhere fails with a message that names the new address: update the remote, or set the Forge API URL.

### Fixed

- A factory ticket that was held is now re-checked on the agent's next turn, even after the factory chain has stopped.
- Dragging a ticket to Done no longer moves it there when its merge into main failed. If the run's worktree is gone, the ticket moves when the run's work is already in main; otherwise the Board (and **Sync to Main** in the status panel) asks whether to move it to Done without merging.
- Security: text an agent wrote and that is typed into a session (review feedback, prompts) can no longer break out of the paste and send keystrokes.

### Security

- Copied `.env*` files that git does not ignore are flagged to the agent (do not commit them). Symlink mode lets a run modify the main workspace's file. Setup output is cleaned before it reaches the agent and is marked there as output of the project's setup command, to be treated as data. File names in detected commands are shell-quoted.

### Upgrade notes

- Existing projects have no `worktree.yml`: add one (example in the README), commit `.emberline/worktree.yml` to the main branch (the one checked out in the project), then approve it on Project settings.
- The runner protocol is now 3. An older runner keeps working: stopping a run during setup stops the run at once, but its setup command keeps running in the runner until it ends or times out (10 min). `make up` updates it, which restarts running agents.

## [0.2.2] - 2026-10-17

### Security

- Downloading a run's build output now reads the file that was checked, through one open file handle that never follows a symbolic link. Before, an agent could swap the file for a link between the check and the download and have core send any file it can read, such as its own database. A run worktree that was replaced by a link is neither listed nor served. **Upgrade note:** this includes a `.worktrees` folder (or a single worktree) that you replaced with a symbolic link yourself, for example to keep worktrees on another disk: its build outputs are no longer listed, downloaded or archived. Mount the other disk at that path instead of linking it.

### Added

- Build Outputs page under Code Explorer. Build outputs (APKs, installers, firmware) are archived per project each time a run finishes a turn or fails, and right before any worktree is pruned (manual cleanup, per-run prune, automatic cleanup), so a deliverable in a git-ignored `build/` folder survives its worktree. If that copy takes longer than 60 seconds, a per-run prune goes ahead without it; the manual and automatic cleanups instead keep the worktree (shown as "build outputs not archived in time") and archive it on their next pass. When copying fails (for example an unreadable file), the automatic cleanup keeps the worktree and retries for up to 24 hours, then prunes it as before. The archive sits in `.emberline-outputs` on the workspaces volume; deleting a project removes its archive, pinned outputs included. The page lists outputs with size, ticket and run, and lets you download, pin, delete, search and filter them, copy their path (on the host when `EMBERLINE_WORKSPACES_HOST_DIR` is set, otherwise the path inside the containers), and "Collect now" from runs that still have a worktree. Each project has a quota (default 5 GB, 0.5 to 1000 GB) in **Settings → Quota & Concurrency**; when it is exceeded the oldest unpinned outputs are removed first. An output removed this way, or deleted by you, is not copied back later unless it is rebuilt. A lower quota applies as soon as you save it. The same file is archived once, even when several runs share a workspace or every worktree checks out the same committed file. Outputs are not copied while another run is still building in the same worktree (that run archives them when it finishes), nor while the workspaces volume has less than 1 GB free. Problems (quota full, an output larger than the quota, low disk space, a failed copy) appear as notes in the run's timeline and never hold up a run or its pipeline. In Fleet, a finished run shows a compact "n outputs" badge that opens the page filtered to that run and its handoff chain; once its worktree is gone the badge counts the archived outputs. **Upgrade note:** outputs of worktrees that 0.2.1 already pruned are gone; use "Collect now" once per project to archive what the remaining worktrees hold. The archive uses disk space on the workspaces volume, up to the quota for each project.

### Fixed

- On phones, a Fleet card whose ticket title wraps no longer cuts off its reply box at the bottom.
- Downloading a run artifact, a run build output, a project file or a project export whose file name has characters outside Latin-1 (for example `çıktı.apk` or an emoji) failed with an error 500. The download now sends the name in an ASCII fallback plus its full UTF-8 form.

## [0.2.1] - 2026-10-17

### Security

- Core now answers HTTP 421 to requests whose `Host` is an unknown name, which blocks DNS-rebinding attacks from web pages. **Upgrade note:** if you open Emberline by a host name (a reverse proxy, `truenas.local` and so on), add it to `EMBERLINE_ALLOWED_HOSTS` in `.env` (comma-separated). The same goes for monitors and scrapers (Prometheus, Uptime Kuma and so on) that reach core by a host name, such as a Docker service name other than `core`. An entry pasted as a URL (`https://name:8443/`) counts as its host name; one that is not a host name is ignored, with a warning in core's log. IP addresses and `localhost` keep working without changes.
- WebSocket connections (`/api/events`, terminals) without an `Origin` header are refused.
- The web app shows a dismissible warning when you open it over plain HTTP from another machine, since passwords and session cookies then travel unencrypted.

### Added

- Settings shows a short terms note per provider: a risk level (low, medium, high), what the vendor's terms say about running its CLI inside a platform like Emberline, the date it was checked and a link to the source. The README lists the same. Several accounts per provider stays a non-goal.

### Changed

- Gemini: a Google login found in the runner home no longer counts as a working sign-in on its own. Consumer Google logins stopped working in Gemini CLI on 2026-06-18, so the card shows a warning (only Code Assist Standard/Enterprise accounts still work), a saved API key takes priority, and Antigravity is no longer marked signed in because of Gemini login files.
- Claude's 5-hour, weekly and spend limits now come from what Claude Code itself reports to its status line during a run (Emberline sets the run's status line). The runner no longer reads the Claude login token to query Anthropic's usage endpoint. Settings shows when the limits were last reported.
- Antigravity's model quota percentages are gone: they came from Google's internal quota service, queried with your Antigravity login while posing as the Antigravity client. A limit still shows up when a run hits it.
- Enabling Antigravity (or signing in to it from Settings) first asks you to accept that Google does not support its consumer logins inside third-party tools and may suspend the account. Installs that already use it keep running. Antigravity steps in a fallback chain carry an "account risk" badge, and the multi-provider preset no longer picks Antigravity.

### Fixed

- Slow browsers and long-running runs can no longer grow Emberline's memory without limit. A terminal or live-update connection whose browser falls too far behind is closed and reconnects on its own (a terminal then shows a fresh screen). A terminal that is still attaching holds at most 1 MiB of output or typing before it reconnects. Each run keeps its newest 5000 events; older ones are pruned, except the few that Emberline reads later (such as the saved last screen), so for very long runs the tool-call count reflects only the retained events.
- Cleaning up finished runs no longer deletes work that was not merged. Garbage collection (manual, per project, and the automatic one) now keeps a worktree that has uncommitted changes or commits missing from the branch Emberline merges into (the one checked out in the project), and says how many it kept and why. If Emberline cannot tell, it keeps the worktree. Pruning one run's worktree from the dashboard asks first when it holds such work, with a "Prune anyway" button.
- Runs that start on their own (scheduled jobs and the factory's automatic ticket runs) no longer sit forever on a permission prompt. If one waits for 30 minutes with nobody answering, Emberline stops it as failed, frees its slot and sends a notification. Runs you started by hand are never stopped this way. Scheduled jobs can only use "Autonomous" or "Bypass permissions". **Upgrade note:** an older job saved with "Ask", "Accept edits" or "Plan only" is paused instead of run, and the jobs list says why; its permissions are never raised on their own. To run it again, pick "Autonomous" or "Bypass permissions" in its "Enable as…" menu. The jobs list now shows each job's permission mode. The factory's one-time "keep going" nudge is now remembered per run, so a restart no longer repeats it.
- A run that looks busy but has done nothing for 20 minutes (no agent activity and an unchanged terminal) no longer holds its slot forever. This also covers an agent that never gets past starting, for example after "Continue" was typed into a hung terminal. It is marked as waiting on you, which frees the slot and sends the "agent waiting" notification. If the agent was only slow, it goes back to working as soon as it does something. A scheduled or factory run that stalls is stopped 30 minutes later, like one stuck on a permission prompt.
- Build checks, guards and the merge now wait 20 seconds after an agent finishes its turn. If the agent picks up work again in that time, they wait for its next finish instead of checking half-done work. The ticket still moves to Review right away.
- A follow-up prompt sent while the agent is still starting is refused with a clear message instead of being lost. "Continue" and Emberline's own automatic prompts (factory nudges, fix requests from the build check and guards) are only typed when the agent is idle, never into the middle of a turn. Your own prompts while the agent works still go through.

## [0.2.0] - 2026-10-16

### Added

- A run whose turn died on a temporary provider error (503 / unavailable, overloaded, 5xx, network errors) is retried automatically after 1, 5 and 15 minutes, continuing the same session. It waits as "retrying n/3" without pausing other runs; sign-in, billing, quota and request errors are never retried, a stop cancels the pending retry, and after the third failure the run is left for you as before.
- Fallback chains: each persona has an ordered list of routes (provider, model, and sign-in, API key or — for Antigravity — AI credits). Settings → Multi-Agent & Model Matrix sets them and two policies: whether new runs wait for a provider's quota to reset or start on the next route, and whether a run that runs out of quota waits or hands off to the next route. A handoff continues in the same worktree and branch with a summary of the work so far; it shows as "handed off" with links between the runs, and a waiting run offers "Continue with…" (another route of its chain, its persona's chain or any enabled provider).
- Quota limits are tracked per provider, sign-in and model pool: one provider running out no longer pauses the others. Each exhausted lane has its own countdown and "Try now".
- Notifications name the lane that ran out ("Antigravity (all models) quota reached …") and say when it is back.
- A factory chain that pauses (ticket runs failing) sends a notification, under the "Agent waiting on you / factory paused" switch. The run timeline names the factory and gate notes ("factory paused", "held: secret found", …) instead of showing their internal names.
- Settings shows the Claude account's extra usage (it is set on claude.ai).
- Tickets can depend on other tickets. The product owner orders the tickets it creates (for example: icons and the Android shell in parallel, the APK build after both, QA last); without explicit order a default applies (architecture and database first, code and UI in parallel, QA last). Independent tickets of a project run at the same time, up to "Parallel tickets per project" (default 2). The board shows what a ticket waits for, and dependencies can be edited in the ticket drawer. A merge conflict between parallel tickets gets one automatic resolution attempt by the agent before it waits for you in Review.

### Fixed

- Claude Code runs could stop at the Claude in Chrome dialog ("Claude in Chrome extension detected — use my browser?"), shown when the signed-in account has the extension on another computer. Runs now start with `--no-chrome` and the dialog is pre-answered; an answer you already gave is kept.
- Antigravity's "Individual quota reached … Resets in 31h43m" (RESOURCE_EXHAUSTED / 429) failed the run instead of waiting for the reset; quota and rate-limit errors of every CLI (429, RESOURCE_EXHAUSTED, "quota exceeded") are now recognised, billing errors are not.
- Gemini CLI, Codex, Copilot and Aider runs resumed after a limit started over without context; they now get the task, the last message and the worktree state.
- Scheduled (cron) jobs were skipped while any provider was out of quota; they now start, and only a job whose own provider is out of quota waits queued for it.
- Claude Code's spend-limit messages ("You've hit your monthly spend limit") and the end of its own usage-limit wait are recognised as limits, so the run waits for the reset or hands off like any other limit.
- A running factory chain stopped when core restarted; it now continues after the restart without clicking Run pipeline.
- A failed ticket run stopped the factory chain; the other ready tickets now go on. When two ticket runs fail in a row, or a run fails before it gets to work, the chain pauses with a note on the run saying why.
- Runs already waiting for a quota reset stayed waiting after the in-flight policy was switched to "Hand off to the next route" or after a fallback route's lane reopened; they now hand off to the next open route (at most 3 handoffs per ticket attempt).
- Limit notifications and the quota panel could show the agent's earlier output instead of the limit; they now show only the limit sentence up to its reset time, without the CLI's raw error dump (for example "error: Individual quota reached. … Resets in 31h43m5s.").
- Settings and "Continue with…" offered "API key" routes when the key only came from core's environment; the server refuses those routes, so they are no longer offered and the sign-in route is suggested instead.
- "Hand off" on a run that is waiting for you ends its live session; it now asks for a second click first.
- The ticket drawer shows the whole handoff chain of a run (oldest first, with links) instead of only the run it continued.
- A ticket still waiting for its dependencies that was dropped on In progress moved there without a run; it now stays in Ready and opens its drawer with "Start anyway".
- A ticket a gate left in Review for you (secret guard, slop or critic check, failed build gate, failed merge) could be merged by a later dispatch; it now stays in Review.
- A ticket that finished while the factory chain was off (started on its own or by hand) did not start the tickets waiting for it; they now start.
- A deleted ticket's key was given to the next new ticket of the project, so its old runs showed under the new ticket; ticket keys are no longer reused.

### Upgrading

- Migration 0013 runs on start (a database backup is taken first).
- Persona settings become one-step chains. A persona whose provider had an API key saved keeps using that key (route "API key"); put a "Sign-in" route first if you want the subscription used first.
- "Auto-downgrade Claude" is gone: Fable and Opus personas no longer step down to Sonnet at 80 % Claude usage. If it was on, Sonnet becomes the persona's second route, which is only used when a policy is set to "Start on the next route" / "Hand off to the next route"; with the default policies the persona waits for Claude's reset instead.
- Antigravity runs no longer receive the Gemini API key; they use the Antigravity sign-in.
- Antigravity's "Use AI credits" is now set by Emberline for each run: off for "Sign-in" routes, on for "AI credits" routes. A value switched by hand in agy is overwritten by the next run; add an "AI credits" route to the chain instead.
- Both policies default to "wait": work whose provider is out of quota waits for that provider's reset while the other providers keep working.
- Migration 0014 adds ticket dependencies. Factory projects now run up to 2 tickets at once; set Parallel tickets per project to 1 for the previous one-at-a-time behaviour. Existing tickets have no dependencies.
- Moving a ticket to Done by hand only starts the tickets that were waiting for it (or continues a factory chain that is already running); other ready tickets are not started by it.
- A ticket waiting for a provider's quota holds one of its project's parallel ticket slots unless the persona has a fallback route and a policy is set to use it.
- Factory chains are remembered across restarts. 0.1.3 kept them in memory only, so the first 0.2.0 start resumes every project that has factory tickets waiting (a "[Factory]" ticket and a ticket that is ready to start), as long as Auto-Pickup Ready Queue is on.
- A ticket started by hand no longer starts the rest of the queue when it finishes; only the tickets that depend on it start.

## [0.1.3] - 2026-10-16

### Added

- Update tracking (Settings → Updates): checks GitHub for a newer Emberline release, npm and PyPI for the installed agent CLIs, and npm for the MCP servers run through npx. Checks run every 12 hours (can be turned off; then nothing is sent) and on demand. A newer Emberline shows its release notes and the upgrade commands; CLIs update with one click, and an npx MCP server's cached copy can be dropped so its next start fetches the latest version. A dot next to the version in the sidebar shows when updates are available. An optional GitHub token (only sent to api.github.com) is needed while the repository is private.

### Fixed

- Claude Code's "Try the new fullscreen renderer?" dialog could appear in the middle of a run; accepting it relaunched Claude Code and dropped the turn in progress. Runs now pin the classic renderer (which also suppresses the offer), hide spinner tips and disable the feedback survey, so nothing in the terminal waits for an answer the agent cannot give.
- A run whose Claude Code session restarted (`resume`) or was cleared showed as working while the agent sat at an empty prompt; it now shows as waiting for you.
- Claude Code runs pre-answer every other dialog that could wait in the terminal: the bypass-mode warning (whose default is "exit"), approval of a project's `.mcp.json` servers, the "use this API key?" question for a key set in Settings (default "No"), the onboarding screen of API-key-only installs, effort and auto-mode nudges, resume screens, LSP plugin offers and the cost-threshold acknowledgement.
- Starting a Claude run without a Claude login or API key fails at once with instructions instead of waiting at Claude Code's sign-in screen. Login detection no longer mistakes a leftover `~/.claude.json` for a login.
- Codex: auto mode used the removed `--full-auto` flag and failed at once; Codex's own sandbox cannot run in the runner, so runs now use the container as the sandbox. Update offers are off, an OpenAI key from Settings reaches `codex exec`, and the interactive UI no longer asks to trust the repository.
- Gemini CLI refused to run in run worktrees ("not running in a trusted directory", exit 55) and silently dropped `--yolo`. Accept-edits now maps to `--approval-mode auto_edit`; update offers are off and an API key skips the auth picker.
- GitHub Copilot CLI: unattended runs may use their tools without asking, `/workspaces` is a trusted folder, auto-update is off.
- Antigravity: interactive sessions asked "Do you trust the contents of this project?" for every run worktree; the worktree is now trusted before the session starts.
- Aider could not be installed (it does not support Python 3.14; it now gets its own Python 3.12), stopped at first-run questions, edited the project's `.gitignore`, and reported failed logins as success.

## [0.1.2] - 2026-10-16

### Fixed

- "Back" on a terminal page returns to the page that opened it (Settings, a board, Overview, Fleet) instead of always going to Overview; opened directly, it still goes to Overview. The board's back arrow works the same way.
- Settings tabs, Overview sections and the open ticket with its drawer tab are kept in the address (`?tab=`, `?section=`, `?ticket=&view=`), so coming back from a login or install terminal, a run's terminal or a reload restores them instead of resetting to the first tab.

## [0.1.1] - 2026-10-16

### Added

- Runs show their full final answer (Events, Run Inspector, Fleet), recovered from the transcript for runs recorded before this change.
- The terminal's last screen is kept when an agent session closes.
- "Build outputs" list the APKs, installers and firmware images a run produced, with their full paths (host path when known), in Review, the ticket drawer and Fleet; they can be downloaded.
- Finished runs stay in Fleet's Live view for 15 minutes with their final answer; they can be hidden.
- Roadmap milestones can be filtered by status (several at once, e.g. everything but Done) and category, and searched by item, ticket key or milestone; the choice is remembered per project.

### Fixed

- Event details are no longer cut at 500 characters; long ones collapse with "Show more".
- Stops made by the factory pipeline are recorded as system events with their reason, not as user stops.
- Roadmap items labelled both Idea and Planned as "TODO"; they now read Idea, To do, In progress and Done.

## [0.1.0] - 2026-10-15

First public preview.

### Agents and runs

- Runs the official agent CLIs in persistent terminals inside a separate `runner` container. Restarting or upgrading the web app never stops a running agent.
- Claude Code with hook-driven state (working, needs you, done), plus experimental support for Codex, Gemini CLI, Antigravity, GitHub Copilot CLI and Aider.
- Each run works in its own git worktree and branch.
- A usage-aware scheduler queues runs with a concurrency limit. When a provider's usage limit is hit, it reads the reset time, pauses dispatch and resumes the session automatically afterwards.
- Personas (architect, coder, DBA, QA, security) can be routed to different agents and models.

### Workflow

- A Kanban board per project; starting a ticket launches an agent and the card follows it.
- Review: a Monaco diff with inline line comments that go back to the agent, plus commit, push and pull requests (GitHub, GitLab, Gitea), and merging a finished run into the main workspace.
- Quality gates before merge:
  - build/lint/test;
  - a scan for leftover secrets and debug code;
  - an optional read-only review of the diff by a different provider.
- Fleet view of up to four agent terminals, a new-project wizard, a roadmap page, a code explorer, a live view of the agent's headless browser, checkpoints with rollback, scheduled jobs and notifications (ntfy, webhooks).

### Desktop, mobile and embedded projects

- The runner ships Xvfb, the GTK/webkit2gtk libraries for Tauri and Flutter Linux builds, and headless Chromium.
- Settings installs pinned SDKs into a persistent volume, already on the agents' PATH: PlatformIO, JDK 21 with the Android SDK, Flutter, and Espressif's ESP32 QEMU. Agents can also install them with `emberline-sdk`.
- The build gate checks every ecosystem in a project: npm, PlatformIO, Tauri, Cargo, Go, Flutter and Gradle. A missing toolchain fails the gate with the command that installs it.
- Optional USB serial passthrough (`compose.usb.yaml`) lets agents flash and monitor a real board.

### Operations and security

- Single admin account claimed with a one-time setup token. HTTP-only session cookies with CSRF checks. Secrets are write-only in the API.
- Core never runs workspace code; git, installs, builds and agents all run in the runner.
- Health checks, Prometheus metrics, online SQLite backups and automatic pre-migration snapshots.
- Images for `linux/amd64` on the GitHub Container Registry: `emberline-core` and `emberline-runner`. `deploy/compose.yaml` runs them from a single file.

[Unreleased]: https://github.com/biohazardious/emberline/compare/v0.29.0...HEAD
[0.29.0]: https://github.com/biohazardious/emberline/compare/v0.28.1...v0.29.0
[0.28.1]: https://github.com/biohazardious/emberline/compare/v0.28.0...v0.28.1
[0.28.0]: https://github.com/biohazardious/emberline/compare/v0.27.4...v0.28.0
[0.27.4]: https://github.com/biohazardious/emberline/compare/v0.27.3...v0.27.4
[0.27.3]: https://github.com/biohazardious/emberline/compare/v0.27.2...v0.27.3
[0.27.2]: https://github.com/biohazardious/emberline/compare/v0.27.1...v0.27.2
[0.27.1]: https://github.com/biohazardious/emberline/compare/v0.27.0...v0.27.1
[0.27.0]: https://github.com/biohazardious/emberline/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/biohazardious/emberline/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/biohazardious/emberline/compare/v0.24.2...v0.25.0
[0.24.2]: https://github.com/biohazardious/emberline/compare/v0.24.1...v0.24.2
[0.24.1]: https://github.com/biohazardious/emberline/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/biohazardious/emberline/compare/v0.23.1...v0.24.0
[0.23.1]: https://github.com/biohazardious/emberline/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/biohazardious/emberline/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/biohazardious/emberline/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/biohazardious/emberline/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/biohazardious/emberline/compare/v0.19.3...v0.20.0
[0.19.3]: https://github.com/biohazardious/emberline/compare/v0.19.2...v0.19.3
[0.19.2]: https://github.com/biohazardious/emberline/compare/v0.19.1...v0.19.2
[0.19.1]: https://github.com/biohazardious/emberline/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/biohazardious/emberline/compare/v0.18.1...v0.19.0
[0.18.1]: https://github.com/biohazardious/emberline/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/biohazardious/emberline/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/biohazardious/emberline/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/biohazardious/emberline/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/biohazardious/emberline/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/biohazardious/emberline/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/biohazardious/emberline/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/biohazardious/emberline/compare/v0.11.2...v0.12.0
[0.11.2]: https://github.com/biohazardious/emberline/compare/v0.11.1...v0.11.2
[0.11.1]: https://github.com/biohazardious/emberline/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/biohazardious/emberline/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/biohazardious/emberline/compare/v0.9.3...v0.10.0
[0.9.3]: https://github.com/biohazardious/emberline/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/biohazardious/emberline/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/biohazardious/emberline/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/biohazardious/emberline/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/biohazardious/emberline/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/biohazardious/emberline/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/biohazardious/emberline/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/biohazardious/emberline/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/biohazardious/emberline/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/biohazardious/emberline/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/biohazardious/emberline/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/biohazardious/emberline/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/biohazardious/emberline/compare/v0.3.6...v0.4.0
[0.3.6]: https://github.com/biohazardious/emberline/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/biohazardious/emberline/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/biohazardious/emberline/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/biohazardious/emberline/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/biohazardious/emberline/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/biohazardious/emberline/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/biohazardious/emberline/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/biohazardious/emberline/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/biohazardious/emberline/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/biohazardious/emberline/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/biohazardious/emberline/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/biohazardious/emberline/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/biohazardious/emberline/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/biohazardious/emberline/releases/tag/v0.1.0
