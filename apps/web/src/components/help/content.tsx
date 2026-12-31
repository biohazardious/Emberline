import { isValidElement, type ReactNode } from 'react';
import type { ProjectPage } from '../../projectPaths';
import { settingsPath } from '../settings/sections';
import type { HelpTopicId } from './topics';
import { t, tc, tx } from '../../i18n';

/** Where a topic leads: an address, or a page of the project that is open. */
export type HelpLink = { label: string } & (
  { to: string } | { page: ProjectPage; query?: Record<string, string>; hash?: string }
);

export interface HelpSection {
  heading?: string;
  text?: readonly ReactNode[];
  /** What to do, in this order. */
  steps?: readonly ReactNode[];
  /** Names with what they mean. */
  terms?: readonly { name: string; text: ReactNode }[];
  /** Keys with what they do. */
  keys?: readonly { keys: readonly string[]; text: string }[];
}

export interface HelpContent {
  lead: string;
  sections: readonly HelpSection[];
  links?: readonly HelpLink[];
}

/** The name of a button, a page or a setting, as it stands on the screen. */
const b = <strong />;
const code = <code />;

export const HELP: Readonly<Record<HelpTopicId, HelpContent>> = {
  start: {
    lead: t('You say what should be done. An AI agent does it on your server, and you decide what stays.'),
    sections: [
      {
        heading: t('From a wish to finished work'),
        steps: [
          tx('Press <b>New task</b> and describe in a few sentences what you want.', { b }),
          t('An agent works on it in its own copy of the project. Your files stay as they are meanwhile.'),
          t('When it has a question, it asks. You answer on Home, also from your phone.'),
          t('Emberline builds and tests the result where the project has checks.'),
          tx(
            'You look at the changes and press <b>Merge</b>. Only then do they become part of your project.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('What you need once'),
        text: [
          tx(
            'An agent that is signed in, under <b>Settings</b>, <b>Agents</b>, and a project for it to work on.',
            {
              b,
            },
          ),
          t('You can close the browser at any time. Agents keep working on the server.'),
        ],
      },
      {
        heading: t('How to describe a task well'),
        text: [
          t(
            'Say what you want to see at the end, not how to program it. Name the page or the part it is about.',
          ),
          t(
            'Example: “On the order page, add a button that exports the list as a CSV file. It should keep the filter that is set.”',
          ),
          t('One wish per task is easier to check than five at once. Pictures and files can be attached.'),
        ],
      },
    ],
    links: [
      { label: t('Open introduction'), to: '/welcome' },
      { label: t('Set up an agent'), to: settingsPath('providers') },
    ],
  },
  words: {
    lead: t('The words you meet in Emberline, in plain language.'),
    sections: [
      {
        terms: [
          {
            name: t('Project'),
            text: t('One app or repository, with its files, tasks and settings.'),
          },
          {
            name: t('Group'),
            text: t('Several projects that belong together, such as an app and its server.'),
          },
          { name: t('Task'), text: t('One thing that should be done. It has a key such as SHOP-12.') },
          {
            name: t('Agent'),
            text: t(
              'The AI program that does the work, such as Claude Code or Codex. It uses your own account.',
            ),
          },
          {
            name: t('Model'),
            text: t('The AI behind an agent. Large ones think better, small ones are faster and use less.'),
          },
          {
            name: t('Persona'),
            text: t(
              'The part an agent plays, such as Coder, Architect or QA. It decides which agent and model a task gets.',
            ),
          },
          { name: tc('help', 'Run'), text: t('One try of an agent at a task. A task can have several.') },
          {
            name: t('Assistant'),
            text: t('The chat behind the round button. It turns your words into tasks and settings.'),
          },
          {
            name: t('Branch'),
            text: t(
              'A copy of the project beside the main one. Every run has its own, so nothing gets in the way.',
            ),
          },
          { name: t('main'), text: t('The real state of your project. What is merged is in it.') },
          { name: t('Merge'), text: t('To take the work of a run into the project.') },
          {
            name: tc('help', 'Commit'),
            text: t('A saved step in the history of the project, with a short description.'),
          },
          {
            name: t('Push'),
            text: t('To send the project to its Git server, such as GitHub. Merging alone does not do that.'),
          },
          {
            name: t('Checks'),
            text: t('What runs before a merge: build, tests, and a look for passwords and unfinished code.'),
          },
          {
            name: t('Token'),
            text: t('The unit AI use is counted in, about three quarters of an English word.'),
          },
          {
            name: t('Usage limit'),
            text: t('How much your subscription lets an agent do in a few hours or a week.'),
          },
        ],
      },
    ],
  },
  places: {
    lead: t(
      'Every page has one job. On a computer they are in the menu on the left, on a phone at the bottom.',
    ),
    sections: [
      {
        terms: [
          {
            name: t('Home'),
            text: t('What needs you, what is ready to review, and what is finished, in all projects.'),
          },
          {
            name: t('Running'),
            text: t('The agents that work right now, on a computer with their terminals.'),
          },
          { name: t('Projects'), text: t('All your projects, and the button to add one.') },
          {
            name: t('Settings'),
            text: t('What holds for all projects: agents, limits, notifications, backups.'),
          },
        ],
      },
      {
        heading: t('Inside a project'),
        terms: [
          { name: t('Tasks'), text: t('The board with all tasks, and the plan with milestones and ideas.') },
          {
            name: t('Code'),
            text: t('The files, a preview of the app, and a browser that you share with agents.'),
          },
          {
            name: t('Analysis'),
            text: t('Looks the whole project over for security holes, bugs and what could be better.'),
          },
          { name: 'Git', text: t('History, branches, pull and push, releases, and deploying.') },
          {
            name: t('Project settings'),
            text: t('What holds for this project only: its repository, checks and schedules.'),
          },
        ],
      },
      {
        heading: t('Find anything'),
        text: [
          tx(
            '<b>Search</b>, or <kbd>Ctrl K</kbd>, finds tasks, runs, answers of agents, settings and help.',
            {
              b,
              kbd: <kbd className="kbd" />,
            },
          ),
        ],
      },
    ],
  },
  home: {
    lead: t('Home shows what waits for you first. If it is empty, you have nothing to do.'),
    sections: [
      {
        heading: t('What the statuses mean'),
        terms: [
          {
            name: t('Needs you'),
            text: t(
              'The agent asked something, or could not go on. Answer it, or press the button beside it.',
            ),
          },
          { name: t('Ready to review'), text: t('The work is finished. Look at it and merge it.') },
          { name: t('Working'), text: t('An agent is on it. You have nothing to do.') },
          {
            name: t('Waiting'),
            text: t(
              'It goes on by itself. The row says what it waits for, such as a free place or a usage limit.',
            ),
          },
          { name: t('Done'), text: t('Merged, closed or stopped.') },
        ],
      },
      {
        text: [
          tx(
            '<b>Go through them</b> opens what waits for you one by one. After each answer the next one comes.',
            { b },
          ),
          tx('A question that can wait: press <b>Remind me later</b>.', { b }),
          tx(
            'Before you restart the server: <b>Finish this, then stop</b> on Running lets agents finish and starts nothing new.',
            {
              b,
            },
          ),
        ],
      },
    ],
    links: [{ label: t('Go to Home'), to: '/' }],
  },
  tasks: {
    lead: t('The board shows every task of a project, from left to right as it gets done.'),
    sections: [
      {
        heading: t('Starting a task'),
        steps: [
          tx('Press <b>New task</b>, or the key <kbd>N</kbd>.', { b, kbd: <kbd className="kbd" /> }),
          t('Write what should be done. The first line becomes the title.'),
          tx('Press <b>Start</b> to begin now, or <b>Save for later</b> to put it on the board.', { b }),
        ],
      },
      {
        heading: t('The columns'),
        terms: [
          { name: t('Backlog'), text: t('Ideas and work for later.') },
          {
            name: t('Ready'),
            text: t('Can be started. Agents may take it by themselves if you allow that.'),
          },
          { name: t('In progress'), text: t('An agent works on it. Dropping a task here starts one.') },
          { name: t('Review'), text: t('Finished, and waiting for your look.') },
          { name: t('Done'), text: t('Merged or closed.') },
        ],
      },
      {
        heading: t('Labels'),
        text: [
          tx(
            'Open a task and give it labels, such as "bug" or "later": in its details, or at the top of its page once an agent has worked on it. <b>Filter</b> on the board then shows only the tasks with one of them.',
            { b },
          ),
        ],
      },
      {
        heading: t('Larger plans'),
        text: [
          tx(
            'Under <b>Plan</b> an agent can write a plan with milestones or suggest ideas. You choose what becomes a task.',
            {
              b,
            },
          ),
          tx(
            'With <b>Plan this as several tasks first</b> in New task, one large wish is split into small tasks.',
            {
              b,
            },
          ),
          tx(
            'Issues from GitHub, GitLab or Gitea come in with <b>Import issues</b> in the menu of the board.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('When you are not sure which agent is better'),
        text: [
          tx('Open a task and choose <b>Let two agents try it</b>. You compare the results and keep one.', {
            b,
          }),
        ],
      },
    ],
    links: [
      { label: t('Open board'), page: 'tasks' },
      { label: t('Open plan'), page: 'tasks', query: { view: 'plan' } },
    ],
  },
  run: {
    lead: t('Every run has a page of its own. Looking at it never disturbs the agent.'),
    sections: [
      {
        terms: [
          { name: t('Activity'), text: t('What the agent did and said, as a readable story.') },
          { name: t('Changes'), text: t('Which files it changed, line by line.') },
          { name: t('Terminal'), text: t("The agent's own screen, for when you want to see everything.") },
        ],
      },
      {
        heading: t('Talking to the agent'),
        text: [
          t('When it asks something, choose one of its answers or write your own.'),
          t(
            'You can write at any time. A message during the work is read at the next step, or when it has finished.',
          ),
          tx(
            'Not what you meant? <b>Branch from here</b> in Activity starts a second try from that point, and the first one stays.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('Stopping it'),
        text: [
          tx(
            '<b>Stop run</b> is in the menu of the page. What the agent wrote so far is kept, and <b>Continue</b> goes on with it.',
            {
              b,
            },
          ),
        ],
      },
    ],
    links: [{ label: t('See running agents'), to: '/running' }],
  },
  review: {
    lead: t('Nothing you want to look at first gets into your project without your yes.'),
    sections: [
      {
        heading: t('Looking at finished work'),
        steps: [
          tx('Open the run from Home and go to <b>Changes</b>. Green lines are new, red ones are gone.', {
            b,
          }),
          tx('Try it: a preview, or the <b>Browser</b> on the Code page, shows the app.', { b }),
          tx('Good? Press <b>Merge</b>.', { b }),
          tx(
            'Not yet? Write a comment on a line and press <b>Request changes</b>, or just send a message. The agent goes on.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('Good to know'),
        text: [
          t(
            "You don't have to understand the code. Read the agent's summary, try the app, and ask the agent when something is unclear.",
          ),
          t('If a check failed, the page says which one. The agent has already tried to repair it once.'),
          tx(
            'When two tasks changed the same place, <b>Resolve and merge</b> lets an agent put both together.',
            { b },
          ),
        ],
      },
      {
        heading: t('Merged by mistake?'),
        text: [
          tx(
            'Open the run and choose <b>Undo merge</b> in its menu. You see beforehand what changes, and can bring it back later.',
            {
              b,
            },
          ),
        ],
      },
    ],
    links: [{ label: t('Go to Home'), to: '/' }],
  },
  assistant: {
    lead: t('The round button opens a chat. Say what you want in your own words, in your own language.'),
    sections: [
      {
        heading: t('What you can say'),
        text: [
          t('“I need a small website for my bakery.” It proposes a new project with its first tasks.'),
          t('“Add a dark theme, but show me before you merge.” It proposes a task that waits for you.'),
          t(
            '“Run the app so I can open it.” It starts the app and shows an address that opens on your phone too.',
          ),
          t('“Merge the finished task and push it.” It does the steps itself, one after the other.'),
          t('“What should I do next?” It names what waits for you.'),
          t('“No messages at night.” It proposes the setting.'),
          t('“Put the shop and its API into a group.” Its projects then know of each other.'),
        ],
      },
      {
        heading: t('Several projects at once'),
        text: [
          t(
            'Choose a group at the top of the chat. One message then reaches all its projects, or only those it concerns, and every step says which project it is in.',
          ),
        ],
      },
      {
        heading: t('How much it asks'),
        text: [
          t('The button under the message box says how far it goes without you:'),
          tx(
            '<b>Plan</b>: it shows a card with what it would do, and nothing happens before your yes. Change what you like, then press <b>Start</b>, <b>Apply</b> or <b>Do it</b>. This is how it begins.',
            { b },
          ),
          tx(
            '<b>Half auto</b>: it works right away, also when it merges or pushes. It still asks before it deletes something or changes the live site.',
            { b },
          ),
          tx(
            '<b>Full auto</b>: it asks nothing, also not before it deletes or deploys. Only you can turn it on.',
            { b },
          ),
        ],
      },
      {
        heading: t('What it does and what it leaves alone'),
        text: [
          t('It follows the work and writes when something needs you or is done.'),
          t(
            'It looks into files, tasks and Git by itself before it answers, but never into files that hold passwords or keys.',
          ),
          t('It never asks for passwords in the chat. The card has a field of its own for them.'),
        ],
      },
      {
        heading: t('Copy, search, go back'),
        text: [
          t('Under each message is a button that copies it. The magnifier at the top searches the chat.'),
          t(
            'The arrow under one of your messages goes back to it, so you can say it differently. What was started since then stays as it is; the window that opens says what.',
          ),
        ],
      },
      {
        text: [
          t(
            'The button can be dragged to another edge. Which AI answers, and how much it may use a day, is in Settings.',
          ),
        ],
      },
    ],
    links: [{ label: t('Assistant settings'), to: settingsPath('assistant') }],
  },
  code: {
    lead: t('Look into the project, change something yourself, or see the app run.'),
    sections: [
      {
        terms: [
          {
            name: t('Files'),
            text: t('All files, to read and edit. A deleted file can be brought back with Undo.'),
          },
          { name: t('Preview'), text: t('Starts the app, so that you can open it beside the page.') },
          {
            name: t('Browser'),
            text: t(
              'A browser on the server that you and the agents share. You can watch an agent click, and take over.',
            ),
          },
          {
            name: t('Builds'),
            text: t('Programs, installers and other files that a build made, to download.'),
          },
          {
            name: t('Worktrees'),
            text: t('The copies that agents work in. Emberline cleans up finished ones.'),
          },
          { name: t('Shells'), text: t('A command line in the project, if you like to type commands.') },
        ],
      },
      {
        heading: t('Let an agent test the app'),
        text: [
          tx(
            'In <b>Browser</b>, <b>Run QA check</b> starts an agent that uses the app like a person and reports what is wrong.',
            {
              b,
            },
          ),
          tx('With <b>Select element</b> you point at a part of the page and say what should change there.', {
            b,
          }),
        ],
      },
    ],
    links: [
      { label: t('Open files'), page: 'code' },
      { label: t('Open browser'), page: 'code', query: { view: 'browser' } },
    ],
  },
  analysis: {
    lead: t(
      'An analysis looks your whole project over and puts everything it finds in one report. It changes nothing.',
    ),
    sections: [
      {
        heading: t('What it can look for'),
        terms: [
          {
            name: t('Quick scans'),
            text: t(
              'Programs that look for vulnerable packages, leaked keys and risky code. They use no AI and no tokens. The first scan takes longer, because Emberline downloads them.',
            ),
          },
          {
            name: t('Deep analysis'),
            text: t(
              'An agent reads the project and looks for security holes, bugs, confusing pages, slow places and ideas. This uses tokens.',
            ),
          },
        ],
      },
      {
        heading: t('What to do with the report'),
        steps: [
          t('Begin with what is urgent. Press a finding to see why it matters and where it is.'),
          tx(
            '<b>Start</b> makes a task of it, and an agent begins to fix it. With <b>Select</b> you start several together: as many work at a time as the project allows, the others in turn.',
            { b },
          ),
          t('Before an analysis you can choose what agents start on by themselves once it is done.'),
          tx(
            'Warnings of the scans that cannot do harm in your project stand under <b>False alarms</b> at the end, with the reason. You can move a finding there or back, and the next analysis remembers it.',
            { b },
          ),
          tx('<b>Hide</b> what does not matter to you. The next analysis remembers it.', { b }),
          t('Run it again later: the report then says what is gone.'),
        ],
      },
      {
        heading: t('When a key was found'),
        text: [
          t(
            'Deleting it from the code is not enough, because it stays in the history. Get a new key from the service and switch the old one off.',
          ),
        ],
      },
    ],
    links: [{ label: t('Open analysis'), page: 'analysis' }],
  },
  git: {
    lead: t("Git keeps the history of your project. For daily work you don't need this page."),
    sections: [
      {
        heading: t('What it is good for'),
        text: [
          tx(
            '<b>Commits</b> shows what was changed when, and by which task. From there you can also roll back.',
            {
              b,
            },
          ),
          tx(
            '<b>Pull</b> brings in what others changed on the Git server. With <b>Auto-pull</b> that happens by itself.',
            {
              b,
            },
          ),
          tx('<b>Release</b> gives the present state a version number, writes notes and publishes it.', {
            b,
          }),
        ],
      },
      {
        heading: t('Connecting GitHub or another server'),
        steps: [
          tx('Add your account under <b>Settings</b>, <b>Git accounts</b>.', { b }),
          tx('Open <b>Project settings</b>, <b>Repository</b>, and connect a repository or create one.', {
            b,
          }),
          t('Choose there whether every merge is pushed by itself.'),
        ],
      },
    ],
    links: [
      { label: t('Open Git page'), page: 'git' },
      { label: t('Git accounts'), to: settingsPath('git') },
    ],
  },
  agents: {
    lead: t('Emberline has no AI of its own. It runs the agents you have an account, a key or a server for.'),
    sections: [
      {
        heading: t('Signing in an agent'),
        steps: [
          tx('Open <b>Settings</b>, <b>Agents</b>, and press <b>Install</b> if it is not there yet.', { b }),
          tx('Press <b>Sign in</b>. A terminal opens and shows a link.', { b }),
          t('Open the link, allow the access, and paste the code back into the terminal if it asks for one.'),
          tx('Press <b>Back</b>. The agent is now marked as ready.', { b }),
        ],
      },
      {
        heading: t('With an API key instead'),
        text: [t('Open the details of the agent and save the key there. A key is billed by use.')],
      },
      {
        heading: t('Models on your own computer'),
        text: [
          tx(
            'Ollama, LM Studio, llama.cpp and vLLM work too. Add the address under <b>Settings</b>, <b>Local models</b>, and press <b>Check</b> on a model.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('Who does what'),
        text: [
          tx(
            'Under <b>Agent per persona</b> you choose who plans, codes and tests, and who takes over when one fails.',
            {
              b,
            },
          ),
        ],
      },
    ],
    links: [
      { label: t('Agents'), to: settingsPath('providers') },
      { label: t('Local models'), to: settingsPath('local-models') },
      { label: t('Agent per persona'), to: settingsPath('routing') },
    ],
  },
  limits: {
    lead: t(
      'Subscriptions let an agent do only so much in a few hours. Emberline waits and goes on by itself.',
    ),
    sections: [
      {
        heading: t('When a limit is reached'),
        text: [
          t("The run shows Waiting and the time it continues. You don't have to do anything."),
          tx('If you would rather have another agent take over, choose that under <b>Usage limits</b>.', {
            b,
          }),
        ],
      },
      {
        heading: t('Using less'),
        text: [
          t('Small, clear tasks use less than one large, vague one.'),
          t('Let fewer tasks run at the same time, or give simple work to a smaller model.'),
          tx(
            'In <b>Project settings</b>, <b>Agents</b>, a <b>Token limit</b> pauses a task and asks before it goes on.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('Work on API keys'),
        text: [
          tx(
            'Work on an API key is billed for each token. Under <b>Usage limits</b> you see about what this month cost, and can set a limit. At the limit that work waits until the next month or until you raise it. Everything else goes on.',
            { b },
          ),
        ],
      },
      {
        text: [tx('How much was used is on Home under <b>Usage</b>, and on each task.', { b })],
      },
    ],
    links: [{ label: t('Usage limits'), to: settingsPath('quota') }],
  },
  automatic: {
    lead: t('You choose how much Emberline does without asking.'),
    sections: [
      {
        terms: [
          {
            name: t('Merge when checks pass'),
            text: t(
              'Work the assistant, a plan or the board started is merged once its checks pass. A task you started yourself still waits for you.',
            ),
          },
          {
            name: t('Start ready tasks automatically'),
            text: t('Agents take the next task in Ready as soon as there is room.'),
          },
          {
            name: t('Schedules'),
            text: t('A task that starts at fixed times, such as every Monday, under Project settings.'),
          },
          {
            name: t('Checks'),
            text: t(
              'What must pass before a merge. If one fails, the agent repairs it once, then it waits for you.',
            ),
          },
        ],
      },
      {
        heading: t('If you want to see everything first'),
        text: [
          tx(
            'Turn off <b>Merge when checks pass</b>. Agents still work, but nothing is merged before you say so.',
            {
              b,
            },
          ),
          t('Each project can differ from this, in its own settings.'),
        ],
      },
    ],
    links: [
      { label: t('Finished work'), to: settingsPath('autopilot') },
      { label: t('Checks and limits'), to: settingsPath('checks') },
      { label: t('Project settings'), page: 'settings' },
    ],
  },
  phone: {
    lead: t(
      'Start tasks, answer questions and merge from your phone, and get told when something needs you.',
    ),
    sections: [
      {
        heading: t('Like an app'),
        text: [
          tx(
            "Open Emberline in the phone's browser and choose <b>Install app</b> or <b>Add to Home Screen</b> in its menu.",
            {
              b,
            },
          ),
          t('Browsers offer that only when the address begins with https.'),
        ],
      },
      {
        heading: t('Getting messages'),
        text: [
          tx('With https: turn on <b>Notify this browser</b> under Notifications, on each device.', { b }),
          tx(
            'Without https: install the free app <b>ntfy</b> on your phone and enter your topic on the same page.',
            {
              b,
            },
          ),
          tx(
            'With <b>Quiet hours</b> your nights stay silent. What still matters comes in one message afterwards.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('Away from home'),
        text: [
          t(
            "Use a VPN such as Tailscale or WireGuard. Don't open Emberline to the internet without protection.",
          ),
        ],
      },
    ],
    links: [{ label: t('Notifications'), to: settingsPath('notifications') }],
  },
  deploy: {
    lead: t('Emberline can put your project on your own server and start it there.'),
    sections: [
      {
        steps: [
          tx(
            'Add the server under <b>Settings</b>, <b>Servers</b>. Emberline shows one line to copy to it.',
            { b },
          ),
          tx('Press <b>Check</b>. It says what is missing.', { b }),
          tx(
            "On the project's Git page, open <b>Deploy</b> and choose the server, a folder and the command that starts the app.",
            {
              b,
            },
          ),
          tx('Press <b>Deploy</b>, or tell the assistant.', { b }),
        ],
      },
      {
        text: [
          t('If the new version does not start, the one before comes back by itself.'),
          t('The assistant always asks again before the server changes.'),
        ],
      },
    ],
    links: [
      { label: t('Servers'), to: settingsPath('servers') },
      { label: t('Open Deploy'), page: 'git', hash: 'deploy' },
    ],
  },
  safety: {
    lead: t('Emberline can change code and use your accounts. Treat it like the key to your server.'),
    sections: [
      {
        heading: t('Protect it'),
        text: [
          t('Keep it in your own network or behind a VPN, and choose a strong password.'),
          t(
            "Agents share one work area and can see each other's projects. Don't add a project you don't trust beside your own.",
          ),
          t(
            'Previews have no password at first. Anyone in your network can open them while they run. You can set one under Settings, General.',
          ),
        ],
      },
      {
        heading: t('Backups'),
        text: [
          tx('Turn on <b>Back up automatically</b>. It keeps tasks, runs and settings.', { b }),
          t(
            'Your code is not in it. Push it to a Git server, or choose a second place, which gets the code too.',
          ),
        ],
      },
      {
        heading: t('Forgot your password?'),
        text: [
          tx(
            'Someone with access to the server can reset it. On the sign-in page, <b>Forgot your password?</b> shows the command. Projects and tasks stay.',
            {
              b,
            },
          ),
        ],
      },
    ],
    links: [
      { label: t('Backups'), to: settingsPath('backups') },
      { label: t('Password and updates'), to: settingsPath('general') },
    ],
  },
  problems: {
    lead: t('Most problems name their own solution: look for the button beside the message.'),
    sections: [
      {
        heading: t('A task does not start'),
        text: [
          tx(
            'Its row says what it waits for. If all places are taken, raise <b>Tasks at the same time</b> under Usage limits, or stop a run.',
            {
              b,
            },
          ),
          tx(
            'If someone pressed <b>Finish this, then stop</b>, nothing new starts until you press <b>Start tasks again</b>.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t('The agent is signed out'),
        text: [tx('Press <b>Sign in again</b> on the run. Work that was cut off goes on afterwards.', { b })],
      },
      {
        heading: t('An agent runs in circles'),
        text: [
          t(
            'Send it a message that says what is wrong, as you would tell a person. If that does not help, stop it and start again with a clearer task.',
          ),
          tx('<b>Hand off to another agent</b> lets someone else go on with what is there.', { b }),
        ],
      },
      {
        heading: t('Checks fail again and again'),
        text: [
          t('Open the run and read what failed. Ask the agent to explain it, or to repair it.'),
          tx(
            'If the check itself is wrong, change the commands under <b>Project settings</b>, <b>Checks</b>.',
            { b },
          ),
        ],
      },
      {
        heading: t('The result is wrong'),
        text: [
          tx(
            'Not merged yet: request changes, or <b>Close without merging</b>. Already merged: <b>Undo merge</b>.',
            {
              b,
            },
          ),
        ],
      },
      {
        heading: t("It can't be opened from another device"),
        text: [
          tx(
            'A new install answers only on its own machine. Set <code>EMBERLINE_BIND</code> in the file <code>.env</code> to the address of the server in your network, and start it again.',
            {
              code,
            },
          ),
        ],
      },
    ],
    links: [
      { label: t('Go to Home'), to: '/' },
      { label: t('Usage limits'), to: settingsPath('quota') },
    ],
  },
  keys: {
    lead: t('On a computer these keys save you some clicks. They rest while you type.'),
    sections: [
      {
        heading: t('Everywhere'),
        keys: [
          { keys: ['Ctrl', 'K'], text: t('Search') },
          { keys: ['N'], text: t('New task') },
          { keys: ['Alt', 'N'], text: t('Open what has needed you longest') },
          { keys: ['Esc'], text: t('Close what is open') },
        ],
      },
      {
        heading: t('On Home'),
        keys: [
          { keys: ['J'], text: t('Next run') },
          { keys: ['K'], text: t('Previous run') },
          { keys: ['1', '…', '9'], text: t('Choose an answer; Enter sends it') },
        ],
      },
      {
        heading: t('In the files on Code'),
        keys: [
          { keys: ['Ctrl', 'P'], text: t('Find a file') },
          { keys: ['F2'], text: t('Rename') },
          { keys: ['Delete'], text: t('Delete') },
          { keys: ['Space'], text: t('Select a file') },
        ],
      },
    ],
  },
};

/** The words of a node, for search. */
function words(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(words).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return words(node.props.children);
  return '';
}

/** All a topic says, for search. */
export function helpText(id: HelpTopicId): string {
  const { lead, sections } = HELP[id];
  return [
    lead,
    ...sections.flatMap((s) => [
      s.heading ?? '',
      ...(s.text ?? []).map(words),
      ...(s.steps ?? []).map(words),
      ...(s.terms ?? []).map((term) => `${term.name} ${words(term.text)}`),
      ...(s.keys ?? []).map((key) => `${key.keys.join(' ')} ${key.text}`),
    ]),
  ].join(' ');
}
