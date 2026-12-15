// Shared content, state and blocks of the three first-setup mockups. Made-up data only.
const STEPS = ['welcome', 'found', 'where', 'brain', 'history', 'tools', 'progress', 'done', 'plan'];
const EMOJI = { welcome: '1f44b', found: '1f50d', brain: '1f9e0', where: '1f4c1', history: '1f4be', chats: '1f4ac', tools: '1f50c', progress: '1f4e6', done: '1f680', ready: '2705', old: '1f504', missing: '2795', fail: '26a0', safe: '1f512', remote: '1f310', empty: '1f195', retry: '1f501', wait: '2615' };
// Line icons of the repo (assets/ui/icons.js) used by the art direction
const LINE = { check: '<path d="M20 6L9 17l-5-5"/>', close: '<path d="M18 6L6 18M6 6l12 12"/>', up: '<polyline points="18 15 12 9 6 15"/>', down: '<polyline points="6 9 12 15 18 9"/>', chats: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', welcome: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z"/>', found: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>', brain: '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><circle cx="7" cy="7" r="1"/><circle cx="7" cy="17" r="1"/>', where: '<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', history: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>', tools: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z"/>', progress: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>', done: '<circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/>', ready: '<circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/>', old: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>', missing: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>', fail: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/>', safe: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', remote: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', empty: '<path d="M12 5v14M5 12h14"/>', retry: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/>', wait: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' };

const TX = {
  ko: {
    steps: { welcome: '시작', found: '내 PC 확인', brain: '기존 gbrain', where: '설치 위치', history: '지난 대화', tools: 'AI 도구', progress: '설치', done: '완료' },
    welcomeTitle: '내 AI의 기억을 한곳에 모아요', welcomeBody: '이 PC를 먼저 살펴보고, 없는 것만 설치해요.', start: '시작하기', next: '다음', back: '이전', later: '나중에', freshTitle: '아직 아무것도 없어요', freshBody: '괜찮아요. 필요한 건 전부 설치해 드려요.', installsNote: '없거나 오래된 것은 설치 단계에서 자동으로 설치해요.', 
    foundTitle: '이 PC에서 찾은 것', foundBody: '이미 있는 건 그대로 쓰고, 없는 것만 설치해요.',
    ready: '준비됨', old: '업데이트 필요', missing: '없음', inUse: '지금 사용 중',
    ver: '버전', where: '위치', pages: '페이지', size: '크기', last: '마지막 사용', hrsAgo: '2시간 전',
    brainTitle: '쓰던 gbrain을 찾았어요', brainBody: '어떻게 할까요? 원본은 어떤 선택에서도 바뀌지 않아요.',
    c_copy: '복사해서 가져오기', c_copy_s: '원본은 그대로 두고 사본을 새로 만들어요', c_copy_m: '가져오는 것: 페이지 12,480개 · 검색 색인 · 연결 설정 / 약 1.8 GB · 약 3분 (공간 3.6 GB 필요)', rec: '추천',
    c_keep: '있는 곳에서 그대로 쓰기', c_keep_s: '복사하지 않아요. 기존 gbrain을 쓰는 동안 이 앱도 같은 데이터를 봐요', c_keep_m: '원본이 열려 있으면 한쪽만 쓸 수 있어요',
    c_remote: '이미 연결된 원격·팀 gbrain 쓰기', c_remote_s: 'Claude Code 설정에서 찾았어요: team-brain (원격)', c_remote_m: '이 PC에 데이터를 만들지 않아요. 접속 정보는 읽기만 하고 화면에 보이지 않아요',
    c_empty: '빈 상태로 새로 시작', c_empty_s: '기존 gbrain은 건드리지 않아요', c_empty_m: '나중에 설정에서 가져올 수 있어요',
    undoNote: '가져온 뒤에도 "되돌리기"로 사본을 지울 수 있어요.', runningNote: '기존 gbrain이 지금 켜져 있어요. 복사 중에도 켜 둔 채로 괜찮아요(읽기만 해요).',
    whereTitle: '어디에 설치할까요?', whereBody: '추천 위치예요. 바꾸려면 "변경"을 눌러요.', change: '변경', dataFolder: '데이터 (기억)', modelFolder: '검색 모델', freeSpace: '여유 공간', needs: '필요', programs: '프로그램', fixed: '앱 폴더에 고정 (옮길 수 없어요)', drive: '드라이브', pickFolder: '폴더 고르기…', recommendedPath: '추천',
    historyTitle: '지난 AI 대화도 가져올까요?', historyBody: 'AI 도구에 쌓인 대화를 색인하면 "그때 뭐라고 했더라"를 바로 찾을 수 있어요.',
    historySafe: '비밀 정보는 가리고 저장해요. 원본은 그대로예요.',
    conv: '대화', period: '기간', projects: '프로젝트', allTime: '전체', last30: '최근 30일', lastYear: '최근 1년', preview: '미리보기', previewTitle: '이 선택으로 가져올 것', previewSkip: '이미 저장된 건 건너뜀', previewEta: '예상 시간은 시작 후 실제 속도를 재서 알려줘요',
    selNone: '고른 게 없어요. 건너뛰어도 돼요.', skip: '건너뛰기', capOff: '대화 저장이 꺼져 있어요', capOffBody: '가져오려면 "대화 저장"을 켜야 해요.', capOn: '대화 저장 켜기', capIsOn: '대화 저장 켜짐',
    bgNote: '설치 후 백그라운드에서 가져와요.',
    toolsTitle: 'AI 도구 연결', toolsBody: '찾은 도구를 모두 골라 뒀어요. 빼고 싶은 건 눌러서 해제해요.', toolMissing: '설치되어 있지 않아요',
    progTitle: '설치하는 중이에요', progBody: '창을 닫아도 계속돼요.', background: '백그라운드로 계속', retry: '다시 시도', failTitle: '검색 모델을 받지 못했어요', failBody: '인터넷 연결을 확인한 뒤 다시 시도해요. 나머지는 이미 끝났어요.', pause: '멈춤', resume: '이어하기',
    s_programs: '프로그램 (bun, gbrain)', s_brain: '기억 저장소', s_model: '검색 모델', s_tools: 'AI 도구 연결', s_import: '지난 대화 가져오기', left: '남음', done_: '끝', waiting: '기다리는 중', running: '진행 중', estimating: '속도 재는 중',
    doneTitle: '준비됐어요', doneBody: '내 데이터에서 바로 한 번 찾아봐요.', searchPh: '예: 결제 모듈을 바꾼 이유', searchBtn: '찾기', resultsFor: '내 gbrain에서 찾은 것', askTitle: 'Claude나 Codex에게 이렇게 물어봐요', open: '대시보드 열기',
    ask1: '지난주에 정한 결정을 정리해 줘', ask2: '결제 모듈을 왜 바꿨는지 gbrain에서 찾아 줘', ask3: '이 프로젝트에서 내가 자주 막힌 곳이 어디야?',
    r1: '결제 모듈 교체 결정 기록', r1s: 'Claude Code · 지난달', r2: '정산 API 변경 논의', r2s: 'Codex · 3주 전', r3: '테스트 실패 원인 메모', r3s: '페이지 · 어제',
    planTitle: '이렇게 설치할게요', planBody: '모두 추천값이에요. 바꾸고 싶은 줄만 "변경"을 눌러요.', install: '설치 시작', undoHint: '되돌리기',
    toolsDetected: '찾은 도구', fail: '실패', sumNeeds: '필요한 공간', sumTime: '예상', minutes: '분', noneFound: '찾은 도구가 없어요', noToolsNote: '나중에 AI 도구를 설치하면 설정에서 연결할 수 있어요.', planSet: '설정됨', chosen: '고름', nothingChosen: '고른 것 없음', choose: '고르기', conn: '연결',  pagesWord: '페이지', gb: 'GB', approx: '약',
  },
  en: {
    steps: { welcome: 'Start', found: 'Your PC', brain: 'Existing gbrain', where: 'Location', history: 'Past chats', tools: 'AI tools', progress: 'Install', done: 'Done' },
    welcomeTitle: 'Keep your AI\'s memory in one place', welcomeBody: 'We look at your PC first and install only what is missing.', start: 'Get started', next: 'Next', back: 'Back', later: 'Later', freshTitle: 'Nothing here yet', freshBody: 'That is fine. We install everything you need.', installsNote: 'Missing or old items are installed automatically in the install step.', 
    foundTitle: 'What we found on your PC', foundBody: 'What is already there stays. Only what is missing gets installed.',
    ready: 'Ready', old: 'Needs update', missing: 'Missing', inUse: 'In use now',
    ver: 'Version', where: 'Where', pages: 'Pages', size: 'Size', last: 'Last used', hrsAgo: '2 hours ago',
    brainTitle: 'We found a gbrain you already use', brainBody: 'What should we do? Your original is never changed, whatever you pick.',
    c_copy: 'Bring a copy over', c_copy_s: 'The original stays as it is; we make a new copy', c_copy_m: 'Takes: 12,480 pages, search index, connection settings / about 1.8 GB, about 3 min (needs 3.6 GB free)', rec: 'Recommended',
    c_keep: 'Keep using it where it is', c_keep_s: 'Nothing is copied. This app reads the same data while you use your gbrain', c_keep_m: 'If the original is open, only one side can write',
    c_remote: 'Use the remote or team gbrain already connected', c_remote_s: 'Found in Claude Code settings: team-brain (remote)', c_remote_m: 'No data is created on this PC. Access details are only read and never shown',
    c_empty: 'Start empty', c_empty_s: 'Your existing gbrain is not touched', c_empty_m: 'You can bring it over later in Settings',
    undoNote: 'After the import, "Undo" removes the copy again.', runningNote: 'Your gbrain is running now. That is fine while copying (read only).',
    whereTitle: 'Where should it go?', whereBody: 'This is our suggestion. Press "Change" to pick another.', change: 'Change', dataFolder: 'Data (memory)', modelFolder: 'Search models', freeSpace: 'Free space', needs: 'Needs', programs: 'Programs', fixed: 'Stays in the app folder (cannot be moved)', drive: 'Drive', pickFolder: 'Choose folder…', recommendedPath: 'Suggested',
    historyTitle: 'Bring over past AI chats too?', historyBody: 'Index the chats your AI tools kept, and "what did we say back then?" is one search away.',
    historySafe: 'Secrets are masked. Originals stay untouched.',
    conv: 'chats', period: 'Period', projects: 'Projects', allTime: 'All', last30: 'Last 30 days', lastYear: 'Last year', preview: 'Preview', previewTitle: 'What this choice brings in', previewSkip: 'already stored ones are skipped', previewEta: 'Time left is shown after start, from the real speed',
    selNone: 'Nothing chosen. You can skip this.', skip: 'Skip', capOff: 'Chat saving is off', capOffBody: 'Turn on "chat saving" to import.', capOn: 'Turn on chat saving', capIsOn: 'Chat saving is on',
    bgNote: 'Imported in the background after setup.',
    toolsTitle: 'Connect your AI tools', toolsBody: 'Every tool we found is ticked. Tap to untick one.', toolMissing: 'Not installed',
    progTitle: 'Setting things up', progBody: 'Closing the window does not stop it.', background: 'Continue in background', retry: 'Try again', failTitle: 'The search model did not download', failBody: 'Check your internet connection, then try again. The rest is already done.', pause: 'Pause', resume: 'Continue',
    s_programs: 'Programs (bun, gbrain)', s_brain: 'Memory store', s_model: 'Search model', s_tools: 'AI tool connections', s_import: 'Import past chats', left: 'left', done_: 'done', waiting: 'Waiting', running: 'Working', estimating: 'Measuring speed',
    doneTitle: 'You are ready', doneBody: 'Try one real search on your own data.', searchPh: 'e.g. why we changed the payment module', searchBtn: 'Search', resultsFor: 'Found in your gbrain', askTitle: 'Ask Claude or Codex like this', open: 'Open dashboard',
    ask1: 'Summarize the decisions we made last week', ask2: 'Find in gbrain why we changed the payment module', ask3: 'Where do I get stuck most in this project?',
    r1: 'Decision record: payment module swap', r1s: 'Claude Code · last month', r2: 'Settlement API change discussion', r2s: 'Codex · 3 weeks ago', r3: 'Note: cause of test failures', r3s: 'Page · yesterday',
    planTitle: 'This is what we will do', planBody: 'All values are suggestions. Press "Change" only on a line you want to change.', install: 'Start install', undoHint: 'Undo',
    toolsDetected: 'Found tools', fail: 'Failed', sumNeeds: 'Space needed', sumTime: 'Estimate', minutes: 'min', noneFound: 'No tools found', noToolsNote: 'Install an AI tool later and connect it in Settings.', planSet: 'Set', chosen: 'chosen', nothingChosen: 'Nothing chosen', choose: 'Choose', conn: 'Connect',  pagesWord: 'pages', gb: 'GB', approx: 'about',
  },
};

const FOUND = [
  { id: 'gbrain', name: 'gbrain', st: 'ready', info: { ko: 'v0.31.2 · ~/.gbrain · 12,480페이지 · 1.8 GB · 2시간 전 사용', en: 'v0.31.2 · ~/.gbrain · 12,480 pages · 1.8 GB · used 2 hours ago' }, brain: true },
  { id: 'ollama', name: 'Ollama', st: 'ready', info: { ko: 'v0.5.7 · 모델 bge-m3 (1.2 GB) 있음', en: 'v0.5.7 · model bge-m3 (1.2 GB) present' } },
  { id: 'bun', name: 'bun', st: 'old', info: { ko: 'v1.0.36 · 1.2 이상이 필요해요', en: 'v1.0.36 · needs 1.2 or newer' } },
  { id: 'claude-code', name: 'Claude Code', st: 'ready', info: { ko: 'v2.1 · 연결 안 됨', en: 'v2.1 · not connected' }, tool: true },
  { id: 'codex', name: 'Codex', st: 'ready', info: { ko: 'v0.9 · 연결 안 됨', en: 'v0.9 · not connected' }, tool: true },
  { id: 'omp', name: 'omp', st: 'missing', info: { ko: '설치되어 있지 않아요', en: 'Not installed' }, tool: true },
  { id: 'pi', name: 'pi', st: 'missing', info: { ko: '설치되어 있지 않아요', en: 'Not installed' }, tool: true },
];
const foundItems = () => S.existing ? FOUND : FOUND.map((f) => ({ ...f, st: 'missing', info: f.tool ? f.info : { ko: '설치되어 있지 않아요', en: 'Not installed' } })).filter((f) => !f.brain);
const HIST = [
  { id: 'claude-code', name: 'Claude Code', n: 412, mb: 640, from: '2025-03', projects: [['web-shop', 190], ['notes-app', 142], ['scripts', 80]] },
  { id: 'codex', name: 'Codex', n: 138, mb: 210, from: '2025-09', projects: [['web-shop', 96], ['infra', 42]] },
];
const DRIVES = [{ id: 'C', name: 'C:', free: 182 }, { id: 'D', name: 'D: (Data)', free: 840 }, { id: 'E', name: 'E: (USB)', free: 14 }];

const S = { dir: 'a', lang: 'ko', theme: 'light', motion: 'on', step: 0, existing: true, remote: true, choice: 'copy', failDemo: false,
  tools: { 'claude-code': true, codex: true }, histSel: {}, period: 'all', capOn: false, dataDrive: 'C', modelDrive: 'C', changeOpen: '', previewOpen: false,
  small: false, open: '', prog: 0, paused: false, failed: false, searchDone: false };
const KEY = () => 'gd-setup-' + S.dir;
function saveState() { const o = { ...S, histSel: Object.fromEntries(Object.entries(S.histSel).map(([k, v]) => [k, [...v]])) }; try { localStorage.setItem(KEY(), JSON.stringify(o)); } catch (e) {} }
function loadState() { try { const o = JSON.parse(localStorage.getItem(KEY())); if (!o) return; Object.assign(S, o, { dir: S.dir, histSel: Object.fromEntries(Object.entries(o.histSel || {}).map(([k, v]) => [k, new Set(v)])) }); } catch (e) {} }
function resetState() { try { localStorage.removeItem(KEY()); } catch (e) {} location.reload(); }
const t = (k) => TX[S.lang][k];
const L = (o) => o[S.lang];
const stepList = () => (S.dir === 'c' || S.dir === 'd') ? ['welcome', 'plan', 'progress', 'done'] : STEPS.filter((s) => s !== 'plan' && (s !== 'brain' || S.existing) && (s !== 'history' || S.existing) && (s !== 'tools' || S.existing));
const TILE = { gbrain: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>', ollama: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>', bun: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>', tool: '<path d="M4 17l6-6-6-6M12 19h8"/>' };
const tile = (f) => S.neutralTiles ? `<span class="mono-tile"><svg class="lic" viewBox="0 0 24 24" aria-hidden="true">${TILE[f.tool ? 'tool' : f.id] || TILE.tool}</svg></span>` : `${tile(f)}`;
const lic = (name, cls = '') => `<svg class="lic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${LINE[name]}</svg>`;
const mark = (name, cls = '') => (S.dir === 'a') ? `<img class="emo ${cls}" alt="" src="emoji/${EMOJI[name]}.svg">` : (S.dir === 'b' || S.dir === 'd') ? `<svg class="lic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${LINE[name]}</svg>` : '';
const stateName = { ready: 'ready', old: 'old', missing: 'missing' };
const pill = (st) => `<span class="pill ${st === 'ready' ? 'ok' : st === 'old' ? 'warn' : 'muted'}">${mark(st)}${t(stateName[st])}</span>`;
const histSelCount = () => HIST.reduce((n, h) => n + (S.histSel[h.id] ? S.histSel[h.id].size : 0), 0);
const histTotals = () => { let n = 0, mb = 0; HIST.forEach((h) => { const sel = S.histSel[h.id]; if (!sel) return; const proj = h.projects.filter((p) => sel.has(p[0])); const c = proj.reduce((a, p) => a + p[1], 0); const f = S.period === 'all' ? 1 : S.period === 'year' ? .8 : .12; n += Math.round(c * f); mb += Math.round(h.mb * (c / h.n) * f); }); return { n, mb }; };

const blocks = {
  foundList() {
    return `<div class="list compact">${foundItems().map((f) => `<div class="row">${tile(f)}<span class="grow"><b>${f.name}</b><small>${L(f.info)}</small></span>${f.brain ? `<span class="pill muted">${t('inUse')}</span>` : ''}${pill(f.st)}</div>`).join('')}</div>`;
  },
  brainChoices() {
    const opts = [['copy', 'safe', true], ['keep', 'brain', false], ...(S.remote ? [['remote', 'remote', false]] : []), ['empty', 'empty', false]];
    return `<div class="list" role="radiogroup">${opts.map(([id, ic, rec]) => `<button class="choice" role="radio" aria-checked="${S.choice === id}" data-act="choice" data-v="${id}"><span class="rd"></span><span class="grow"><b>${mark(ic)} ${t('c_' + id)}</b> ${rec ? `<span class="pill ok">${t('rec')}</span>` : ''}<small class="muted" style="display:block">${t('c_' + id + '_s')}</small><small class="muted" style="display:block;margin-top:4px">${t('c_' + id + '_m')}</small></span></button>`).join('')}</div>
      <div class="note" style="margin-top:12px">${mark('safe')}<span>${S.choice === 'copy' ? t('undoNote') + ' ' : ''}${t('runningNote')}</span></div>`;
  },
  whereBlock() {
    const dd = DRIVES.find((d) => d.id === S.dataDrive), md = DRIVES.find((d) => d.id === S.modelDrive);
    const picker = (key) => `<div class="sheet view" style="margin:-2px 0 2px"><div style="display:flex;gap:8px;flex-wrap:wrap">${DRIVES.map((d) => `<button class="chip" aria-pressed="${S[key] === d.id}" data-act="drive" data-k="${key}" data-v="${d.id}">${t('drive')} ${d.name} · ${d.free} GB</button>`).join('')}<button class="chip" data-act="noop">${t('pickFolder')}</button></div></div>`;
    const line = (label, d, tail, need, key, openId) => { const low = d.free < 30; return `<div class="row"><span class="grow"><b>${label}</b><small class="mono">${d.id}:\\GBrain Dock\\${tail}</small></span><span style="text-align:right;font-size:12px;color:${low ? 'var(--warn)' : 'var(--text-muted)'}">${t('needs')} ${need}<br>${t('freeSpace')} ${d.free} GB</span><button class="btn small" data-act="openSet" data-v="${openId}">${S.changeOpen === openId ? lic('close') : t('change')}</button></div>${S.changeOpen === openId ? picker(key) : ''}`; };
    return `<div class="list compact">${line(t('dataFolder'), dd, 'data', S.existing && S.choice === 'copy' ? '3.6 GB' : '0.4 GB', 'dataDrive', 'data')}${line(t('modelFolder'), md, 'models', '1.2 GB', 'modelDrive', 'model')}<div class="row"><span class="grow"><b>${t('programs')}</b><small>${t('fixed')}</small></span></div></div>`;
  },
  historyBlock() {
    const cap = S.capOn ? `<div class="note">${mark('ready')}<span>${t('capIsOn')}</span></div>` : `<div class="note warn">${mark('fail')}<span class="grow"><b>${t('capOff')}</b><br>${t('capOffBody')}</span><button class="btn small primary" data-act="cap">${t('capOn')}</button></div>`;
    const rows = HIST.map((h) => { const sel = S.histSel[h.id]; const all = sel && sel.size === h.projects.length;
      return `<div class="sheet" style="padding:12px 14px"><div style="display:flex;gap:12px;align-items:center"><button class="check ${sel && sel.size ? 'on' : ''}" aria-label="${h.name}" data-act="histTool" data-v="${h.id}">${sel && sel.size ? lic('check') : ''}</button><span class="grow" style="flex:1"><b>${h.name}</b> <span class="muted">· ${h.n} ${t('conv')} · ${S.lang === 'ko' ? h.from + '부터' : 'since ' + h.from} · ${h.mb} MB</span></span></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0 34px">${h.projects.map((p) => `<button class="chip" aria-pressed="${!!(sel && sel.has(p[0]))}" data-act="histProj" data-t="${h.id}" data-v="${p[0]}">${p[0]} · ${p[1]}</button>`).join('')}</div></div>`; }).join('');
    const tot = histTotals();
    return `${cap}<div class="note" style="margin:8px 0">${mark('safe')}<span>${t('historySafe')}</span></div>
      <div style="display:flex;gap:6px;margin:8px 0;align-items:center"><span class="muted">${t('period')}</span>${[['all', 'allTime'], ['year', 'lastYear'], ['month', 'last30']].map(([v, k]) => `<button class="chip" aria-pressed="${S.period === v}" data-act="period" data-v="${v}">${t(k)}</button>`).join('')}</div>
      <div class="list" style="max-height:${S.previewOpen ? 150 : 250}px;overflow:auto">${rows}</div>
      <div style="margin-top:10px;display:flex;gap:10px;align-items:center"><button class="btn small" data-act="toggle" data-k="previewOpen" ${tot.n ? '' : 'disabled'}>${t('preview')}</button><span class="muted">${tot.n ? `${tot.n} ${t('conv')} · ${tot.mb} MB` : t('selNone')}</span></div>
      ${S.previewOpen && tot.n ? `<div class="sheet view" style="margin-top:8px"><b>${t('previewTitle')}</b><div class="muted">${tot.n} ${t('conv')} (${t('previewSkip')}: 12) · ${tot.mb} MB<br>${t('previewEta')}<br>${t('bgNote')}</div></div>` : ''}`;
  },
  toolsBlock() {
    return `<div class="list compact">${foundItems().filter((f) => f.tool).map((f) => { const ok = f.st !== 'missing'; const on = !!S.tools[f.id];
      return `<button class="row" ${ok ? `data-act="tool" data-v="${f.id}"` : 'disabled'} style="${ok ? '' : 'opacity:.6'}"><span class="check ${on ? 'on' : ''}">${on ? lic('check') : ''}</span>${tile(f)}<span class="grow"><b>${f.name}</b><small>${ok ? L(f.info) : t('toolMissing')}</small></span>${pill(f.st)}</button>`; }).join('')}</div>`;
  },
  progressBlock() {
    const sel = histSelCount() > 0;
    const stages = [['s_programs', 0, 25], ['s_brain', 25, 50], ['s_model', 50, 75], ['s_tools', 75, 90], ...(sel ? [['s_import', 90, 100]] : [])];
    const fail = S.failed;
    const rows = stages.map(([k, a, b]) => { const p = Math.max(0, Math.min(100, ((S.prog - a) / (b - a)) * 100)); const isFail = fail && k === 's_model'; const done = p >= 100;
      const sub = { s_programs: { ko: 'bun 1.2 설치 중 (업데이트)', en: 'Installing bun 1.2 (update)' }, s_brain: { ko: S.existing && S.choice === 'copy' ? '기존 gbrain 복사 중 (원본은 그대로)' : '저장소 만드는 중', en: S.existing && S.choice === 'copy' ? 'Copying your gbrain (original untouched)' : 'Creating the store' }, s_model: { ko: 'bge-m3 받는 중 (1.2 GB)', en: 'Downloading bge-m3 (1.2 GB)' }, s_import: { ko: '대화 색인 중 · 멈췄다 이어갈 수 있어요', en: 'Indexing chats · can be stopped and continued' } }[k];
      const lab = isFail ? `<span class="pill err">${mark('fail')}${t('fail')}</span>` : done ? `<span class="pill ok">${mark('ready')}${t('done_')}</span>` : p > 0 ? `<span class="pill muted">${t('running')}</span>` : `<span class="pill muted">${t('waiting')}</span>`;
      return `<div class="row" style="flex-wrap:wrap"><span class="grow"><b>${t(k)}</b>${sub && p > 0 && p < 100 ? `<small>${L(sub)}</small>` : ''}</span>${lab}<div class="bar" style="flex-basis:100%"><i style="width:${p}%;${isFail ? 'background:var(--err)' : ''}"></i></div></div>`; }).join('');
    const left = Math.max(0, 100 - S.prog);
    return `<div class="list">${rows}</div>${fail ? `<div class="note warn" style="margin-top:12px">${mark('fail')}<span class="grow"><b>${t('failTitle')}</b><br>${t('failBody')}</span><button class="btn small primary" data-act="retry">${mark('retry')} ${t('retry')}</button></div>` : `<div class="muted" style="margin-top:10px">${S.prog >= 100 ? '' : (S.prog < 12 ? t('estimating') : left + '% ' + t('left'))}</div>`}`;
  },
  doneBlock() {
    return `<div style="display:flex;gap:8px"><input id="q" placeholder="${t('searchPh')}" style="flex:1;min-height:48px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);color:var(--text);padding:0 18px;font:inherit"><button class="btn primary" data-act="search">${t('searchBtn')}</button></div>
      ${S.searchDone ? `<div class="list view" style="margin-top:10px"><div class="muted">${t('resultsFor')}</div>${[1, 2, 3].map((i) => `<div class="row"><span class="grow"><b>${t('r' + i)}</b><small>${t('r' + i + 's')}</small></span></div>`).join('')}</div>` : ''}
      <h3 style="margin-top:16px">${t('askTitle')}</h3><div class="list">${[1, 2, 3].map((i) => `<div class="row" style="min-height:44px">“${t('ask' + i)}”</div>`).join('')}</div>`;
  },
};

function navigate(d) { const l = stepList(); const i = l.indexOf(STEPS[S.step]) + d; S.step = STEPS.indexOf(l[Math.max(0, Math.min(l.length - 1, i))]); if (STEPS[S.step] === 'progress') startProgress(); render(); }
let timer = null;
function startProgress() { clearInterval(timer); S.prog = 0; S.failed = false; S.paused = false; timer = setInterval(() => { if (S.paused || S.failed) return; S.prog = Math.min(100, S.prog + 2); if (S.failDemo && S.prog >= 55 && !S.failRetried) { S.failed = true; } if (S.prog >= 100) { clearInterval(timer); setTimeout(() => { if (STEPS[S.step] === 'progress') navigate(1); }, 1200); } soft(); }, 160); }
function soft() { const c = document.querySelector('[data-live]'); if (c) c.innerHTML = blocks.progressBlock(); }
function toggleSet(set, v) { set.has(v) ? set.delete(v) : set.add(v); }
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act, v = b.dataset.v;
  if (a === 'next') navigate(1); else if (a === 'open') S.open = S.open === v ? '' : v; else if (a === 'back') navigate(-1);
  else if (a === 'choice') S.choice = v; else if (a === 'toggle') S[b.dataset.k] = !S[b.dataset.k];
  else if (a === 'drive') S[b.dataset.k] = v; else if (a === 'tool') S.tools[v] = !S.tools[v];
  else if (a === 'cap') S.capOn = true; else if (a === 'period') S.period = v;
  else if (a === 'histTool') { const h = HIST.find((x) => x.id === v); const s = S.histSel[v] || new Set(); S.histSel[v] = s.size ? new Set() : new Set(h.projects.map((p) => p[0])); }
  else if (a === 'histProj') { const s = S.histSel[b.dataset.t] || (S.histSel[b.dataset.t] = new Set()); toggleSet(s, v); }
  else if (a === 'retry') { S.failRetried = true; S.failed = false; }
  else if (a === 'pause') S.paused = !S.paused; else if (a === 'bg') { S.step = STEPS.indexOf('done'); }
  else if (a === 'search') S.searchDone = true; else if (a === 'noop') return; else if (a === 'openSet') S.changeOpen = S.changeOpen === v ? '' : v;
  else if (a === 'goto') { S.step = STEPS.indexOf(v); if (v === 'progress') startProgress(); }
  render();
});
document.addEventListener('click', (e) => { const g = e.target.closest('[data-set]'); if (!g) return; if (g.dataset.set === 'reset') return resetState(); const [k, v] = g.dataset.set.split('='); S[k] = v === 'true' ? true : v === 'false' ? false : v; if (k === 'existing' && !stepList().includes(STEPS[S.step])) S.step = STEPS.indexOf('found'); applyEnv(); if (k === 'failDemo') S.failRetried = false; render(); });
function applyEnv() { document.documentElement.dataset.theme = S.theme; document.documentElement.dataset.motion = S.motion; document.documentElement.lang = S.lang; }
function demoBar() { const seg = (k, vals) => `<span class="seg">${vals.map(([v, l]) => `<button aria-pressed="${String(S[k]) === v}" data-set="${k}=${v}">${l}</button>`).join('')}</span>`;
  return `<div class="demo-bar"><b>${document.title}</b>${seg('lang', [['ko', '한국어'], ['en', 'English']])}${seg('theme', [['light', 'Light'], ['dark', 'Dark']])}${seg('motion', [['on', 'Motion'], ['reduce', 'Reduce motion']])}${seg('existing', [['false', 'Nothing installed'], ['true', 'Has gbrain + chats']])}${seg('small', [['false', 'Window'], ['true', 'Small window']])}<span class="seg"><button data-set="reset">Reset</button></span>${seg('failDemo', [['false', 'Install OK'], ['true', 'Install fails once']])}<span class="muted">Mockup · made-up data</span></div>`; }
