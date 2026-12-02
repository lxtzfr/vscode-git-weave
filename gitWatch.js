const vscode = require('vscode');
const path = require('path');
const { log } = require('./logger');
const { runGit, repoName } = require('./gitRepos');

// What vscode.git's state misses: a tag, a stash, a commit or checkout in another worktree, a fetch run in a
// terminal. Watched in the common git dir (shared by the worktrees). Never the index: our own reads (git status)
// rewrite it, which would reload forever.
const PATTERN = '{HEAD,packed-refs,refs/**,worktrees/*/HEAD}';

// Calls listener when the refs of an open repository change on disk; rewatched when repositories open or close.
function watchGitDirs(git, listener) {
  const watchers = new Map(); // common git dir -> FileSystemWatcher
  let generation = 0;

  async function sync() {
    const id = ++generation;
    const dirs = new Map();
    await Promise.all(
      git.repositories.map(async (repo) => {
        try {
          const dir = (await runGit(repo, ['rev-parse', '--git-common-dir'])).trim();
          dirs.set(path.resolve(repo.rootUri.fsPath, dir), repoName(repo));
        } catch (err) {
          log.warn(`[watch] ${repoName(repo)}: no git dir:`, err.message);
        }
      })
    );
    if (id !== generation) return; // a newer sync is running
    for (const [dir, watcher] of watchers) {
      if (dirs.has(dir)) continue;
      watcher.dispose();
      watchers.delete(dir);
    }
    for (const [dir, name] of dirs) {
      if (watchers.has(dir)) continue;
      log.info(`[watch] ${name}: ${dir}`);
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), PATTERN));
      const changed = (uri) => {
        log.info(`[watch] ${name}: ${path.relative(dir, uri.fsPath)} changed`);
        listener();
      };
      watcher.onDidChange(changed);
      watcher.onDidCreate(changed);
      watcher.onDidDelete(changed);
      watchers.set(dir, watcher);
    }
  }

  const disposables = [git.onDidOpenRepository(sync), git.onDidCloseRepository(sync)];
  sync();
  return new vscode.Disposable(() => {
    generation++;
    [...disposables, ...watchers.values()].forEach((d) => d.dispose());
  });
}

module.exports = { watchGitDirs };
