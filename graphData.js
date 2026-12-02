const { runGit } = require('./gitRepos');
const { log } = require('./logger');
const { layoutGraph } = require('./graphLayout');
const { loadWorktrees, samePath } = require('./worktrees');

const FIELD = '\x1f';
const RECORD = '\x1e';
const WIP = '*';

// Branches, remotes, tags and HEAD, not --all: it would pull in refs/stash and its index commits. The other
// worktrees' HEADs too: a detached slot's commits are on no branch.
const LOG_REFS = ['--branches', '--remotes', '--tags', 'HEAD'];
const logRevs = (others) => [...LOG_REFS, ...others.map((wt) => wt.commit)];

// The branches checked in the sidebar that still exist (a deleted one would fail git log).
async function existingRefs(repo, refs) {
  if (!refs.length) return [];
  return (await runGit(repo, ['for-each-ref', '--format=%(refname)', ...refs])).split('\n').filter(Boolean);
}

// What git log walks: every ref (branches undefined: no filter), else the checked branches only, with the worktrees
// on one of them; none checked: nothing.
async function graphRevs(repo, others, branches) {
  if (!branches) return { revs: logRevs(others), others };
  const refs = await existingRefs(repo, branches);
  const shown = others.filter((wt) => wt.branch && refs.includes(`refs/heads/${wt.branch}`));
  return { revs: [...refs, ...shown.map((wt) => wt.commit)], others: shown, filtered: true };
}

// The repository's other worktrees with a commit (worktrees.js), their changes included. Not those shown as a
// repository of their own (roots): their WIP row is that repository's.
async function otherWorktrees(repo, roots = []) {
  return (await loadWorktrees(repo)).filter((wt) => !wt.current && wt.commit && wt.state !== 'missing' && !roots.some((r) => samePath(r, wt.path)));
}

async function loadCommits(repo, limit, revs) {
  if (!revs.length) return { commits: [], hasMore: false }; // git log without a rev would walk HEAD
  const format = `${RECORD}%H${FIELD}%P${FIELD}%an${FIELD}%ae${FIELD}%at${FIELD}%D${FIELD}%s`;
  const out = await runGit(repo, ['log', ...revs, '--date-order', `-n${limit + 1}`, `--format=${format}`]);
  const commits = out
    .split(RECORD)
    .filter((r) => r.trim())
    .map((record) => {
      const [hash, parents, author, email, time, refs, subject] = record.replace(/\n+$/, '').split(FIELD);
      return { hash, parents: parents ? parents.split(' ') : [], author, email, time: Number(time), refs, subject };
    });
  const hasMore = commits.length > limit;
  return { commits: commits.slice(0, limit), hasMore };
}

// "HEAD -> main, origin/main, origin/HEAD, tag: v1" -> pills, a local branch and its remote copies merged
// into one pill (GitKraken style): { name, kind: 'branch'|'tag', local, remotes: [remote], current }.
function parseRefs(decoration, remoteNames) {
  const pills = new Map();
  const branch = (name) => {
    if (!pills.has(name)) pills.set(name, { name, kind: 'branch', local: false, remotes: [], current: false });
    return pills.get(name);
  };
  for (let ref of decoration.split(', ').filter(Boolean)) {
    if (ref.startsWith('tag: ')) {
      const name = ref.substring(5);
      pills.set(`tag:${name}`, { name, kind: 'tag' });
      continue;
    }
    let current = false;
    if (ref.startsWith('HEAD -> ')) {
      ref = ref.substring(8);
      current = true;
    }
    if (ref === 'HEAD') continue; // detached: the HEAD row is marked apart
    const remote = remoteNames.find((r) => ref.startsWith(`${r}/`));
    if (remote) {
      const name = ref.substring(remote.length + 1);
      if (name !== 'HEAD') branch(name).remotes.push(remote);
    } else {
      Object.assign(branch(ref), { local: true, current });
    }
  }
  return [...pills.values()].sort((a, b) => Number(b.current || false) - Number(a.current || false));
}

