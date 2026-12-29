import { BUILDS_DIR } from '../outputs/find.js';

/**
 * Which technology fits the system a finished program has to run on. The runner is a Linux container,
 * so some stacks build there and never become a program for that system: Python packed on Linux makes
 * no `.exe`. The assistant names the stack of a new project and agents choose one by themselves, so
 * both are told. What builds and what does not was tried on Linux, not taken from a list.
 */
const BUILDS_HERE = `- For Windows, take C# on .NET with WPF or Windows Forms by default, also for tools that reach deep into Windows, such as screen sharing, remote control, a tray icon or a service. Go without cgo suits command-line tools, services and small programs. Electron suits an app that is mostly a web page; it comes as a zip, because its installer needs Wine.
- No program for Windows can be built here with Python (PyInstaller packs only for the system it runs on), Tauri or other Rust apps, Flutter, WinUI, or Go with cgo.
- For Windows and Linux with one interface, take Avalonia on .NET, or Electron.
- Apps for iPhone and signed apps for macOS need a Mac: say so before anything is built for them.
- For a web app, a server or a script none of this matters.`;

/**
 * Every tool builds to a folder of its own, and only the agent knows which file is the finished one.
 * Emberline also finds most builds by itself (outputs/find.ts); the folder makes sure of it.
 */
const FINISHED_FILES = `When your work ends in a file that a person installs, runs or flashes, copy it to \`${BUILDS_DIR}/\` in the root of the repository, in every project and language; Emberline offers what lies there for download. Leave the build itself where its tool puts it, such as \`bin/\`, \`target/release/\`, \`src/build/\` or \`app/build/outputs/apk/\`, and copy only the finished files: no libraries, test programs or other steps of the build. Name each one after the program and its system, such as \`app-linux-amd64\` and \`app-windows-amd64.exe\`; what needs several files to run goes there as one \`.zip\` or \`.tar.gz\`. Build again and replace the copy after your last change. Never commit that folder. A website, a server or a library that nobody downloads needs none of this.`;

/** For the assistant, which names the stack in the first task of a new project. */
export const TARGET_SYSTEM_RULES = `Where a program has to run decides what it is written in. Agents build in a Linux container, without Windows, macOS or Wine. When the person names no language, choose one that ends in a program that opens on the system they need:
${BUILDS_HERE}
Name in "body" the system it is for, the technology, and the finished file the person gets, such as an .exe that needs nothing installed, and in "reply" the technology with the reason in half a sentence. When the person asks for one that cannot be built here for that system, say so and what would work instead, and propose nothing before they choose.`;

/** For every agent at a fresh start, whichever CLI it is. */
export const TARGET_SYSTEM_PROMPT = `Before you choose a language or framework, settle on which system the finished program has to run. You build in a Linux container, without Windows, macOS or Wine:
${BUILDS_HERE}
A stack the task or the project already names stays; when it cannot be built here for that system, say so first in your summary instead of handing over something that does not open there. For a Windows program on .NET, run \`emberline-sdk install dotnet\` if \`dotnet\` is missing, set \`EnableWindowsTargeting\` to true in \`Directory.Build.props\`, keep the logic in a library without Windows parts so that its tests run here, and build the program with \`dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true\`. For Go, use \`GOOS=windows CGO_ENABLED=0 go build\`, and use it for the build check in \`.emberline/worktree.yml\` too. A Windows program cannot be started here, so say in your summary what the person should try on Windows.

${FINISHED_FILES}`;
