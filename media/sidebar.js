// Sidebar view (sidebarView.js), our own Source Control: the repository checkboxes, the commit box, then
// the checked repositories' sections (Merge Changes, Changes, Local, Remote per remote, Worktrees,
// Stashes, Tags), each collapsible, one sub-folder per repository when several are checked, "feature/x"
// names as folders. Rows come from workingTree.js, refs.js, worktrees.js and stashes.js; right-click menus
// are package.json webview/context. A ref, worktree or stash click acts in the graph tab, through the extension.
(function () {
  const vscode = acquireVsCodeApi();
  const { el, codicon, actionButton, menuContext, repoIcon, repoColor, busy, busyKey } = window.dom;
  const { tree, files, refs, worktrees, stashes, workingTree } = window;

  const reposToggle = document.getElementById('repos-toggle');
  const reposList = document.getElementById('repos-list');
  const branchesEl = document.getElementById('branches');
  const state = Object.assign({ collapsed: ['§tags'], checked: [], selectedKey: undefined, reposOpen: false, filesAsTree: false }, vscode.getState());
  const collapsed = new Set(state.collapsed);
  const checked = new Set(state.checked); // files to commit (workingTree.js)
  const branches = new Set(); // branches the graph draws (refs.js branchKey), none: all; kept by the extension
  let data; // { repos: [{ root, name, branch, checked }], groups: [{ root, name, refs, worktrees, stashes, changes }], branches }
  const post = (msg) => vscode.postMessage(msg);
  const saveState = () => vscode.setState({ ...state, collapsed: [...collapsed], checked: [...checked] });

  // What row builders get: post a message, reveal a commit, select a row (highlighted until another one).
  const api = {
    post,
    // Runs a command as its context menu would, with the row's menu context as argument.
    command: (command, ctx) => post({ type: 'command', command, ctx }),
    // A long command (fetch, pull, push): its button spins until the extension says it is done.
    run: (command, ctx) => {
      const key = busyKey(command, ctx);
      busy.add(key);
      renderTree();
      post({ type: 'command', command, ctx, key });
    },
    reveal: (hash, root, branch) => post({ type: 'reveal', hash, root, branch }),
    stash: (stash) => post({ type: 'stash', stash }),
    isSelected: (key) => key === state.selectedKey,
    // A repository's HEAD commit: its refs' icons use HEAD's color, as the graph's pills there.
    headOf: (root) => (data.groups.find((g) => g.root === root) || {}).head,
    // The changes' tree / list layout, and what their folder rows need (the collapsed set, a re-render).
    filesAsTree: () => state.filesAsTree,
    // One tree / list choice for every file list of the view, as in Source Control.
    layoutButton: () =>
      files.layoutButton(state.filesAsTree, () => {
        state.filesAsTree = !state.filesAsTree;
        changed();
      }),
    collapsed,
    checked,
    changed: () => changed(),
    branches,
    // The branch checkboxes, shown only while filtering (the filter button of Local and Remote).
    filteringBranches: () => data.branchFilter,
    branchesChanged: () => {
      post({ type: 'selectBranches', keys: [...branches], on: data.branchFilter });
      renderTree();
    },
    // A click on a row: select it and run show (reveal in the graph), or deselect it (and the graph's selection)
    // when it already is. The clicks of a double-click (e.detail > 1) never deselect: the double-click acts on the row.
    toggle: (e, key, show) => {
      if (e.detail < 2 && api.isSelected(key)) {
        api.select(undefined);
        return post({ type: 'deselect' });
      }
      api.select(key);
      show();
    },
    select: (key) => {
      state.selectedKey = key;
      saveState();
      renderTree();
    },
  };

  function render(msg) {
    data = msg;
    branches.clear();
    (msg.branches || []).forEach((k) => branches.add(k));
    workingTree.update(msg.commit, msg.groups);
    saveState();
    renderRepos();
    renderTree();
  }

  // The selector: a summary row with the checkbox of them all, opened into one checkbox per repository (WebStorm's
  // root filter), the checkboxes of Changes: ticked when every one is, mixed when some are. None checked: none shown.
  function renderRepos() {
    const shown = data.repos.filter((r) => r.checked);
    const roots = new Set(shown.map((r) => r.root));
    const onToggle = () => selectRepos(data.repos.filter((r) => roots.has(r.root)).map((r) => r.root));
    // Always named "Repositories", with the shown count ("2/3" when not all are).
    const count = shown.length === data.repos.length ? `${shown.length}` : `${shown.length}/${data.repos.length}`;
    const all = files.checkbox(data.repos.map((r) => r.root), roots, onToggle);
    all.title = 'All repositories';
    reposToggle.replaceChildren(codicon(state.reposOpen ? 'chevron-down' : 'chevron-right'), all, el('span', 'name', 'Repositories'), el('span', 'description', count));
    reposToggle.title = shown.map((r) => r.root).join('\n');
    reposList.hidden = !state.reposOpen;
    reposList.replaceChildren(...data.repos.map((repo) => repoRow(repo, roots, onToggle)));
  }

  // A click anywhere on the row toggles its checkbox, as a label would.
  function checkRow(keys, checked, onToggle, name, description, icon) {
    const row = el('div', 'tree-row repo-check');
    const box = files.checkbox(keys, checked, onToggle);
    row.append(box);
    if (icon) row.append(icon);
    row.append(el('span', 'name', name));
    if (description) row.append(el('span', 'description', description));
    row.addEventListener('click', () => box.click());
    return row;
  }

  function repoRow(repo, roots, onToggle) {
    const row = checkRow([repo.root], roots, onToggle, repo.name, repo.branch, repoIcon(repo.color));
    row.title = repo.root;
    if (data.repos.length > 1) row.append(el('span', 'spacer'), actionButton('target', 'Only This Repository', () => selectRepos([repo.root])));
    return row;
  }

  function selectRepos(roots) {
    data.repos.forEach((r) => (r.checked = roots.includes(r.root)));
    renderRepos();
    post({ type: 'selectRepos', roots });
  }

  function toggleRepos() {
    state.reposOpen = !state.reposOpen;
    saveState();
    renderRepos();
  }

  function renderTree() {
    const out = [];
    workingTree.sections(out, bySection);
    const refName = (ref) => ref.name;
    // The branch filter's checkboxes on the section, repository and folder rows too, as Changes: all their branches.
    bySection(out, '§local', 'Local', (g) => g.refs.local, (o, g, key, depth) => named(o, key, g.refs.local, refName, refs.row, depth, addBranchBox), {
      noCount: true,
      actions: [refs.fetchButton(api, {}), filterButton()], // last: a pinned filter keeps its place when the others appear on hover
      rowActions: (g) => [refs.fetchButton(api, { root: g.root })],
      decorate: (row, g) => addBranchBox(row, g.refs.local),
      decorateSection: (row) => addBranchBox(row, data.groups.flatMap((g) => g.refs.local)),
    });
    bySection(out, '§remote', 'Remote', (g) => g.refs.remote, remotes, {
      noCount: true,
      actions: [refs.fetchButton(api, {}), filterButton()], // last: a pinned filter keeps its place when the others appear on hover
      rowActions: (g) => [refs.fetchButton(api, { root: g.root })],
      decorate: (row, g) => addBranchBox(row, g.refs.remote),
      decorateSection: (row) => addBranchBox(row, data.groups.flatMap((g) => g.refs.remote)),
    });
    const createWorktree = actionButton('add', 'Create Worktree…', () => api.command('gitWeave.worktrees.create', {}));
    bySection(out, '§worktrees', 'Worktrees', (g) => g.worktrees, (o, g, key, depth) => flat(o, g.worktrees, worktrees.row, depth), { actions: [createWorktree] });
    const stashMenu = { webviewSection: 'stashes' };
    const createStash = actionButton('add', 'Stash Changes…', () => api.command('gitWeave.stashes.create', stashMenu));
    bySection(out, '§stashes', 'Stashes', (g) => g.stashes, (o, g, key, depth) => flat(o, g.stashes, stashes.row, depth), { actions: [createStash], menu: stashMenu, keepEmpty: true });
    bySection(out, '§tags', 'Tags', (g) => g.refs.tags, (o, g, key, depth) => named(o, key, g.refs.tags, refName, refs.row, depth), { noCount: true });
    workingTree.keepCaret(() => branchesEl.replaceChildren(...out));
  }

  // A section filled from each checked repository: fill(out, group, key, depth) appends a repository's
  // rows, under a sub-folder per repository when several are checked. options: { actions, menu, keepEmpty,
  // noCount, footer, decorate(row, group), decorateSection(row) }: noCount hides the section's number (the branches', whose lists show themselves);
  // extra: { count(group), rows(out, group, key) }, rows of their own after the repositories' ones; footer: a node
  // closing the section while it is open.
  function bySection(out, key, label, itemsOf, fill, { actions, menu, keepEmpty, noCount, footer, rowActions, extra, decorate, decorateSection } = {}) {
    const groups = data.groups.filter((g) => itemsOf(g).length);
    const count = groups.reduce((n, g) => n + itemsOf(g).length, 0) + (extra ? data.groups.reduce((n, g) => n + extra.count(g), 0) : 0);
    if (!count && !keepEmpty) return;
    const title = sectionRow(key, label, 0, noCount ? undefined : count, actions, menu);
    if (decorateSection) decorateSection(title);
    out.push(title);
    if (collapsed.has(key)) return;
    sectionRows(out, key, groups, fill, menu, rowActions, decorate);
    if (extra) data.groups.forEach((g) => extra.rows(out, g, key));
    if (footer) out.push(footer);
  }

  // rowActions(group) -> the hover buttons of a repository's sub-folder.
  function sectionRows(out, key, groups, fill, menu, rowActions, decorate) {
    for (const g of groups) {
      const sub = `${key}/${g.root}`;
      const row = tree.folderRow({ label: g.name, path: sub, depth: 1 }, collapsed, changed, ['repo', 'repo'], rowActions && rowActions(g));
      row.querySelector('.codicon-repo').style.color = repoColor(g.color);
      row.title = g.root;
      if (menu) menuContext(row, { ...menu, root: g.root });
      if (decorate) decorate(row, g);
      out.push(row);
      if (!collapsed.has(sub)) fill(out, g, sub, 2);
    }
  }

  // A repository's remote branches, one folder per remote.
  function remotes(out, g, key, depth) {
    const remote = g.refs.remote;
    for (const name of [...new Set(remote.map((r) => r.remote || ''))].sort()) {
      const mine = remote.filter((r) => (r.remote || '') === name);
      const nameOf = (ref) => (name ? ref.name.substring(name.length + 1) : ref.name);
      const sub = `${key}/${name}`;
      const row = tree.folderRow({ label: name || '(no remote)', path: sub, depth }, collapsed, changed, ['cloud', 'cloud']);
      addBranchBox(row, mine);
      out.push(row);
      if (!collapsed.has(sub)) named(out, sub, mine, nameOf, refs.row, depth + 1, addBranchBox);
    }
  }

  // After the row's chevron, as Changes' folders: ticked when all of `list` is drawn, mixed when some are.
  function addBranchBox(row, list) {
    if (data.branchFilter) row.firstChild.after(files.checkbox(list.map(refs.branchKey), branches, api.branchesChanged));
  }

  // The branch filter on (its checkboxes shown, the graph draws the checked branches: none checked, an empty graph)
  // or off (every branch drawn, the checked ones kept for the next time). Turned on with none kept: all checked, the
  // graph unchanged. Filled and always visible while on.
  function filterButton() {
    const on = data.branchFilter;
    const button = actionButton(on ? 'filter-filled' : 'filter', on ? 'Stop Filtering: Show Every Branch' : 'Filter the Graph by Branch', () => {
      data.branchFilter = !on;
      if (!on && !branches.size) data.groups.forEach((g) => [...g.refs.local, ...g.refs.remote].forEach((ref) => branches.add(refs.branchKey(ref))));
      api.branchesChanged();
    });
    if (on) button.classList.add('pinned');
    return button;
  }

  // Slash-named items as a folder tree; decorateFolder(row, items under it).
  function named(out, key, items, nameOf, rowOf, depth, decorateFolder) {
    for (const row of tree.flatten(tree.build(items, nameOf), collapsed, nameOf, depth, key)) {
      if (!row.folder) {
        out.push(rowOf(row.item, row.depth, api, nameOf));
        continue;
      }
      const folder = tree.folderRow({ ...row, count: undefined }, collapsed, changed);
      const rel = `${row.path.substring(key.length + 1)}/`;
      if (decorateFolder) decorateFolder(folder, items.filter((item) => nameOf(item).startsWith(rel)));
      out.push(folder);
    }
  }

  function flat(out, items, rowOf, depth) {
    for (const item of items) out.push(rowOf(item, depth, api));
  }

  function sectionRow(key, label, depth, count, actions, menu) {
    const row = tree.folderRow({ label, path: key, depth, count }, collapsed, changed, [null, null], actions);
    row.classList.add('section');
    if (menu) menuContext(row, menu);
    return row;
  }

  function changed() {
    saveState();
    renderTree();
  }

  function showEmpty(message) {
    reposToggle.replaceChildren();
    reposList.replaceChildren();
    branchesEl.replaceChildren(el('div', 'placeholder', message));
  }

  window.addEventListener('message', ({ data: msg }) => {
    if (msg.type === 'refs') render(msg);
    else if (msg.type === 'empty') showEmpty(msg.message);
    else if (msg.type === 'committed') workingTree.committed(msg.ok);
    else if (msg.type === 'commandDone') {
      busy.delete(msg.key);
      if (data) renderTree();
    }
  });
  reposToggle.addEventListener('click', toggleRepos);
  reposToggle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleRepos();
    }
  });
  workingTree.init(api);
  post({ type: 'ready' });
})();