// The default branch's first-parent chain (origin/HEAD's branch, local and remote; else main / master): the
// graph's trunk, on its own lane (graphLayout.js). Empty when there is no such branch.
async function trunkHashes(repo) {
  const originHead = (await runGit(repo, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']).catch(() => '')).trim();
  const name = originHead.replace(/^refs\/remotes\/origin\//, '');
  const patterns = name ? [`refs/heads/${name}`, originHead] : ['refs/heads/main', 'refs/heads/master', 'refs/remotes/origin/main', 'refs/remotes/origin/master'];
  const refs = (await runGit(repo, ['for-each-ref', '--format=%(refname)', ...patterns])).split('\n').filter(Boolean);
  if (!refs.length) return new Set();
  const ref = await trunkRef(repo, refs);
  return new Set((await runGit(repo, ['rev-list', '--first-parent', ref])).split('\n').filter(Boolean));
}

const isAncestor = (repo, a, b) => runGit(repo, ['merge-base', '--is-ancestor', a, b]).then(() => true, () => false);

// One chain only: copies that diverged (an amended or rebased local branch) would all take the trunk's lane, drawn
// as one line through both tips. The copy containing the others (local only ahead), else the remote one: the local
// commits then branch off it.
async function trunkRef(repo, refs) {
  for (const ref of refs) {
    const others = refs.filter((r) => r !== ref);
    if ((await Promise.all(others.map((o) => isAncestor(repo, o, ref)))).every(Boolean)) return ref;
  }
  const ref = refs.find((r) => r.startsWith('refs/remotes/')) || refs[0];
  log.info(`Graph: ${refs.join(', ')} diverged, trunk on ${ref}`);
  return ref;
}

// A WIP row shows its branch (where its changes will be committed; none when detached): the local branch's part of
// the pill moves up from its commit, its remote copies stay there, where they point.
function moveBranchPillsToWip(rows) {
  for (const wip of rows.filter((r) => r.wip && r.branch)) {
    const commit = rows.find((r) => !r.wip && r.hash === wip.parents[0]);
    const i = commit ? commit.refs.findIndex((p) => p.kind === 'branch' && p.local && p.name === wip.branch) : -1;
    wip.refs = [{ name: wip.branch, kind: 'branch', local: true, remotes: [], current: !wip.worktree }];
    if (i === -1) continue;
    const pill = commit.refs[i];
    if (pill.remotes.length) commit.refs[i] = { ...pill, local: false, current: false };
    else commit.refs.splice(i, 1);
  }
}

// A row's id, unique across repositories (two worktrees of one repository share their commits).
const rowId = (root, hash) => `${root}\n${hash}`;

// Commits on a local branch but on no remote one. None when there is no remote: everything would be unpushed.
async function unpushedHashes(repo) {
  if (!(repo.state.remotes || []).length) return new Set();
  const out = await runGit(repo, ['rev-list', '--branches', '--not', '--remotes']);
  return new Set(out.split('\n').filter(Boolean));
}

const uncommitted = (n) => `${n} uncommitted change${n > 1 ? 's' : ''}`;

// One repository's rows, newest first: commit fields, ref pills, plus a WIP row on top of HEAD when
// the working tree has changes, and one on top of each other worktree's HEAD with changes (read-only:
// worktreeFiles.js). Hashes become row ids, for the layout to keep repositories apart.
async function repoRows(repo, limit, roots, branches) {
  const root = repo.rootUri.fsPath;
  const { revs, others, filtered } = await graphRevs(repo, await otherWorktrees(repo, roots), branches);
  const [{ commits, hasMore }, unpushed, trunk] = await Promise.all([loadCommits(repo, limit, revs), unpushedHashes(repo), trunkHashes(repo)]);
  const head = repo.state.HEAD && repo.state.HEAD.commit;
  const headShown = !filtered || commits.some((c) => c.hash === head);
  for (const wt of others.filter((w) => w.changes.length)) {
    const subject = `${wt.name}: ${uncommitted(wt.changes.length)}`;
    commits.unshift({ hash: `${WIP}${wt.path}`, parents: [wt.commit], subject, refs: '', wip: true, worktree: wt.path, worktreeName: wt.name, branch: wt.branch, time: Infinity });
  }
  const changes = repo.state.workingTreeChanges.length + repo.state.indexChanges.length + repo.state.mergeChanges.length;
  if (changes && head && headShown) {
    commits.unshift({ hash: WIP, parents: [head], subject: uncommitted(changes), refs: '', wip: true, branch: repo.state.HEAD.name, time: Infinity });
  }
  const remoteNames = (repo.state.remotes || []).map((r) => r.name);
  const rows = commits.map((c) => ({
    ...c,
    time: c.wip ? undefined : c.time,
    sortTime: c.time,
    root,
    id: rowId(root, c.hash),
    refs: parseRefs(c.refs, remoteNames),
    head: c.hash === head,
    unpushed: unpushed.has(c.hash),
    // This window's WIP row on a trunk HEAD stays in the trunk's lane, right above it.
    trunk: trunk.has(c.hash) || (c.wip && !c.worktree && trunk.has(head)),
  }));
  moveBranchPillsToWip(rows);
  return { rows, hasMore };
}

// Several date-ordered lists into one, keeping each list's own order (children before parents).
function mergeByTime(lists, limit) {
  const heads = lists.map(() => 0);
  const out = [];
  while (out.length < limit) {
    let best = -1;
    lists.forEach((list, i) => {
      if (heads[i] < list.length && (best === -1 || list[heads[i]].sortTime > lists[best][heads[best]].sortTime)) best = i;
    });
    if (best === -1) break;
    out.push(lists[best][heads[best]++]);
  }
  return { rows: out, cut: lists.some((list, i) => heads[i] < list.length) };
}

// The graph of the selected repositories: newest `limit` rows of all of them, each with its layout.
// branchesOf(repo): the full names of the branches to draw, undefined for all.
async function loadGraph(repos, limit, branchesOf) {
  const roots = repos.map((r) => r.rootUri.fsPath);
  const loaded = await Promise.all(repos.map((repo) => repoRows(repo, limit, roots, branchesOf(repo))));
  const { rows, cut } = mergeByTime(loaded.map((l) => l.rows), limit);
  // colorKey: a branch's commit has its own color; a tag keeps its branch's lane color.
  const layout = layoutGraph(rows.map((r) => ({ hash: r.id, parents: r.parents.map((p) => rowId(r.root, p)), wip: r.wip, worktree: r.worktree, head: r.head, unpushed: r.unpushed, colorKey: r.refs.some((p) => p.kind === 'branch') && !r.wip ? r.hash : undefined, repo: r.root, trunk: r.trunk ? r.root : undefined })));
  return {
    rows: rows.map(({ sortTime, ...r }, i) => ({ ...r, graph: layout[i] })),
    hasMore: cut || loaded.some((l) => l.hasMore),
  };
}

// Row index of a commit in its repository's graph order (without the WIP rows), -1 when no ref reaches it.
async function positionOf(repo, hash, branches) {
  const { revs } = await graphRevs(repo, await otherWorktrees(repo), branches);
  if (!revs.length) return -1;
  const out = await runGit(repo, ['log', ...revs, '--date-order', '--format=%H']);
  return out.split('\n').indexOf(hash);
}

module.exports = { loadGraph, positionOf, rowId, WIP };
