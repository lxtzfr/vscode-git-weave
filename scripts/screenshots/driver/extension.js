// Loaded next to Git Weave by scripts/screenshots.sh only (GIT_WEAVE_SHOTS set): lays out the window, plays the
// scenes, captures each through window.ps1, then quits VS Code. Does nothing in a normal window.
const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');

const WIDTH = 1920;
const HEIGHT = 1150;
const OVERVIEW = { commitY: 873, fileX: 1650, fileY: 708 }; // the graph in the lower group: 531px lower (probe run)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (command, ...args) => Promise.resolve(vscode.commands.executeCommand(command, ...args)).catch((err) => log(`${command} failed: ${err.message}`));
let out;
const log = (line) => out.appendLine(`[shots] ${line}`);

// The window belongs to VS Code's main process, the extension host's parent.
function win(action, args = {}) {
  const ps = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '..', 'window.ps1'), '-ProcessId', String(process.ppid), '-Action', action];
  for (const [k, v] of Object.entries(args)) ps.push(`-${k}`, String(v));
  return new Promise((resolve, reject) =>
    execFile('powershell.exe', ps, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      log(stdout.trim() || action);
      resolve();
    })
  );
}

const capture = (name, crop) => win('capture', { Out: path.join(process.env.GIT_WEAVE_SHOTS, `${name}.png`), ...(crop && { Crop: crop.join(',') }) });

async function clean() {
  await run('notifications.clearAll');
  await run('workbench.action.closePanel');
  await run('workbench.action.closeAuxiliaryBar');
  await sleep(500);
}

// Each scene: what to show, then its captures. Coordinates in pixels of the WIDTH x HEIGHT window (1920x1200 screen).
async function scenes() {
  await win('resize', { Width: WIDTH, Height: HEIGHT });
  await sleep(1500);
  await run('workbench.view.extension.gitWeave');
  await run('gitWeave.graph.open');
  await sleep(5000); // repositories discovered, graph and sidebar loaded
  await clean();

  // Several commits selected (click, shift+click): their files merged on the right.
  await win('click', { X: 700, Y: 287 }); // Bump dependencies
  await sleep(800);
  await win('click', { X: 700, Y: 369, Modifier: 'shift' }); // down to Update the README
  await sleep(2000);
  await clean();
  await capture('graph-selected');

  await run('workbench.action.closeSidebar');
  await sleep(1000);
  await capture('graph');
  await run('workbench.view.extension.gitWeave');

  // A file open above the graph (its group is locked), a commit selected, one of its files opened: its diff beside.
  await run('workbench.action.newGroupAbove');
  const file = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, 'weave-app', 'src', 'search.js');
  await vscode.window.showTextDocument(file, { viewColumn: vscode.ViewColumn.Active, preview: false });
  await sleep(1000);
  if (process.env.GIT_WEAVE_SHOTS_PROBE) return capture('probe');
  await win('click', { X: 700, Y: OVERVIEW.commitY }); // Dark palette
  await sleep(1500);
  await win('click', { X: OVERVIEW.fileX, Y: OVERVIEW.fileY }); // its file
  await sleep(2500);
  await clean();
  await capture('overview');
  await capture('sidebar', [0, 0, 560, HEIGHT]);

  await vscode.workspace.getConfiguration('workbench').update('colorTheme', 'Default Light Modern', vscode.ConfigurationTarget.Global);
  await sleep(2000);
  await clean();
  await capture('overview-light');
}

async function activate() {
  if (!process.env.GIT_WEAVE_SHOTS) return;
  out = vscode.window.createOutputChannel('Git Weave Shots');
  log(`to ${process.env.GIT_WEAVE_SHOTS}, main process ${process.ppid}`);
  try {
    await sleep(3000); // the workbench restored
    await scenes();
    log('done');
  } catch (err) {
    log(`failed: ${err.message}`);
  }
  await run('workbench.action.quit');
}

module.exports = { activate, deactivate() {} };
