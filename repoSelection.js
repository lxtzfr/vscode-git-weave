const vscode = require('vscode');
const { log } = require('./logger');
const { repoName, sortedRepositories, onRepositoriesChange } = require('./gitRepos');
const { watchGitDirs } = require('./gitWatch');

// workspaceState keys: roots of the repositories checked in the sidebar's selector (never set: all of them), the
// branches checked there (branchKey, as media/refs.js) and whether that branch filter is on. None checked: none shown.
// Not 'gitWeave.repos': an empty list there meant all of them.
const REPOS_KEY = 'gitWeave.checkedRepos';
const BRANCHES_KEY = 'gitWeave.branches';
const BRANCH_FILTER_KEY = 'gitWeave.branchFilter';
const branchKey = (root, fullName) => `${root}\n${fullName}`;
// Repository state and the refs watcher fire in bursts (every file save, a fetch): coalesce into one reload.
const RELOAD_DELAY_MS = 300;

// The repositories the sidebar and the graph show together (WebStorm's multi-root log): checked in the
// sidebar (not Source Control's selection: the git API cannot set it). The branches the graph draws: every one, or
// with the branch filter on those checked.
// onDidChange: a new selection, or any repository changed.
class RepoSelection {
  constructor(context, git) {
    this.context = context;
    this.git = git;
    this.emitter = new vscode.EventEmitter();
    this.onDidChange = this.emitter.event;
    let timer;
    const reload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.emitter.fire(), RELOAD_DELAY_MS);
    };
    this.disposables = [
      this.emitter,
      onRepositoriesChange(git, reload),
      watchGitDirs(git, reload),
      // Back from a terminal or another app: whatever no event reported (another worktree's changes) is caught up.
      vscode.window.onDidChangeWindowState((state) => state.focused && reload()),
      { dispose: () => clearTimeout(timer) },
    ];
  }

  // Checked repositories, in the selector's order; none checked: none.
  repos() {
    const roots = this.checkedRoots();
    return sortedRepositories(this.git).filter((r) => roots.includes(r.rootUri.fsPath));
  }

  checkedRoots() {
    return this.context.workspaceState.get(REPOS_KEY) || this.git.repositories.map((r) => r.rootUri.fsPath);
  }

  // Full names (refs/heads/x, refs/remotes/origin/x) of a repository's branches to draw, none checked none drawn;
  // undefined while the filter is off: all of them (the checked ones kept for the next time it is on).
  branchesOf(repo) {
    if (!this.branchFilterOn()) return undefined;
    const prefix = branchKey(repo.rootUri.fsPath, '');
    return this.checkedBranches().filter((k) => k.startsWith(prefix)).map((k) => k.substring(prefix.length));
  }

  checkedBranches() {
    return this.context.workspaceState.get(BRANCHES_KEY) || [];
  }

  branchFilterOn() {
    return !!this.context.workspaceState.get(BRANCH_FILTER_KEY);
  }

  async setBranches(keys, on) {
    log.info(`[repos] branch filter ${on ? 'on' : 'off'}, checked: ${keys.length ? keys.map((k) => k.split('\n')[1]).join(', ') : 'none'}`);
    await this.context.workspaceState.update(BRANCHES_KEY, keys);
    await this.context.workspaceState.update(BRANCH_FILTER_KEY, on);
    this.emitter.fire();
  }

  // Color index of a repository (dom.js repoColor): its rank among all of them, so it keeps its color
  // in the graph and the sidebar whatever is checked.
  colorOf(repo) {
    return sortedRepositories(this.git).findIndex((r) => r.rootUri.fsPath === repo.rootUri.fsPath);
  }

  byRoot(root) {
    return this.git.repositories.find((r) => r.rootUri.fsPath === root);
  }

  // A menu context's repository: the row's own (ctx.root), else the only selected one, else asked.
  async pick(ctx) {
    const own = ctx && ctx.root && this.byRoot(ctx.root);
    if (own) return own;
    const repos = this.repos();
    if (repos.length <= 1) return repos[0];
    const item = await vscode.window.showQuickPick(
      repos.map((repo) => ({ label: repoName(repo), description: repo.rootUri.fsPath, repo })),
      { placeHolder: 'Repository' }
    );
    return item && item.repo;
  }

  async set(roots) {
    const known = roots.filter((root) => this.byRoot(root));
    log.info(`[repos] checked: ${known.length ? known.map((root) => repoName(this.byRoot(root))).join(', ') : 'none'}`);
    await this.context.workspaceState.update(REPOS_KEY, known);
    this.emitter.fire();
  }

  // Changes git does not report through the repository state (a dropped stash, a deleted tag).
  refresh() {
    this.emitter.fire();
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}

module.exports = { RepoSelection };