function mountFlow(renderWin) { loadState(); window.render = function () { applyEnv(); saveState(); document.body.innerHTML = demoBar() + `<div class="stage">${renderWin()}</div>`; if (STEPS[S.step] === 'progress' && !timer) startProgress(); }; render(); }

document.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.target.closest('input,button,select,textarea')) return; const p = document.querySelector('.btn.primary:not([disabled])'); if (p) p.click(); });
const win = (inner) => `<div class="win${S.small ? ' small' : ''}" role="main">${inner}</div>`;

// One screen = one decision. Returns what every direction draws in its own frame.
const BTN = { ko: { found: '이대로 계속', where: '이 위치로 정하기', c_copy: '복사해서 가져오기', c_keep: '그대로 쓰기', c_remote: '원격 gbrain 쓰기', c_empty: '빈 상태로 시작', hist1: '고른 대화 가져오기', hist0: '대화는 건너뛰기', tools: '연결하고 설치 시작', plan: '설치 시작', open: '대시보드 열기' }, en: { found: 'Continue', where: 'Use this location', c_copy: 'Bring a copy', c_keep: 'Use it in place', c_remote: 'Use remote gbrain', c_empty: 'Start empty', hist1: 'Import chosen chats', hist0: 'Skip past chats', tools: 'Connect and install', plan: 'Start install', open: 'Open dashboard' } };
function stepContent(id) {
  const b = (k) => BTN[S.lang][k];
  switch (id) {
    case 'welcome': return { title: t('welcomeTitle'), lead: t('welcomeBody'), html: '', primary: t('start') };
    case 'found': return { title: S.existing ? t('foundTitle') : t('freshTitle'), lead: S.existing ? t('foundBody') : t('freshBody'), html: blocks.foundList() + `<div class="note" style="margin-top:12px">${mark('progress')}<span>${t('installsNote')}</span></div>`, primary: b('found') };
    case 'where': return { title: t('whereTitle'), lead: t('whereBody'), html: blocks.whereBlock(), primary: b('where') };
    case 'brain': return { title: t('brainTitle'), lead: t('brainBody'), html: blocks.brainChoices(), primary: b('c_' + S.choice) };
    case 'history': return { title: t('historyTitle'), lead: t('historyBody'), html: blocks.historyBlock(), primary: histSelCount() ? b('hist1') : b('hist0'), disabledPrimary: histSelCount() && !S.capOn };
    case 'tools': return { title: t('toolsTitle'), lead: t('toolsBody'), html: blocks.toolsBlock(), primary: b('tools') };
    case 'progress': return { title: t('progTitle'), lead: t('progBody'), html: `<div data-live>${blocks.progressBlock()}</div>`, primary: null };
    case 'done': return { title: t('doneTitle'), lead: t('doneBody'), html: blocks.doneBlock(), primary: b('open') };
  }
}
const footer = (id, extra = '') => { const c = stepContent(id); if (id === 'welcome') return ''; const first = stepList().indexOf(id) === 0; return `<div style="display:flex;gap:12px;align-items:center;padding:16px 32px;border-top:1px solid var(--border)">${first || id === 'progress' || id === 'done' ? '' : `<button class="btn" data-act="back">${t('back')}</button>`}<span style="flex:1">${extra}</span>${id === 'progress' ? `<button class="btn" data-act="pause">${S.paused ? t('resume') : t('pause')}</button><button class="btn primary" data-act="bg">${t('background')}</button>` : c.primary ? `<button class="btn primary" data-act="next" ${c.disabledPrimary ? 'disabled style="opacity:.5"' : ''}>${c.primary}</button>` : ''}</div>`; };
