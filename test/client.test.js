/**
 * 客户端半侧的静态契约 + 渲染冒烟测试。
 *
 * 没有浏览器、没有 DOM、没有 React：用一个极小的假 React 把侧栏区域跑一遍，验证七件事——
 *   1. 只注册 `sidebar.workspaces` 一个槽，并用 priority -1 遮盖内置浏览器；
 *   2. 「任务」直接按天列会话（今天 / 昨天 / YYYY-MM-DD），不需要展开；
 *   3. 「任务」的 ＋ 建一条**没有工作区**的会话（sessions.create({cwd}) → openSession）；
 *   4. 每个工作区行尾都有 ＋，点在它上面是在这个工作区里新建会话（startSession(workspaceId)）；
 *   5. 会话行首有状态点（running / done / pending / idle），颜色走 DSH 令牌；
 *   6. 「项目」标题与工作区行都有文件夹图标（DSH 图标集优先，拿不到退回自带 SVG）；
 *   7. 样式表用 DSH 的令牌与几何。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

/** `__ModuleLoader__.load` 收到的包定义。 */
let loaded

/**
 * 造一个假 React。
 * @returns {object} 假 React。
 */
function makeReact() {
  const element = (type, props, children) => ({ type, props: props ?? {}, children })
  return {
    createElement(type, props, ...children) {
      return element(type, props, children.flat(Number.POSITIVE_INFINITY))
    },
    useState(initial) {
      const value = typeof initial === 'function' ? initial() : initial
      return [value, () => {}]
    },
    useEffect() {},
    useCallback(fn) {
      return fn
    },
    useMemo(fn) {
      return fn()
    },
    useRef(value) {
      return { current: value }
    },
  }
}

/**
 * 遍历假元素树，收集所有文本。
 * @param {unknown} node - 节点。
 * @param {string[]} [out] - 收集器。
 * @returns {string[]} 文本数组。
 */
function collectText(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  for (const child of node.children ?? []) collectText(child, out)
  return out
}

/**
 * 遍历假元素树，按类型收集节点。
 * @param {unknown} node - 节点。
 * @param {string} type - 节点类型。
 * @param {object[]} [out] - 收集器。
 * @returns {object[]} 命中的节点。
 */
function collectByType(node, type, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) collectByType(child, type, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (node.type === type) out.push(node)
  for (const child of node.children ?? []) collectByType(child, type, out)
  return out
}

/**
 * 一个 span 是不是工作区行的「文件夹格」。
 * 展开 / 装着当前会话时会多挂一个 `is-active`（蓝色），所以不能只认 `=== 'tsb-folder'`。
 * @param {object} node - 假元素。
 * @returns {boolean} 是不是文件夹格。
 */
function isFolderSpan(node) {
  return (
    node !== null &&
    typeof node === 'object' &&
    node.type === 'span' &&
    typeof node.props?.className === 'string' &&
    /^tsb-folder(\s|$)/.test(node.props.className)
  )
}

/** 本地时区的 YYYY-MM-DD（与插件的 dayKey 同一算法）。 */
function dayKey(time) {
  const date = new Date(time)
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const TODAY = dayKey(Date.now())
const YESTERDAY = (() => {
  const date = new Date()
  date.setDate(date.getDate() - 1)
  return dayKey(date.getTime())
})()

/** 客户端会话快照的假数据。 */
const SESSION_SUMMARIES = {
  'session-aaaa1111': {
    displayTitle: '聊聊登录重构',
    running: true,
    updatedAt: Date.now() - 60_000,
    projectionValues: { title: null },
  },
  'session-bbbb2222': {
    displayTitle: '1-tedb612',
    running: false,
    updatedAt: Date.now() - 7_200_000,
    projectionValues: { title: '昨天那条' },
  },
  'session-cccc3333': {
    displayTitle: '别的项目会话',
    running: false,
    updatedAt: Date.now() - 90_000_000,
    projectionValues: { title: null },
  },
  'session-dddd4444': {
    displayTitle: '归档的老会话',
    running: false,
    updatedAt: Date.now() - 200_000_000,
    projectionValues: { title: '归档的老会话' },
  },
  'session-eeee5555': {
    displayTitle: '远程搜到的',
    running: false,
    updatedAt: Date.now() - 300_000_000,
    projectionValues: { title: '远程搜到的' },
  },
  // v0.12：用「指令」开的会话——没有持久标题，DSH 的 displayTitle 退回 cwd 目录名（项目名）。
  'session-ffff6666': {
    id: 'session-ffff6666',
    displayTitle: 'dsh-skill-nudge',
    cwd: 'F:\\ssdwork\\vscode\\work\\zs\\work\\plugins\\dsh-skill-nudge',
    running: false,
    updatedAt: Date.now() - 3_600_000,
    projectionValues: { title: null },
  },
  // 同一条会话的「很久以前建的」版本：updatedAt 停在创建时刻，靠 Host 的 activityAt 纠偏。
  'session-gggg7777': {
    id: 'session-gggg7777',
    displayTitle: 'dsh-skill-nudge',
    cwd: 'F:\\ssdwork\\vscode\\work\\zs\\work\\plugins\\dsh-skill-nudge',
    running: false,
    updatedAt: Date.now() - 400_000_000,
    projectionValues: { title: null },
  },
  // 空白会话：还没发过第一句，标题该是「新会话」。
  'session-hhhh8888': {
    id: 'session-hhhh8888',
    displayTitle: 'dsh-skill-nudge',
    cwd: 'F:\\ssdwork\\vscode\\work\\zs\\work\\plugins\\dsh-skill-nudge',
    running: false,
    blank: true,
    updatedAt: Date.now() - 120_000,
    projectionValues: { title: null },
  },
}

/** uiSession 的假状态：会话 id → {running, pendingInteraction, completionUnread}。 */
const SESSION_STATUSES = new Map([
  ['session-aaaa1111', { running: true, pendingInteraction: undefined, completionUnread: false }],
  ['session-bbbb2222', { running: false, pendingInteraction: undefined, completionUnread: true }],
  ['session-cccc3333', { running: false, pendingInteraction: 'approval', completionUnread: false }],
])

/** 一份和 Host `state` 同形的状态。 */
function fixtureState() {
  return {
    generatedAt: Date.now(),
    tasksRoot: 'C:\\Users\\17915\\.dsh\\tasks',
    taskWorkspaceId: 'w-tasks',
    cwd: 'C:\\Users\\17915\\.dsh\\tasks',
    canCreate: true,
    layout: { dayFormat: 'YYYY-MM-DD', sessionLog: 'session.v4.jsonl.zstd' },
    dayGroups: [
      {
        day: TODAY,
        sessions: [
          { id: 'session-aaaa1111', day: TODAY, createdAt: 1, live: true, archived: true },
          { id: 'session-bbbb2222', day: TODAY, createdAt: 2, live: false, archived: true },
        ],
      },
      { day: YESTERDAY, sessions: [{ id: 'session-cccc3333', day: YESTERDAY, createdAt: 3, live: false, archived: true }] },
    ],
    sessions: [],
    workspaces: [
      {
        id: 'w-plain',
        title: '我的项目',
        path: 'F:\\ssdwork\\vscode\\work',
        order: 0,
        sessionIds: ['session-cccc3333'],
        live: [],
      },
    ],
    totals: { sessions: 3, days: 2, workspaces: 1, workspaceSessions: 1 },
  }
}

/** 假图标集：只关心「有没有用上 DSH 自己的图标」，图形本身无所谓。 */
const FAKE_PRIMITIVES = {
  IconFolderCloseRegular: 'IconFolderCloseRegular',
  IconFolderOpenRegular: 'IconFolderOpenRegular',
  IconTriangleRightFillRegular: 'IconTriangleRightFillRegular',
  IconSearchOutlineRegular: 'IconSearchOutlineRegular',
  IconEllipsisOutlineRegular: 'IconEllipsisOutlineRegular',
}

/** 客户端半侧允许 require 的平台模块（DSH 共享模块表里的那几个）。 */
const PLATFORM_MODULES = ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives']

/** 安装 window / document / fetch 桩并载入 client.js。 */
async function bootstrap(options = {}) {
  const primitives = options.primitives !== false
  const moduleUrl = options.moduleUrl ?? '../client.js'
  const slots = []
  const dictionaries = []
  const styles = []
  const hostCalls = []
  const react = makeReact()

  // 全局桩单独装一份：同一进程里（--test-isolation=none）别的测试文件也会 bootstrap
  // 一遍、把 globalThis.document 换成它自己的——那样本实例 apply 时画出去的样式就落进
  // 别人的 styles 数组了。用例在 apply / 读样式前先调 useDom() 装回自己这份。
  const installDom = () => {
    globalThis.window = { __ModuleLoader__: { load(definition) { loaded = definition } } }
    globalThis.document = {
      createElement() {
        return { textContent: '', setAttribute() {}, remove() {} }
      },
      head: { appendChild(node) { styles.push(node) } },
      // 弹出菜单走 createPortal 挂到 body：假 React 里原样返回，树形不变。
      body: {},
    }
    globalThis.fetch = async (url) => {
      const method = String(url).replace(/^.*task-folders\/api\//, '')
      hostCalls.push(method)
      if (method === 'newTaskSession') {
        return { ok: true, status: 200, json: async () => ({ ok: true, value: { cwd: 'C:\\Users\\17915\\.dsh\\tasks', exists: true } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, value: {} }) }
    }
  }
  installDom()

  await import(moduleUrl)
  assert.equal(loaded.id, 'dsh-task-folders')

  const created = []
  const started = []
  const connected = []
  const opened = []
  const archiveCalls = []
  // `retainedBy.mainView` 是内置侧栏认「当前这条会话」的字段：只给 options.current 那一条置 1，
  // 其余置 0，`ids` 顺序照旧。没传 options.current 时没有任何一条是「当前」。
  const current = typeof options.current === 'string' ? options.current : undefined
  const summaries = Object.fromEntries(
    Object.entries(SESSION_SUMMARIES).map(([id, row]) => [
      id,
      { ...row, id, retainedBy: { mainView: id === current ? 1 : 0 } },
    ]),
  )
  const ctx = {
    effect(fn) {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    get(name) {
      if (name === 'sessions') {
        return {
          list: {
            getSnapshot: () => ({ ids: Object.keys(summaries), byId: summaries, phase: 'ready' }),
            subscribe: () => () => {},
          },
          create: async (opts) => {
            created.push(opts)
            return 'session-newly-created'
          },
        }
      }
      if (name === 'uiSession') {
        return {
          sessionStatus: {
            getSnapshot: () => SESSION_STATUSES,
            subscribe: () => () => {},
          },
        }
      }
      if (name === 'uiWorkspace') {
        return {
          openSession: (id) => opened.push(id),
          startSession: (workspaceId) => started.push(workspaceId),
          connectWorkspace: async (workspaceId) => {
            connected.push(workspaceId)
            return 'session-workspace-blank'
          },
          pickDirectory: async () => '',
          // v0.5：会话归档走的就是这两条（与内置侧栏同一条路）。
          archiveSession: async (id, options) => {
            archiveCalls.push(['archive', id, options])
          },
          unarchiveSession: async (id) => {
            archiveCalls.push(['unarchive', id, undefined])
          },
        }
      }
      if (name === 'workspaces') {
        return {
          list: {
            getSnapshot: () => ({
              items: [
                {
                  workspaceId: 'w-plain',
                  path: 'F:\\ssdwork\\vscode\\work',
                  title: '我的项目',
                  createdAt: '2026-01-01T00:00:00.000Z',
                  updatedAt: '2026-01-01T00:00:00.000Z',
                  sessionIds: ['session-cccc3333'],
                },
              ],
              archivedSessionIds: [],
              pinnedSessionIds: [],
              state: 'idle',
              phase: 'ready',
              error: null,
            }),
            subscribe: () => () => {},
          },
          create: async () => ({}),
        }
      }
      return undefined
    },
    slots: {
      inject(name, callback) {
        callback()
        return () => {}
      },
      register(definition, Component) {
        slots.push({ definition, Component })
        return { definition, Component }
      },
    },
    locale: {
      register(namespace, id, dict) {
        dictionaries.push({ namespace, id, dict })
        return () => {}
      },
      bind() {
        const zhDict = dictionaries.find((entry) => entry.id === 'zh')?.dict ?? {}
        return (key) => zhDict[key] ?? key
      },
    },
  }

  const module = loaded.factory((name) => {
    assert.ok(PLATFORM_MODULES.includes(name), `客户端半侧只允许 require 平台模块：${name}`)
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node }
    // `primitives: false` 模拟老版本 DSH：共享模块表里没有这个包（require 直接抛）。
    if (!primitives) throw new Error(`module not found: ${name}`)
    return FAKE_PRIMITIVES
  })
  return { module, slots, dictionaries, styles, ctx, react, created, started, connected, opened, hostCalls, archiveCalls, useDom: installDom }
}

const client = await bootstrap()

/**
 * 用一份状态渲染某个客户端半侧实例的侧栏区域，返回假元素树。
 * @param {object} bundle - `bootstrap()` 的返回值。
 * @param {object} state - Host 状态。
 * @param {{wide?: boolean, expandSidebar?: Function}} [props] - 区域 props。
 * @param {Record<number, unknown>} [extra] - 覆盖其它 useState 初值（按 hook 序号）。
 * @param {Array<[number, unknown]>} [calls] - 传进来就记下每次 setState（假 React 不重渲染，只记意图）。
 * @returns {object} React 元素树。
 */
function renderFrom(bundle, state, props = { wide: true }, extra = {}, calls) {
  const Component = bundle.slots.find((slot) => slot.definition.name === 'sidebar.workspaces').Component
  const React = bundle.react
  const originalUseState = React.useState
  const fixture = { 0: state, ...extra }
  let hookIndex = 0
  React.useState = (initial) => {
    const slot = hookIndex
    hookIndex += 1
    const value = slot in fixture ? fixture[slot] : typeof initial === 'function' ? initial() : initial
    const setter = (next) => {
      if (!Array.isArray(calls)) return
      calls.push([slot, typeof next === 'function' ? next(value) : next])
    }
    return [value, setter]
  }
  try {
    let tree = Component(props)
    let guard = 0
    while (tree !== null && typeof tree === 'object' && typeof tree.type === 'function' && guard < 8) {
      tree = tree.type(tree.props)
      guard += 1
    }
    return tree
  } finally {
    React.useState = originalUseState
  }
}

/**
 * 用默认实例渲染（绝大多数用例）。
 * @param {object} state - Host 状态。
 * @param {{wide?: boolean, expandSidebar?: Function}} [props] - 区域 props。
 * @param {Record<number, unknown>} [extra] - 覆盖其它 useState 初值（按 hook 序号）。
 * @param {Array<[number, unknown]>} [calls] - 传进来就记下每次 setState（按 hook 序号）。
 * @returns {object} React 元素树。
 */
function render(state, props, extra, calls) {
  return renderFrom(client, state, props, extra, calls)
}

test('注册三个槽：sidebar.workspaces（priority -1 遮盖）、settings.section「技能」页、对话流「编辑重发」', () => {
  // 别的测试文件可能已经把 globalThis.document 换成它自己的桩了：装回本实例这份再 apply，
  // 否则样式表会落进别人的 styles 数组（下面的样式用例就什么都读不到）。
  client.useDom()
  client.module.apply(client.ctx)

  assert.equal(client.slots.length, 3, '侧栏浏览区 + 设置里的技能页 + 对话流回合尾部的「编辑重发」')
  const sidebar = client.slots.find((slot) => slot.definition.name === 'sidebar.workspaces')
  assert.equal(sidebar.definition.priority, -1, 'single 槽必须用更低 priority 遮盖')
  const settings = client.slots.find((slot) => slot.definition.name === 'settings.section')
  assert.equal(settings.definition.id, 'skills')
  assert.equal(settings.definition.order, 18, '插在内置插件 (15) 与 Agent 预设 (20) 之间')
  assert.equal(settings.definition.label(), '技能')
  assert.equal(typeof settings.Component, 'function')
  const resend = client.slots.find((slot) => slot.definition.name === 'conversation.chat.turnTail')
  assert.equal(resend.definition.id, 'edit-resend')
  assert.equal(resend.definition.locale, 'taskFolders', '文案走插件自己的词典')
  assert.equal(typeof resend.definition.label, 'function')
  assert.equal(resend.definition.label(), '编辑重发')
  assert.equal(typeof resend.Component, 'function')
})

test('Client 显式注入侧栏读取的服务，避免 DSH 0.3 服务代理在未 inject 时抛错', () => {
  assert.deepEqual(client.module.inject, ['slots', 'locale', 'uiSession.sessionStatus'])
})

test('注入 zh / en 词典与令牌化样式表（含状态点与按天分隔）', () => {
  assert.deepEqual(client.dictionaries.map((entry) => entry.id).sort(), ['en', 'zh'])
  for (const entry of client.dictionaries) {
    assert.equal(entry.namespace, 'taskFolders')
    assert.equal(typeof entry.dict.project, 'string')
    assert.equal(typeof entry.dict.today, 'string')
    assert.equal(typeof entry.dict.newSessionIn, 'string')
    assert.equal(typeof entry.dict.skillsNav, 'string')
    assert.equal(typeof entry.dict.skillsIntro, 'string')
    assert.equal(typeof entry.dict.skillsUpload, 'string')
    assert.equal(typeof entry.dict.recent, 'string')
    assert.equal(typeof entry.dict.recentMore, 'string')
    assert.equal(typeof entry.dict.collapseAll, 'string', 'v0.16：顶部那颗按钮的文案两语都要有')
  }
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-root/)
  assert.match(css, /\.tsk-section/, '设置里的技能页有独立样式')
  assert.match(css, /\.tsk-tab\[data-active='true'\]::after/, '分类页签用内置设置页同款下划线')
  assert.match(css, /\.tsk-overlay \{[^}]*position: fixed/, '上传 / 详情用浮层，不挤设置页布局')
  assert.match(css, /\.tsk-btn\.is-primary \{[^}]*--dsw-alias-label-primary-foreground/, '主按钮前景走反色令牌，深色主题下白字不会被近白底吞掉')
  assert.match(css, /\.tsk-drop\.is-over/, '拖放悬停有反馈')
  assert.match(css, /var\(--dsw-alias-label-primary\)/, '颜色必须走 DSH 令牌')
  assert.match(css, /\.tsb-day/, '按天分隔的小标题')
  assert.match(css, /\.tsb-folder\b/, '工作区行的文件夹图标')
  assert.match(
    css,
    /\.tsb-row \.tsb-folder\.is-active \{[^}]*--dsw-alias-state-business-primary/,
    '打开着的文件夹用内置 folderActive 同款蓝色（business-primary）',
  )
  assert.match(css, /\.tsb-caption-icon\b/, '「项目」标题的文件夹图标')
  // 缩进台阶：组标题往左顶，子项右移一格，层级才看得出来
  assert.match(css, /\.tsb-group \{[^}]*padding: 0 8px 0 2px/, '任务 / 工作区组标题左对齐到最外层')
  assert.match(css, /\.tsb-caption \{[^}]*padding: 2px 8px 4px 2px/, '「项目」标题与组标题同一条竖线')
  assert.match(css, /\.tsb-row \{[^}]*var\(--tsb-indent, 10px\)/, '工作区行比组标题右移一格')
  assert.match(css, /\.tsb-day \{[^}]*var\(--tsb-indent, 10px\)/, '按天小标题与工作区行同一条竖线')
  assert.match(css, /\.tsb-dot\[data-state="running"\][^}]*--dsw-alias-state-success-primary/, '运行中用 success 令牌')
  assert.match(css, /\.tsb-dot\[data-state="pending"\][^}]*--dsw-alias-state-warn-primary/, '待确认用 warn 令牌')
  assert.match(css, /var\(--dsw-radius-md\)/, '圆角要用 DSH 的 radius 令牌')
  assert.match(css, /var\(--dsw-alias-interactive-bg-hover\)/, 'hover 要用 DSH 的交互令牌')
  assert.doesNotMatch(css, /rgba\(127,\s*127,\s*127/, '不要自造半透明灰')
})

test('「项目」标题与工作区行都带文件夹图标（DSH 图标集）', () => {
  const tree = render(fixtureState())

  const caption = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-caption')
  assert.ok(caption, '侧栏顶上那行「项目」')
  assert.equal(caption.children[0].type, 'IconFolderCloseRegular', '「项目」前面是 DSH 的文件夹图标')
  assert.equal(caption.children[0].props.size, 14)
  assert.equal(caption.children[0].props.className, 'tsb-caption-icon')
  assert.match(collectText(caption).join(''), /^项目/, '图标不占文本（后面可以跟活动数量）')

  const folders = collectByType(tree, 'span').filter(isFolderSpan)
  assert.equal(folders.length, 1, '每个工作区行一个文件夹图标')
  assert.equal(folders[0].children[0].type, 'IconFolderCloseRegular', '收着的工作区是闭合文件夹')

  // 展开后换成打开的文件夹（和 DSH 自己一样）：expanded 是第 7 个 useState（序号 6）
  const expandedTree = render(fixtureState(), { wide: true }, { 6: new Set(['ws:w-plain']) })
  const expandedFolders = collectByType(expandedTree, 'span').filter(isFolderSpan)
  assert.equal(expandedFolders[0].children[0].type, 'IconFolderOpenRegular', '展开的工作区是打开文件夹')
})

test('打开着的文件夹染蓝：内置 `.folderActive` 的 business-primary', async () => {
  // 1) 收着、也没有「当前会话」→ 不挂高亮
  const idle = collectByType(render(fixtureState()), 'span').filter(isFolderSpan)
  assert.equal(idle[0].props.className, 'tsb-folder', '收着且不是当前项目：不挂 is-active')

  // 2) 展开 = 打开文件夹 → 蓝（这一版补的就是这个；内置是 .wnFoaW_folderActive）
  const open = collectByType(render(fixtureState(), { wide: true }, { 6: new Set(['ws:w-plain']) }), 'span').filter(
    isFolderSpan,
  )
  assert.equal(open[0].props.className, 'tsb-folder is-active', '打开着的文件夹挂 is-active')
  assert.equal(open[0].children[0].type, 'IconFolderOpenRegular', '图标同样是打开的那个')

  // 3) 收着、但里面正开着会话 → 也亮（内置：祖先工作区折起来照样高亮）
  const activeClient = await bootstrap({ current: 'session-cccc3333', moduleUrl: '../client.js?current-project' })
  activeClient.module.apply(activeClient.ctx)
  const collapsed = collectByType(renderFrom(activeClient, fixtureState()), 'span').filter(isFolderSpan)
  assert.equal(collapsed[0].props.className, 'tsb-folder is-active', '当前会话所在的工作区收着也高亮')
  assert.equal(collapsed[0].children[0].type, 'IconFolderCloseRegular', '没展开就还是闭合图标')

  // 4) 当前会话属于别处（任务区）→ 这个工作区不该亮
  const otherClient = await bootstrap({ current: 'session-aaaa1111', moduleUrl: '../client.js?other-project' })
  otherClient.module.apply(otherClient.ctx)
  const other = collectByType(renderFrom(otherClient, fixtureState()), 'span').filter(isFolderSpan)
  assert.equal(other[0].props.className, 'tsb-folder', '别的会话不该点亮这个工作区')
})

test('顶部「项目」行在滚动区之外：.tsb-top 常驻，列表自己滚', () => {
  const tree = render(fixtureState())
  const root = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-root')
  assert.ok(root, '侧栏根容器')

  const kids = root.children.filter((node) => node !== null && typeof node === 'object' && node.type === 'div')
  assert.deepEqual(
    kids.map((node) => node.props.className),
    ['tsb-top', 'tsb-scroll'],
    '根下两段：常驻头在前，滚动区在后',
  )

  const [top, scroll] = kids
  const caption = collectByType(top, 'div').find((node) => node.props.className === 'tsb-caption')
  assert.ok(caption, '「项目」行归 .tsb-top 管，不随列表滚')
  assert.equal(
    collectByType(scroll, 'div').filter((node) => node.props.className === 'tsb-caption').length,
    0,
    '滚动区里不该再有这一行',
  )

  // 搜索框同样常驻：搜索时输入框不能被结果滚走（searchOpen 是第 9 个 useState，序号 8）
  const searchingTree = render(fixtureState(), undefined, { 8: true })
  const searchingTop = collectByType(searchingTree, 'div').find((node) => node.props.className === 'tsb-top')
  assert.ok(
    collectByType(searchingTop, 'div').some((node) => node.props.className === 'tsb-search'),
    '搜索框也在常驻头里',
  )
})

test('折叠指示用 DSH 图标集的细 chevron（不再是 9px 的文字 ▸），与文件夹共用一格', () => {
  const tree = render(fixtureState())
  const chevrons = collectByType(tree, 'span').filter((node) => typeof node.props.className === 'string' && node.props.className.startsWith('tsb-chev'))
  assert.equal(chevrons.length, 4, '最近组 / 任务组 / 工作区组 / 每个工作区行各一个')
  for (const chevron of chevrons) {
    assert.equal(chevron.children[0].type, 'IconTriangleRightFillRegular', '折叠指示来自 DSH 图标集')
  }
  assert.equal(collectText(tree).includes('▸'), false, '不再用文字三角')

  // 展开态只靠 .is-open 旋转，图形本身不换
  const expandedTree = render(fixtureState(), { wide: true }, { 6: new Set(['ws:w-plain']) })
  const expandedRowChevron = collectByType(expandedTree, 'span').find((node) => node.props.className === 'tsb-chev is-open' && node.children[0]?.type === 'IconTriangleRightFillRegular')
  assert.ok(expandedRowChevron, '展开的工作区行把三角转 90°（CSS 里 .is-open）')

  // 文件夹与三角同一格换来换去，靠样式表里的 hover 规则，而不是两个一起画
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-row \.tsb-chev \{ display: none;/, '行里的三角平时不占位')
  assert.match(css, /\.tsb-row:hover \.tsb-chev,[^{]*\{ display: inline-flex; \}/, '鼠标进来才換成三角')
  assert.match(css, /\.tsb-row:hover \.tsb-folder,[^{]*\{ display: none; \}/, '这时候把文件夹收起来')
  assert.doesNotMatch(css, /font-size: 9px/, '文字三角的字号规则一并去掉')
})

test('顶部「项目」行有一颗「全部折叠」：一次把九处开合收干净，不碰搜索与视图口径', () => {
  const calls = []
  const tree = render(
    fixtureState(),
    { wide: true },
    {
      // 先把几处摆成「开着」：折叠若真清了，它们该被写回收起态。
      6: new Set(['ws:w-plain']),
      15: true,
      16: new Set(['ws:w-plain']),
      20: true,
      21: 25,
      22: true,
    },
    calls,
  )

  const actions = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-header-actions')
  assert.ok(actions, '标题右侧那一串动作')
  const buttons = actions.children.filter((node) => node !== null && typeof node === 'object' && node.type === 'button')
  assert.deepEqual(
    buttons.map((node) => node.props.title),
    ['全部折叠', '搜索会话', '视图选项'],
    '新按钮排在放大镜左边，⋯ 仍在最右',
  )

  const button = buttons[0]
  assert.equal(button.props['aria-label'], '全部折叠', '读屏念得出来')
  assert.equal(button.props.type, 'button', '不是 submit')
  const glyph = button.children[0]
  assert.equal(glyph.type, 'svg', 'DSH 图标集里没有 collapse-all，自绘双上箭头')
  assert.equal(glyph.props.className, 'tsb-collapse-all-glyph')
  assert.equal(glyph.props.width, 14, '与放大镜同尺寸')
  assert.equal(glyph.props['aria-hidden'], 'true', '图标不进无障碍树')

  assert.equal(calls.length, 0, '渲染本身不该写状态')
  button.props.onClick()

  const bySlot = new Map(calls)
  // 九处：4 tasksOpen / 5 workspacesOpen / 11 archivedProjectsOpen / 15 tasksExpanded /
  //       20 recentOpen / 21 recentShown / 22 olderProjectsOpen / 6 expanded / 16 wsExpanded
  assert.equal(bySlot.get(4), false, '任务组收起')
  assert.equal(bySlot.get(5), false, '工作区组收起')
  assert.equal(bySlot.get(11), false, '已归档项目组收起')
  assert.equal(bySlot.get(15), false, '任务区「展开其余 N 个会话」收起')
  assert.equal(bySlot.get(20), false, '「最近」收起')
  assert.equal(bySlot.get(22), false, '「更多 N 个项目」收起')
  assert.equal(bySlot.get(21), 5, '「查看更多」回页数初值（RECENT_LIMIT = 5），不是布尔假')
  for (const slot of [6, 16]) {
    const next = bySlot.get(slot)
    assert.ok(next instanceof Set, `第 ${slot} 号是 Set`)
    assert.equal(next.size, 0, '项目行 / 项目内「展开其余」全部折回')
  }

  for (const slot of [7, 8, 9, 13, 14]) {
    assert.equal(bySlot.has(slot), false, `不碰第 ${slot} 号（搜索词 / 搜索框 / 归档过滤 / 提示条 / 隐藏集）`)
  }
})

test('「全部折叠」只在有树的地方出现：窄条里不画', () => {
  const rail = render(fixtureState(), { wide: false, expandSidebar: () => {} })
  assert.equal(
    collectByType(rail, 'button').some((node) => node.props.title === '全部折叠'),
    false,
    '窄条里没有树可折，这颗按钮没必要占位',
  )
})

test('拿不到 DSH 图标集时退回自带的 SVG，侧栏照常渲染', async () => {
  // 老版本 DSH 的共享模块表里没有 primitives 包：require 抛错也不能把客户端半侧吃掉。
  const fallback = await bootstrap({ primitives: false, moduleUrl: '../client.js?without-primitives' })
  fallback.module.apply(fallback.ctx)

  const tree = renderFrom(fallback, fixtureState())
  const spans = collectByType(tree, 'span')
  const folderGlyphs = spans
    .filter((node) => node.props.className === 'tsb-folder')
    .map((node) => node.children[0])
  const chevronGlyphs = spans
    .filter((node) => typeof node.props.className === 'string' && node.props.className.startsWith('tsb-chev'))
    .map((node) => node.children[0])
  const caption = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-caption')

  assert.equal(folderGlyphs.length, 1, '工作区行的文件夹')
  assert.equal(chevronGlyphs.length, 4, '三个组标题（最近 / 任务 / 工作区）+ 工作区行的折叠指示')
  for (const icon of [caption.children[0], ...folderGlyphs, ...chevronGlyphs]) {
    assert.equal(icon.type, 'svg', '拿不到图标集就退回自带 SVG')
    assert.equal(icon.props.viewBox, '0 0 16 16')
    assert.equal(icon.props['aria-hidden'], 'true', '图标不进无障碍树')
    assert.equal(icon.props.fill, 'none', '都是描边图形')
    assert.equal(icon.props.stroke, 'currentColor', '颜色跟文字走（令牌在 CSS 里）')
  }
  assert.equal(caption.children[0].props.width, 14, '标题里的文件夹小一号')
  assert.equal(folderGlyphs[0].props.width, 16, '工作区行的文件夹')
  assert.equal(chevronGlyphs[0].props.width, 14, '折叠指示与 DSH 图标集同为 14px')
  assert.equal(chevronGlyphs[0].props.strokeWidth, 1, '细 chevron，不是实心三角')
  assert.match(collectText(tree).join(' | '), /我的项目/, '换兜底图标不影响其余渲染')
})

test('「任务」按天分隔列会话（今天/昨天 + 标题 + 状态点 + 时间）', () => {
  const tree = render(fixtureState())
  const text = collectText(tree).join(' | ')

  assert.match(text, /项目/)
  assert.match(text, /任务/)
  assert.match(text, /工作区/)
  assert.match(text, /今天/, '今天的会话归在「今天」底下')
  assert.match(text, /昨天/, '昨天的会话归在「昨天」底下')
  assert.match(text, /聊聊登录重构/, '会话标题来自快照 displayTitle')
  assert.match(text, /昨天那条/, '持久标题优先于 displayTitle')
  assert.match(text, /分钟|刚刚/, '要显示相对时间')

  // 行首状态点：running / done(unread) / pending 三种都来自 uiSession
  const dots = collectByType(tree, 'span').filter((node) => node.props.className === 'tsb-dot')
  const states = dots.map((dot) => dot.props['data-state'])
  assert.ok(states.includes('running'), '运行中的会话有状态点')
  assert.ok(states.includes('done'), '有新结果的会话有状态点')
  assert.ok(states.includes('pending'), '待确认的会话有状态点')

  const sessionButton = collectByType(tree, 'button').find((button) =>
    collectText(button).join('|').includes('聊聊登录重构'),
  )
  assert.ok(sessionButton, '会话行应可点（点开会话）')
  assert.equal(typeof sessionButton.props.onClick, 'function')
})

test('上级行标出「下面有任务在跑」：任务组 / 按天 / 工作区组 / 工作区行 / 顶部「项目」', () => {
  const tree = render(fixtureState())
  const marks = collectByType(tree, 'span').filter((node) => node.props.className === 'tsb-runmark')

  // 顺序：顶部「项目」→ 任务组 → 今天 → 昨天 → 工作区组 → 工作区行
  assert.equal(marks.length, 6, '每一层上级各一个标记')
  assert.deepEqual(
    marks.map((mark) => mark.props['data-state']),
    ['running', 'running', 'running', 'pending', 'pending', 'pending'],
    '有在跑的就是 running（success），只有等回话的是 pending（warn）',
  )

  const captionMark = marks[0]
  assert.equal(collectText(captionMark).join(''), '2', '顶部「项目」也带整体数量')
  assert.match(captionMark.props.title, /下面有 1 个任务在跑/, '汇总里有一条在跑')
  assert.match(captionMark.props.title, /下面有 1 个任务等你回话/, '也有一条在等回话')
  assert.match(captionMark.props.title, /聊聊登录重构|别的项目会话/, '悬停直接列出是哪几条')
  // session-cccc3333 同时出现在任务区与工作区（fixture 故意重叠）：按 id 去重，
  // 不然顶部会把同一条会话数两遍。
  assert.equal(
    (captionMark.props.title.match(/等你回话/g) ?? []).length,
    1,
    '同一会话在两层里只算一次',
  )

  const taskMark = marks[1]
  assert.equal(collectText(taskMark).join(''), '2', '任务组有两条在忙，带数量')
  assert.match(taskMark.props.title, /聊聊登录重构/)
  assert.match(taskMark.props['aria-label'], /任务在跑/)

  const todayMark = marks[2]
  assert.equal(collectText(todayMark).join(''), '1', '只有一条也要报数，不再只剩一个空点')
  assert.match(todayMark.props.title, /聊聊登录重构/, '今天的标记只说今天这条')

  const yesterdayMark = marks[3]
  assert.match(yesterdayMark.props.title, /别的项目会话/, '昨天那条在等回话')
  assert.doesNotMatch(yesterdayMark.props['aria-label'], /任务在跑/)
  assert.match(yesterdayMark.props['aria-label'], /等你回话/)

  const workspacesMark = marks[4]
  assert.equal(workspacesMark.props['data-state'], 'pending')
  assert.match(workspacesMark.props.title, /别的项目会话/, '工作区组汇总到具体工作区里的会话')

  const workspaceMark = marks[5]
  assert.match(workspaceMark.props.title, /别的项目会话/, '工作区行自己也要亮')
})

test('没有在跑 / 等回话的子孙时，上级行不挂标记', () => {
  const idle = {
    generatedAt: Date.now(),
    tasksRoot: 'C:\\Users\\17915\\.dsh\\tasks',
    taskWorkspaceId: 'w-tasks',
    cwd: 'C:\\Users\\17915\\.dsh\\tasks',
    canCreate: true,
    layout: { dayFormat: 'YYYY-MM-DD', sessionLog: 'session.v4.jsonl.zstd' },
    dayGroups: [
      { day: TODAY, sessions: [{ id: 'session-bbbb2222', day: TODAY, createdAt: 1, live: false, archived: true }] },
      { day: YESTERDAY, sessions: [{ id: 'session-eeee5555', day: YESTERDAY, createdAt: 2, live: false, archived: true }] },
    ],
    sessions: [],
    workspaces: [],
    totals: { sessions: 2, days: 2, workspaces: 0, workspaceSessions: 0 },
  }
  const tree = render(idle)
  assert.equal(
    collectByType(tree, 'span').filter((node) => node.props.className === 'tsb-runmark').length,
    0,
    '空闲 / 有新结果都不算「在跑」',
  )
})

test('会话从空闲变成跑着：重画后上级标记跟着出现（状态源订阅驱动 tick）', () => {
  const idleState = {
    generatedAt: Date.now(),
    tasksRoot: 'C:\\Users\\17915\\.dsh\\tasks',
    taskWorkspaceId: 'w-tasks',
    cwd: 'C:\\Users\\17915\\.dsh\\tasks',
    canCreate: true,
    layout: { dayFormat: 'YYYY-MM-DD', sessionLog: 'session.v4.jsonl.zstd' },
    dayGroups: [
      { day: TODAY, sessions: [{ id: 'session-bbbb2222', day: TODAY, createdAt: 1, live: false, archived: true }] },
    ],
    sessions: [],
    workspaces: [],
    totals: { sessions: 1, days: 1, workspaces: 0, workspaceSessions: 0 },
  }
  const countMarks = (tree) =>
    collectByType(tree, 'span').filter((node) => node.props.className === 'tsb-runmark').length

  assert.equal(countMarks(render(idleState)), 0, '空闲时上级不挂标记')

  const saved = SESSION_STATUSES.get('session-bbbb2222')
  SESSION_STATUSES.set('session-bbbb2222', { running: true, pendingInteraction: undefined, completionUnread: false })
  try {
    const running = render(idleState)
    assert.equal(countMarks(running), 3, '同一份数据重画：「项目」+ 任务组 + 今天各亮一个')
    const labels = collectByType(running, 'span')
      .filter((node) => node.props.className === 'tsb-runmark')
      .map((node) => node.props['aria-label'])
    for (const label of labels) assert.match(label, /任务在跑/)
  } finally {
    if (saved === undefined) SESSION_STATUSES.delete('session-bbbb2222')
    else SESSION_STATUSES.set('session-bbbb2222', saved)
  }
})

test('组折起来时上级标记照样亮着；窄栏（wide=false）也留一颗', () => {
  // tasksOpen / workspacesOpen 是第 5 / 第 6 个 useState（序号 4 / 5）：都折起来
  const collapsed = render(fixtureState(), { wide: true }, { 4: false, 5: false })
  const marks = collectByType(collapsed, 'span').filter((node) => node.props.className === 'tsb-runmark')
  assert.equal(marks.length, 3, '「项目」+ 任务组 + 工作区组各一个（工作区行被收起，不算）')
  assert.equal(
    collectByType(collapsed, 'div').filter((node) => node.props.className === 'tsb-day').length,
    0,
    '会话按天列表确实折起来了',
  )

  const rail = render(fixtureState(), { wide: false, expandSidebar: () => {} })
  assert.match(collectText(rail).join(' | '), /☰/)
  const railMarks = collectByType(rail, 'span').filter((node) =>
    String(node.props.className).startsWith('tsb-runmark'),
  )
  assert.equal(railMarks.length, 1, '窄条上只剩这一颗')
  assert.equal(railMarks[0].props['data-state'], 'running')
  assert.equal(railMarks[0].props.className, 'tsb-runmark is-dot', '窄条退回单点，不占胶囊宽度')
  assert.equal(collectText(railMarks[0]).join(''), '', '窄条不摆数字')
  assert.match(railMarks[0].props.title, /聊聊登录重构/)
})

test('「下面有任务在跑」标记的样式：胶囊 / 实心点 / 常显数字 / 状态令牌', () => {
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-runmark \{/, '标记有独立样式')
  assert.match(css, /\.tsb-runmark \{[^}]*height: 18px/, '胶囊比原来的 8px 圆环更有体量')
  assert.match(css, /\.tsb-runmark \{[^}]*--dsw-alias-state-success-tertiary/, '在跑 = success tertiary 底色')
  assert.match(css, /\.tsb-runmark \{[^}]*--dsw-alias-label-primary/, '数字走 label-primary，浅色/深色都读得清')
  assert.match(css, /\.tsb-runmark::before \{[^}]*background: var\(--dsw-alias-state-success-primary\)/, '实心点用 success 主色')
  assert.match(css, /\.tsb-runmark\[data-state="pending"\] \{[^}]*--dsw-alias-state-warn-tertiary/, '等回话 = warn tertiary 底色')
  assert.match(css, /\.tsb-runmark\[data-state="pending"\]::before \{[^}]*--dsw-alias-state-warn-primary/, '等回话 = warn 主色实心点')
  assert.match(css, /\.tsb-runmark::before \{[^}]*animation: tsb-pulse/, '复用状态点的脉冲')
  assert.match(css, /\.tsb-runmark\.is-dot \{/, '窄条退回单点')
  assert.match(css, /\.tsb-day \.tsb-runmark \{[^}]*height: 16px/, '按天小标题的胶囊小一号')
  assert.match(css, /\.tsb-day \{[^}]*display: flex/, '按天小标题要能横排「今天 + 标记」')
})

test('「任务」的 ＋ 在任务默认工作区里起会话（connectWorkspace），不碰私有 sessions.create', async () => {
  const tree = render(fixtureState())
  const plusButtons = collectByType(tree, 'button').filter((button) => collectText(button).join('') === '＋')
  assert.equal(plusButtons.length, 3, '任务组一个、工作区组一个、每个工作区行一个')
  assert.equal(plusButtons[0].props.title, '新建会话', '任务组 ＋ = 直接建会话')
  assert.equal(plusButtons[0].props.disabled, false, 'Host 给了任务工作区，就能建')

  await plusButtons[0].props.onClick()
  // run() 是异步的：等它内部的 await 走完
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(client.connected, ['w-tasks'], 'connectWorkspace(任务默认工作区)')
  assert.deepEqual(client.opened, ['session-workspace-blank'], '连上就打开那条会话')
  assert.deepEqual(client.created, [], '不再走 sessions.create —— 那条路建出来的会话没主、发不出话')
})

test('工作区行尾的 ＋ = 在这个工作区里新建会话', () => {
  const tree = render(fixtureState())
  const plusButtons = collectByType(tree, 'button').filter((button) => collectText(button).join('') === '＋')
  const workspacePlus = plusButtons.find((button) => button.props.title === '在这个工作区里新建会话')
  assert.ok(workspacePlus, '每个工作区行都要有新建会话入口')
  workspacePlus.props.onClick()
  assert.deepEqual(client.started, ['w-plain'], 'startSession(workspaceId)')
})

test('工作区组的 ＋ 还是添加工作区（目录选择框）', () => {
  const tree = render(fixtureState())
  const plusButtons = collectByType(tree, 'button').filter((button) => collectText(button).join('') === '＋')
  const addWorkspace = plusButtons.find((button) => button.props.title === '添加工作区')
  assert.ok(addWorkspace)
  assert.equal(typeof addWorkspace.props.onClick, 'function')
})

test('旧版 Host（没有 taskWorkspaceId）：说清楚要重启，不偷偷建无主会话', async () => {
  // 旧版 state：有 tasksRoot / workspaces，没有 dayGroups，也没有 taskWorkspaceId
  const legacyState = {
    generatedAt: Date.now(),
    tasksRoot: 'C:\\Users\\17915\\.dsh\\tasks',
    canCreate: true,
    layout: { dayFormat: 'YYYY-MM-DD', sessionLog: 'session.v4.jsonl.zstd' },
    tasks: [],
    sessions: [],
    // 旧版 Host 会把残留的「任务 = 工作区」也列进来：客户端要自己滤掉
    workspaces: [
      { id: 'w-legacy', title: '任务', path: 'C:\\Users\\17915\\.dsh\\tasks\\default', order: 0, sessionIds: ['session-aaaa1111'], live: [] },
      { id: 'w-plain', title: '我的项目', path: 'F:\\ssdwork\\vscode\\work', order: 1, sessionIds: ['session-cccc3333'], live: [] },
    ],
    totals: { tasks: 0, sessions: 0, days: 0, workspaceSessions: 2 },
  }
  const tree = render(legacyState)
  const text = collectText(tree).join(' | ')

  // 无工作区的会话（session-aaaa1111 / session-bbbb2222）从快照现算，按最后活跃那天分隔
  assert.match(text, /今天|昨天/, '客户端兜底也要按天分隔')
  assert.match(text, /聊聊登录重构/)
  assert.match(text, /昨天那条/)
  assert.match(text, /我的项目/, '普通工作区照旧')
  assert.doesNotMatch(text, /任务\s*\d/, '任务根目录下的残留工作区不出现在工作区组')
  assert.match(text, /重启 DSH/, '旧版 Host 要明说，而不是让人对着点不动的 ＋')

  const connectedBefore = client.connected.length
  const openedBefore = client.opened.length
  const createdBefore = client.created.length
  const plusButtons = collectByType(tree, 'button').filter((button) => collectText(button).join('') === '＋')
  assert.equal(plusButtons[0].props.disabled, true, '没有任务工作区就禁用新建')
  await plusButtons[0].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(client.connected.slice(connectedBefore), [], '不调 connectWorkspace')
  assert.deepEqual(client.opened.slice(openedBefore), [], '不打开任何会话')
  assert.deepEqual(client.created.slice(createdBefore), [], '不再退回 sessions.create')
})

test('空态：没有会话/没有工作区各给一句提示', () => {
  const empty = render({
    generatedAt: 0,
    tasksRoot: 'C:\\Users\\17915\\.dsh\\tasks',
    taskWorkspaceId: 'w-tasks',
    cwd: 'C:\\Users\\17915\\.dsh\\tasks',
    canCreate: true,
    layout: { dayFormat: 'YYYY-MM-DD', sessionLog: 'session.v4.jsonl.zstd' },
    dayGroups: [],
    sessions: [],
    workspaces: [],
    totals: { sessions: 0, days: 0, workspaces: 0, workspaceSessions: 0 },
  })
  const text = collectText(empty).join(' | ')
  assert.match(text, /还没有会话/)
  assert.match(text, /还没有工作区/)
  assert.equal(
    collectByType(empty, 'button').filter((button) => button.props.className === 'tsb-row-main').length,
    0,
  )
  assert.equal(collectByType(empty, 'span').filter((node) => node.props.className === 'tsb-day').length, 0)
})

test('窄栏（wide=false）只给展开入口；不能建工作区时禁用「添加工作区」', () => {
  const rail = render(fixtureState(), { wide: false, expandSidebar: () => {} })
  assert.match(collectText(rail).join(' | '), /☰/)

  const disabled = render({
    generatedAt: 0,
    tasksRoot: 'C:\\Users\\17915\\.dsh\\tasks',
    taskWorkspaceId: 'w-tasks',
    cwd: 'C:\\Users\\17915\\.dsh\\tasks',
    canCreate: false,
    layout: { dayFormat: 'YYYY-MM-DD', sessionLog: 'session.v4.jsonl.zstd' },
    dayGroups: [],
    sessions: [],
    workspaces: [],
    totals: { sessions: 0, days: 0, workspaces: 0, workspaceSessions: 0 },
  })
  assert.match(collectText(disabled).join(' | '), /不能建工作区/)
  const plusButtons = collectByType(disabled, 'button').filter((button) => collectText(button).join('') === '＋')
  for (const button of plusButtons) {
    if (button.props.title === '添加工作区') assert.equal(button.props.disabled, true, '建不了工作区就禁用添加')
    else assert.equal(button.props.disabled, false, '建会话不依赖工作区注册表')
  }
})

test('快照缺席时回落到「未命名」，不抛', () => {
  const Component = client.slots.find((slot) => slot.definition.name === 'sidebar.workspaces').Component
  const React = client.react
  const originalGet = client.ctx.get
  const originalUseState = React.useState
  let hookIndex = 0
  const fixture = { 0: fixtureState() }
  React.useState = (initial) => {
    const slot = hookIndex
    hookIndex += 1
    const value = slot in fixture ? fixture[slot] : typeof initial === 'function' ? initial() : initial
    return [value, () => {}]
  }
  client.ctx.get = (name) => {
    if (name === 'sessions') {
      return {
        list: { getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }), subscribe: () => () => {} },
        create: async () => 'session-x',
      }
    }
    return originalGet(name)
  }
  try {
    let tree = Component({ wide: true })
    let guard = 0
    while (tree !== null && typeof tree === 'object' && typeof tree.type === 'function' && guard < 8) {
      tree = tree.type(tree.props)
      guard += 1
    }
    assert.match(collectText(tree).join(' | '), /未命名/)
  } finally {
    client.ctx.get = originalGet
    React.useState = originalUseState
  }
})

// ---- v0.5：搜索 / 会话归档 / 项目归档 ----

/**
 * 带归档会话与归档项目的一份状态。
 * @returns {object} Host 状态。
 */
function fixtureWithArchives() {
  const state = fixtureState()
  state.archivedDayGroups = [
    {
      day: TODAY,
      sessions: [{ id: 'session-dddd4444', day: TODAY, createdAt: 0, live: false, archived: true }],
    },
  ]
  state.archivedSessionIds = ['session-dddd4444']
  state.workspaces = [
    { ...state.workspaces[0], sessionIds: ['session-cccc3333', 'session-dddd4444'] },
    {
      id: 'w-old',
      title: '归档的老项目',
      path: 'F:\\ssdwork\\vscode\\work\\old',
      order: 1,
      sessionIds: [],
      live: [],
      archived: true,
    },
  ]
  return state
}

test('「项目」标题右侧有搜索入口（Ctrl/⌘+K 同一个入口），展开就是搜索框', () => {
  const tree = render(fixtureState())
  const searchButton = collectByType(tree, 'button').find((button) => button.props.title === '搜索会话')
  assert.ok(searchButton, '标题右边要有放大镜')
  assert.equal(typeof searchButton.props.onClick, 'function')
  assert.equal(searchButton.children[0].type, 'IconSearchOutlineRegular', '图标走 DSH 图标集')

  const opened = render(fixtureState(), { wide: true }, { 8: true })
  const input = collectByType(opened, 'input')[0]
  assert.ok(input, '展开后是输入框')
  assert.equal(input.props.placeholder, '搜索会话名称')
  assert.equal(input.props.value, '')
})

// ---- v0.11.1：搜索框要关得掉（原来点开就挂在那儿，空词时连颗 ✕ 都没有） ----

test('搜索框开着时框尾常显 ✕：空词状态下点了也清词 + 收起', () => {
  const calls = []
  const tree = render(fixtureState(), { wide: true }, { 8: true }, calls)
  const box = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-search')
  assert.ok(box, '搜索框开着')

  const close = collectByType(box, 'button').find((node) => node.props.className.includes('tsb-search-close'))
  assert.ok(close, 'query 为空时也必须画那颗 ✕（原来只在 query !== "" 时画）')
  assert.equal(close.children[0], '✕')
  assert.equal(close.props.title, '收起搜索', '空词时它就是「收起」')

  assert.equal(typeof close.props.onClick, 'function')
  close.props.onClick()
  // query 是第 8 个 useState（序号 7），searchOpen 是第 9 个（序号 8）
  assert.deepEqual(calls, [[7, ''], [8, false]], '清词与收框一起做——只收框会留下结果，只清词会留下空框')

  // 有词时同一颗按钮照样是「清词 + 收框」，不是只清词把人留在框里
  const typedCalls = []
  const typed = render(fixtureState(), { wide: true }, { 7: '昨天', 8: true }, typedCalls)
  const typedClose = collectByType(typed, 'button').find((node) => node.props.className.includes('tsb-search-close'))
  assert.equal(typedClose.props.title, '清除搜索', '有词时说「清除」')
  typedClose.props.onClick()
  assert.deepEqual(typedCalls, [[7, ''], [8, false]])
})

test('放大镜是开 / 关同一个入口：开着再点一下就收起', () => {
  const openCalls = []
  const opened = render(fixtureState(), { wide: true }, { 8: true }, openCalls)
  const searchButton = collectByType(opened, 'button').find((node) => node.props['aria-expanded'] === true)
  assert.ok(searchButton, '开着时放大镜带 aria-expanded')
  assert.equal(searchButton.props.className, 'tsb-icon is-active', '开着时常亮（它此刻就是「收起」）')
  assert.equal(searchButton.props.title, '收起搜索')

  searchButton.props.onClick()
  assert.deepEqual(openCalls, [[7, ''], [8, false]], '再点一次走同一个收起动作：清词 + 收框')

  const closedCalls = []
  const closed = render(fixtureState(), { wide: true }, undefined, closedCalls)
  const button = collectByType(closed, 'button').find((node) => node.props.title === '搜索会话')
  assert.equal(button.props.className, 'tsb-icon', '关着时不亮')
  button.props.onClick()
  assert.deepEqual(closedCalls, [[8, true]], '关着时点开')
})

test('点开一条搜索结果：先收起搜索，再打开会话，最后定位', () => {
  const calls = []
  const tree = render(fixtureState(), { wide: true }, { 7: '昨天', 8: true }, calls)
  const result = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-result')
  assert.ok(result, '「昨天」命中了「昨天那条」')

  const main = collectByType(result, 'button')[0]
  client.opened.length = 0
  main.props.onClick()
  assert.deepEqual(calls.slice(0, 3), [[7, ''], [8, false], [13, null]], '选完就把框收掉，侧栏回到任务列表')
  assert.deepEqual(client.opened, ['session-bbbb2222'], '会话照常打开')
  // v0.13：结果页里看不出这条在哪个项目，回到树上顺手定位一次（locateTarget 是第 19 个 useState）
  assert.equal(calls[3]?.[0], 18, '顺带排一次定位')
  assert.equal(calls[3]?.[1]?.id, 'session-bbbb2222')
})

test('点开别处（会话行 / 搜索结果）会顺手撤掉顶部那条删除问句', () => {
  // 顶部提示条 notice 是第 14 个 useState（序号 13）：先画上问句，再点一条会话行。
  const calls = []
  const tree = render(fixtureState(), { wide: true }, { 13: { text: '', tone: '', confirm: 'session-aaaa1111' } }, calls)
  const row = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-row')
  const openButton = collectByType(row, 'button').find((node) => node.props.className === 'tsb-row-main')
  client.opened.length = 0
  openButton.props.onClick()
  assert.ok(calls.some(([slot, value]) => slot === 13 && value === null), '打开会话前先把问句撤掉')
  // 同一天里按 createdAt 倒序，所以第一行是 session-bbbb2222（fixture 里 createdAt: 2）。
  assert.deepEqual(client.opened, ['session-bbbb2222'], '会话照常打开')
})

test('收起搜索的三处视觉线索也走样式表：常亮的放大镜、常显的 ✕', () => {
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-icon\.is-active \{[^}]*--dsw-alias-interactive-bg-hover/, '开着时常亮用 hover 同一层底色')
  assert.match(css, /\.tsb-search-close \{[^}]*flex: 0 0 auto/, '✕ 常显，不被输入框挤掉')
})

test('搜索：按标题本地命中，结果里带所属工作区', () => {
  const tree = render(fixtureState(), { wide: true }, { 7: '昨天' })
  const text = collectText(tree).join(' | ')
  assert.match(text, /昨天那条/, '命中的会话进结果')
  assert.doesNotMatch(text, /聊聊登录重构/, '没命中的不出现')

  const rows = collectByType(tree, 'div').filter((node) => node.props.className === 'tsb-result')
  assert.equal(rows.length, 1)
  const meta = collectByType(rows[0], 'div').find((node) => node.props.className === 'tsb-result-meta')
  assert.match(collectText(meta).join(' | '), /任务/, '结果标出所属工作区')
})

test('全文搜索命中（Host sessions.search）并进结果，带摘要片段', () => {
  const tree = render(
    fixtureState(),
    { wide: true },
    { 7: 'zig', 12: { pending: false, items: [{ sessionId: 'session-eeee5555', snippet: '片段甲' }], hasMore: false } },
  )
  const text = collectText(tree).join(' | ')
  assert.match(text, /远程搜到的/, '本地没命中也从 Host 结果补上')
  assert.match(text, /片段甲/, '摘要片段要显示')
})

test('归档过滤三档：默认藏起来、可一起看、可只看归档', () => {
  const state = fixtureWithArchives()
  assert.doesNotMatch(collectText(render(state)).join(' | '), /归档的老会话/, '默认隐藏已归档')

  const shown = collectText(render(state, { wide: true }, { 9: 'show' })).join(' | ')
  assert.match(shown, /归档的老会话/)
  assert.match(shown, /聊聊登录重构/, '「全部对话」两边都在')
  assert.match(shown, /已归档/, '归档的会话带徽标')

  const only = collectText(render(state, { wide: true }, { 9: 'only' })).join(' | ')
  assert.match(only, /归档的老会话/)
  assert.doesNotMatch(only, /聊聊登录重构/, '「仅已归档」只剩归档的')
})

test('视图选项菜单里有归档过滤三档（与内置侧栏同名）', () => {
  const text = collectText(render(fixtureState(), { wide: true }, { 10: { kind: 'view' } })).join(' | ')
  assert.match(text, /隐藏已归档/)
  assert.match(text, /全部对话/)
  assert.match(text, /仅已归档/)
})

test('会话行「…」菜单：归档会话走 DSH 原生 archiveSession', async () => {
  const tree = render(
    fixtureState(),
    { wide: true },
    { 10: { kind: 'session', id: 'session-aaaa1111', sidebarArchived: false } },
  )
  const menu = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-menu')
  assert.ok(menu, '菜单画在会话行里')
  const labels = collectText(menu).join(' | ')
  assert.match(labels, /归档会话/)
  assert.match(labels, /复制 Session ID/)

  const item = collectByType(menu, 'button').find((button) => collectText(button).join('').includes('归档会话'))
  item.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(client.archiveCalls.at(-1), ['archive', 'session-aaaa1111', undefined])
})

test('已归档的会话：菜单项换成「取消归档」，点了走 unarchiveSession', async () => {
  const tree = render(
    fixtureWithArchives(),
    { wide: true },
    { 9: 'show', 10: { kind: 'session', id: 'session-dddd4444', sidebarArchived: true } },
  )
  const menu = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-menu')
  assert.match(collectText(menu).join(' | '), /取消归档/)

  const item = collectByType(menu, 'button').find((button) => collectText(button).join('').includes('取消归档'))
  item.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(client.archiveCalls.at(-1), ['unarchive', 'session-dddd4444', undefined])
})

test('工作区行「…」：归档项目只发一条 host 请求，不碰工作区登记', async () => {
  const tree = render(fixtureState(), { wide: true }, { 10: { kind: 'workspace', id: 'w-plain' } })
  const menu = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-menu')
  assert.match(collectText(menu).join(' | '), /归档项目/)

  // 别的用例换过 globalThis.fetch（拿了另一份 bootstrap 的桩），这里自己装一个记到本实例上。
  const originalFetch = globalThis.fetch
  client.hostCalls.length = 0
  globalThis.fetch = async (url) => {
    client.hostCalls.push(String(url).replace(/^.*task-folders\/api\//, ''))
    return { ok: true, status: 200, json: async () => ({ ok: true, value: {} }) }
  }
  try {
    collectByType(menu, 'button')[0].props.onClick()
    await new Promise((resolve) => setTimeout(resolve, 20))
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.ok(client.hostCalls.includes('archiveProject'), `走插件的 archiveProject 路由：${client.hostCalls.join(',')}`)
})

test('工作区自己的会话也跟着归档过滤走', () => {
  const collapsedKey = new Set(['ws:w-plain'])
  const hidden = collectText(render(fixtureWithArchives(), { wide: true }, { 6: collapsedKey })).join(' | ')
  assert.match(hidden, /别的项目会话/)
  assert.doesNotMatch(hidden, /归档的老会话/, '「隐藏已归档」时工作区里也不列')

  const shown = collectText(
    render(fixtureWithArchives(), { wide: true }, { 6: collapsedKey, 9: 'show' }),
  ).join(' | ')
  assert.match(shown, /归档的老会话/, '「全部对话」时工作区里也列出来')
})

// ---- v0.11.3：会话按「最近活跃」排，不按登记顺序 ----

/**
 * 会话行在树里的顺序（取标题文本，排除行尾计数与按钮）。
 * @param {object} tree - 元素树。
 * @param {string} indent - 该层会话行的缩进。
 * @returns {string[]} 标题数组，从上到下。
 */
function sessionRowTitles(tree, indent) {
  return sessionRows(tree, indent).map((row) => {
    const main = collectByType(row, 'button').find((node) => node.props.className === 'tsb-row-main')
    const title = collectByType(main, 'span').find((node) => node.props.className === 'tsb-title')
    return title === undefined ? '' : String(title.children[0] ?? '')
  })
}

/**
 * 会话行右侧的相对时间文案。
 * @param {object} tree - 元素树。
 * @param {string} indent - 该层会话行的缩进。
 * @returns {string[]} 时间文案数组，从上到下。
 */
function sessionRowTimes(tree, indent) {
  return sessionRows(tree, indent).map((row) => {
    const meta = collectByType(row, 'span').find((node) => node.props.className === 'tsb-meta')
    return meta === undefined ? '' : collectText(meta).join('')
  })
}

test('工作区成员按最近活跃倒序，不按 DSH 登记顺序', () => {
  // 登记顺序（attachSession 往头部 unshift）是 [旧1, 旧2, 新3]，
  // 但「旧1」刚被重新打开过（updatedAt 最大）——它必须排到最前面。
  const state = fixtureState()
  state.dayGroups = []
  state.workspaces = [
    {
      id: 'w-plain',
      title: '我的项目',
      path: 'F:\\ssdwork\\vscode\\work',
      order: 0,
      sessionIds: ['session-eeee5555', 'session-dddd4444', 'session-cccc3333'],
      live: [],
    },
  ]
  const tree = render(state, { wide: true }, { 6: new Set(['ws:w-plain']) })
  assert.deepEqual(
    sessionRowTitles(tree, '28px'),
    // SESSION_SUMMARIES 的 updatedAt：cccc(90s前) < dddd(200s前) < eeee(300s前)
    ['别的项目会话', '归档的老会话', '远程搜到的'],
    '最近活跃的排最前——DSH 的成员表是登记顺序，不是展示顺序',
  )
})

test('updatedAt 拿不到时按 id 排，顺序稳定不抖动', () => {
  // 快照里没有这些会话（updatedAt 全为 0）：回落到 id 字典序，
  // 与内置侧栏 orderByRecency 的同口径兜底一致。
  const state = fixtureState()
  state.dayGroups = []
  state.workspaces = [
    {
      id: 'w-plain',
      title: '我的项目',
      path: 'F:\\ssdwork\\vscode\\work',
      order: 0,
      sessionIds: ['session-zzz', 'session-aaa', 'session-mmm'],
      live: [],
    },
  ]
  const tree = render(state, { wide: true }, { 6: new Set(['ws:w-plain']) })
  assert.deepEqual(
    sessionRowTitles(tree, '28px'),
    ['未命名', '未命名', '未命名'],
    '标题都退回「未命名」，但顺序必须稳定（id 字典序）',
  )
  // 直接用行首 title 属性核对 id 顺序
  assert.deepEqual(
    sessionRows(tree, '28px').map((row) => {
      const main = collectByType(row, 'button').find((node) => node.props.className === 'tsb-row-main')
      return String(main.props.title).split('\n')[1]
    }),
    ['session-aaa', 'session-mmm', 'session-zzz'],
  )
})

test('指令开的会话：标题不再顶项目名（v0.12）', () => {
  const state = fixtureState()
  state.workspaces = []
  state.dayGroups = [
    {
      day: TODAY,
      sessions: [
        { id: 'session-ffff6666', day: TODAY, createdAt: 2, live: false, archived: true },
        { id: 'session-hhhh8888', day: TODAY, createdAt: 1, live: false, archived: true },
      ],
    },
  ]
  const tree = render(state, { wide: true })
  assert.deepEqual(
    sessionRowTitles(tree, '20px'),
    ['未命名', '新会话'],
    '没有持久标题的会话显示「未命名」，空白会话还是「新会话」——不再是 cwd 目录名（项目名）',
  )
  assert.ok(!collectText(tree).join(' | ').includes('dsh-skill-nudge'), '项目名不该出现在行标题里')
})

test('指令开的会话：Host 的活动时间与标题提示（v0.12）', () => {
  const state = fixtureState()
  state.dayGroups = []
  state.workspaces = [
    {
      id: 'w-plain',
      title: '我的项目',
      path: 'F:\\ssdwork\\vscode\\work',
      order: 0,
      // 登记顺序把「刚从指令开起来的」放后面：展示顺序必须按 Host 的活动时间翻过来。
      sessionIds: ['session-cccc3333', 'session-gggg7777'],
      live: [],
    },
  ]
  state.sessionMeta = {
    // gggg 的 updatedAt 停在 400000 秒前（创建时刻），但 Host 知道它刚刚活跃过，
    // 还从 /goal 文本里给了标题提示。
    'session-gggg7777': { activityAt: Date.now() - 30_000, title: '日志输出如下内容，是什么问题' },
  }
  const tree = render(state, { wide: true }, { 6: new Set(['ws:w-plain']) })
  assert.deepEqual(
    sessionRowTitles(tree, '28px'),
    ['日志输出如下内容，是什么问题', '别的项目会话'],
    '标题提示顶上去，并排到最上面',
  )
  const times = sessionRowTimes(tree, '28px')
  assert.equal(times[0], '刚刚', '时间标签也按真实活跃时间，不再显示创建日期')
  assert.match(times[1], /\d{2}-\d{2}/u, '另一条仍按自己的 updatedAt 显示日期')
})

test('指令文本提示不压过持久标题（v0.12）', () => {
  const state = fixtureState()
  state.dayGroups = []
  state.workspaces = [
    {
      id: 'w-plain',
      title: '我的项目',
      path: 'F:\\ssdwork\\vscode\\work',
      order: 0,
      sessionIds: ['session-dddd4444'],
      live: [],
    },
  ]
  state.sessionMeta = { 'session-dddd4444': { title: '旧指令文本' } }
  const tree = render(state, { wide: true }, { 6: new Set(['ws:w-plain']) })
  assert.deepEqual(sessionRowTitles(tree, '28px'), ['归档的老会话'], '持久标题优先')
})

test('搜索结果也按最近活跃倒序', () => {
  // 三条都命中「会话」：登记顺序由 searchableSessions 的拼接顺序决定（任务区在前），
  // 展示顺序必须按 updatedAt。
  const state = fixtureState()
  state.dayGroups = [
    {
      day: YESTERDAY,
      sessions: [
        { id: 'session-cccc3333', day: YESTERDAY, createdAt: 3, live: false, archived: true },
        { id: 'session-eeee5555', day: YESTERDAY, createdAt: 5, live: false, archived: true },
      ],
    },
  ]
  state.workspaces = [
    {
      id: 'w-plain',
      title: '我的项目',
      path: 'F:\\ssdwork\\vscode\\work',
      order: 0,
      sessionIds: ['session-cccc3333', 'session-dddd4444'],
      live: [],
    },
  ]
  // hook 7 = query，hook 8 = searchOpen
  const tree = render(state, { wide: true }, { 7: '的', 8: true })
  const rows = collectByType(tree, 'div').filter((node) => node.props.className === 'tsb-result')
  assert.equal(rows.length, 3, '三条都命中')
  const titles = rows.map((row) => {
    const main = collectByType(row, 'button').find((node) => node.props.className === 'tsb-row-main')
    const title = collectByType(main, 'span').find((node) => node.props.className === 'tsb-title')
    return String(title?.children?.[0] ?? '')
  })
  // updatedAt：cccc(90s前) < dddd(200s前) < eeee(300s前) → cccc 最前
  assert.deepEqual(titles, ['别的项目会话', '归档的老会话', '远程搜到的'], '搜索结果同样按最近活跃排')
})

test('已归档项目收在底部一组：平时收起，展开能一键恢复', () => {
  const collapsed = collectText(render(fixtureWithArchives())).join(' | ')
  assert.match(collapsed, /已归档项目/)
  assert.doesNotMatch(collapsed, /归档的老项目/, '收起时不占地方')

  const opened = render(fixtureWithArchives(), { wide: true }, { 11: true })
  assert.match(collectText(opened).join(' | '), /归档的老项目/)
  const restore = collectByType(opened, 'button').find((button) => collectText(button).join('') === '恢复')
  assert.ok(restore, '归档项目行尾有「恢复」')
  assert.equal(typeof restore.props.onClick, 'function')
})

test('新样式也走 DSH 令牌：搜索框、菜单、归档徽标、结果行', () => {
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-menu \{[^}]*var\(--dsw-alias-bg-overlay\)/, '菜单用 overlay 底色')
  assert.match(css, /\.tsb-search \{[^}]*var\(--dsw-alias-border-l1\)/, '搜索框边框用令牌')
  assert.match(css, /\.tsb-row\.is-archived/, '归档行有独立样式')
  assert.match(css, /\.tsb-result-snippet/, '搜索结果摘要')
  assert.match(css, /\.tsb-more/, '行尾的「…」')
  assert.match(css, /\.tsb-badge/, '归档徽标')
})

// ---- v0.6：删除会话（v0.11.4 起二次确认改走顶部提示条）----

test('会话行「…」里多一条染红的「删除会话…」，点了收起菜单 + 顶部问一句（不直接删）', () => {
  const calls = []
  const tree = render(
    fixtureState(),
    { wide: true },
    { 10: { kind: 'session', id: 'session-aaaa1111', sidebarArchived: false } },
    calls,
  )
  const menu = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-menu')
  const item = collectByType(menu, 'button').find((button) => collectText(button).join('').includes('删除会话'))
  assert.ok(item, '菜单里有删除会话')
  assert.match(item.props.className, /is-danger/, '破坏性操作用 error 令牌染色')

  // 点它只是收起菜单、把问句挪到顶部：这一下不该发出任何 Host 请求，也不该再留着菜单。
  client.hostCalls.length = 0
  item.props.onClick()
  assert.deepEqual(client.hostCalls, [], '第一次点击不删')
  assert.deepEqual(
    calls.filter(([slot]) => slot === 10),
    [[10, null]],
    '菜单照常收起（不再原地换成确认浮层）',
  )
  assert.deepEqual(
    calls.filter(([slot]) => slot === 13),
    [[13, { text: '', tone: '', confirm: 'session-aaaa1111' }]],
    '问句画进顶部提示条（notice 是第 14 个 useState，序号 13）',
  )
})

test('删除确认走顶部提示条：说清后果，「删除」才发 Host 的 deleteSession', async () => {
  const tree = render(
    fixtureState(),
    { wide: true },
    { 13: { text: '', tone: '', confirm: 'session-aaaa1111' } },
  )
  const flash = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-flash is-confirm')
  assert.ok(flash, '顶部提示条换成确认态')
  const text = collectText(flash).join(' | ')
  assert.match(text, /删除这条会话？/)
  assert.match(text, /回收站/, '把「能找回来」说清楚')

  const buttons = collectByType(flash, 'button')
  assert.deepEqual(
    buttons.map((button) => collectText(button).join('')),
    ['取消', '删除'],
    '两颗按钮：取消在前，删除在后',
  )

  const originalFetch = globalThis.fetch
  client.hostCalls.length = 0
  globalThis.fetch = async (url) => {
    client.hostCalls.push(String(url).replace(/^.*task-folders\/api\//, ''))
    return { ok: true, status: 200, json: async () => ({ ok: true, value: { deleted: true } }) }
  }
  try {
    buttons[1].props.onClick()
    await new Promise((resolve) => setTimeout(resolve, 20))
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.ok(client.hostCalls.includes('deleteSession'), `走 Host 的 deleteSession：${client.hostCalls.join(',')}`)
})

test('顶部提示条画在常驻头里：不随列表滚，也不在列表中间顶出一行', () => {
  const tree = render(fixtureState(), { wide: true }, { 13: { text: '会话已删除（在回收站里可找回）', tone: 'ok', confirm: '' } })
  const root = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-root')
  const top = collectByType(root, 'div').find((node) => node.props.className === 'tsb-top')
  const scroll = collectByType(root, 'div').find((node) => node.props.className === 'tsb-scroll')

  const flash = collectByType(top, 'div').find((node) => node.props.className === 'tsb-flash is-ok')
  assert.ok(flash, '删成功的反馈在常驻头里')
  assert.equal(
    collectByType(scroll, 'div').filter((node) => node.props.className?.startsWith?.('tsb-flash')).length,
    0,
    '滚动区里不该再有这条提示（原来它就在列表最底下，列表一长根本滚不到）',
  )
})

test('删除相关的样式：危险项、顶部提示条、按钮都走 DSH 令牌', () => {
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-menu-item\.is-danger \{[^}]*--dsw-alias-state-error-primary/, '删除项用 error 令牌')
  assert.match(css, /\.tsb-flash \{[^}]*var\(--dsw-alias-bg-layer-2\)/, '提示条是独立一块，底色走令牌')
  assert.match(css, /\.tsb-flash-btn\.is-danger \{[^}]*--dsw-alias-state-error-primary/, '确认按钮同色')
  assert.match(css, /\.tsb-flash-hint \{[^}]*--dsw-alias-label-tertiary/, '提示文字用次要色')
  assert.match(css, /\.tsb-flash\.is-ok \{[^}]*--dsw-alias-state-success-primary/, '删成功的反馈用 success 令牌')
  assert.doesNotMatch(css, /\.tsb-confirm/, '就地确认浮层的样式一并撤掉')
})

// —— v0.7：区域高度铺满 + 一屏铺不完就折起来 ——

/**
 * 造一份「任务」列表：同一天里塞 count 条会话，工作区留空（专注任务区）。
 * @param {number} count - 会话条数。
 * @returns {object} Host 状态。
 */
function bulkTasksState(count) {
  const sessions = []
  for (let index = 0; index < count; index += 1) {
    sessions.push({ id: `session-bulk-${index}`, day: TODAY, createdAt: index, live: false, archived: false })
  }
  const state = fixtureState()
  state.dayGroups = [{ day: TODAY, sessions }]
  state.workspaces = []
  return state
}

/**
 * 数一数树里画了几条会话行。
 * @param {object} tree - 元素树。
 * @param {string} indent - 该层会话行的缩进（任务 20px / 工作区成员 28px）。
 * @returns {object[]} 会话行节点。
 */
function sessionRows(tree, indent = '20px') {
  return collectByType(tree, 'div').filter((node) => {
    const className = String(node.props.className ?? '').split(' ')
    if (className[0] !== 'tsb-row') return false
    return node.props.style?.['--tsb-indent'] === indent
  })
}

/**
 * 找「展开其余 N 个会话 / 收起」那颗按钮。
 * @param {object} tree - 元素树。
 * @returns {object|undefined} 按钮节点。
 */
function moreSessionsButton(tree) {
  return collectByType(tree, 'button').find((node) => node.props.className === 'tsb-more-sessions')
}

test('任务超过 10 条：只铺 10 条，其余折进「展开其余 N 个会话」', () => {
  const tree = render(bulkTasksState(13))

  assert.equal(sessionRows(tree).length, 10, '默认铺开 10 条，不再一路铺到底')
  const more = moreSessionsButton(tree)
  assert.ok(more, '多出来的要有折叠入口')
  assert.equal(collectText(more).join(''), '展开其余 3 个会话', '按钮上写清折了几条')
  assert.equal(more.props['aria-expanded'], false)
})

test('展开后全部铺开，按钮换成「收起」', () => {
  // hook 15 = tasksExpanded
  const tree = render(bulkTasksState(13), undefined, { 15: true })

  assert.equal(sessionRows(tree).length, 13)
  const more = moreSessionsButton(tree)
  assert.ok(more, '展开后还得能收回')
  assert.equal(collectText(more).join(''), '收起')
  assert.equal(more.props['aria-expanded'], true)
})

test('排到限额之外但还在跑的会话照样露脸（急着看的不能被折起来）', () => {
  // Host 的 dayGroups 经 mergeDayGroups 之后是新的在前：createdAt 小的排在最底下，
  // 所以拿 createdAt=1 那条（倒数第二）当「折在里面的跑着的会话」。
  SESSION_STATUSES.set('session-bulk-1', { running: true, pendingInteraction: undefined, completionUnread: false })
  try {
    const tree = render(bulkTasksState(14))
    assert.equal(sessionRows(tree).length, 11, '10 条 + 那条跑着的')
    assert.equal(collectText(moreSessionsButton(tree)).join(''), '展开其余 3 个会话', '折起来的条数如实扣掉露脸的那条')
  } finally {
    SESSION_STATUSES.delete('session-bulk-1')
  }
})

test('工作区名下超过 10 条也折起来（每个工作区各记各的）', () => {
  const sessionIds = Array.from({ length: 12 }, (_unused, index) => `session-ws-${index}`)
  const state = fixtureState()
  state.dayGroups = []
  state.workspaces = [{ id: 'w-big', title: '大项目', path: 'F:\\big', order: 0, sessionIds, live: [] }]

  // hook 6 = 展开的工作区集合；hook 16 = 展开过成员列表的工作区集合
  const collapsed = render(state, undefined, { 6: new Set(['ws:w-big']) })
  assert.equal(sessionRows(collapsed, '28px').length, 10)
  assert.equal(collectText(moreSessionsButton(collapsed)).join(''), '展开其余 2 个会话')

  const expanded = render(state, undefined, { 6: new Set(['ws:w-big']), 16: new Set(['ws:w-big']) })
  assert.equal(sessionRows(expanded, '28px').length, 12)
  assert.equal(collectText(moreSessionsButton(expanded)).join(''), '收起')
})

test('样式：根容器铺满侧栏区域、行不被压扁、折叠按钮照抄内置几何', () => {
  const css = client.styles[0].textContent

  assert.match(css, /\.tsb-root \{[^}]*flex: 1 1 auto/, '铺满 DSH 给的区域，别只占内容那么高')
  assert.match(css, /\.tsb-root \{[^}]*min-height: 0/, '保住自己的滚动而不是撑破侧栏')
  // 滚动只归 .tsb-scroll：根不再滚，顶部「项目」行才留得住（照内置侧栏 sectionHeader / list 的几何）
  assert.match(css, /\.tsb-root \{[^}]*overflow: hidden/, '根不滚，滚动交给内层')
  assert.match(css, /\.tsb-top \{[^}]*flex: 0 0 auto/, '常驻头不许被压扁、不参与滚动')
  assert.match(css, /\.tsb-scroll \{[^}]*flex: 1 1 auto/, '滚动区吃满剩余高度')
  assert.match(css, /\.tsb-scroll \{[^}]*min-height: 0/, '滚动区自己有下限，别撑破侧栏')
  assert.match(css, /\.tsb-scroll \{[^}]*overflow-y: auto/, '列表自己滚')
  for (const selector of ['.tsb-caption', '.tsb-group', '.tsb-row', '.tsb-day', '.tsb-notice']) {
    assert.match(css, new RegExp(`\\${selector} \\{[^}]*flex: 0 0 auto`), `${selector} 不许被压扁`)
  }
  assert.match(css, /\.tsb-more-sessions \{[^}]*height: 28px/, '折叠按钮与内置 sessionOverflowButton 同高')
  assert.match(css, /\.tsb-more-sessions \{[^}]*--dsw-alias-label-tertiary/, '折叠按钮用 tertiary 字色')
})

test('弹出菜单按视口坐标 fixed 定位（不再被侧栏区域的底边裁掉）', () => {
  // hook 10 = 菜单状态，hook 17 = 量好的落点
  const tree = render(fixtureState(), undefined, { 10: { kind: 'view' }, 17: { top: 120, left: 40 } })
  const menu = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-menu')

  assert.ok(menu, '视图选项菜单要画出来')
  assert.equal(menu.props.style.position, 'fixed', '浮层挂视口，跟着整页走')
  assert.equal(menu.props.style.top, '120px')
  assert.equal(menu.props.style.left, '40px')
  assert.equal(menu.props.style.right, 'auto', 'fixed 时要把 CSS 里的 right: 4px 关掉')
})


// ---- v0.8：设置 → 技能 ----

/**
 * 用一份 useState 初值渲染「设置 → 技能」页。
 * hook 顺序：0 data / 1 loading / 2 error / 3 ui / 4 detail / 5 upload / 6 draft / 7 conflict / 8 confirmDelete
 * @param {Record<number, unknown>} [fixture] - 覆盖初始状态。
 * @returns {object} 假元素树。
 */
function renderSettings(fixture = {}) {
  const slot = client.slots.find((entry) => entry.definition.name === 'settings.section')
  assert.ok(slot, '应该注册了 settings.section')
  const dict = client.dictionaries.find((entry) => entry.id === 'zh')?.dict ?? {}
  const t = (key) => dict[key] ?? key
  const React = client.react
  const originalUseState = React.useState
  let hookIndex = 0
  React.useState = (initial) => {
    const index = hookIndex
    hookIndex += 1
    const value = index in fixture ? fixture[index] : typeof initial === 'function' ? initial() : initial
    return [value, () => {}]
  }
  try {
    let tree = slot.Component({ t })
    let guard = 0
    while (tree !== null && typeof tree === 'object' && typeof tree.type === 'function' && guard < 8) {
      tree = tree.type(tree.props)
      guard += 1
    }
    return tree
  } finally {
    React.useState = originalUseState
  }
}

/** 设置页首屏数据：官方 / 用户目录 / 共享目录 / 项目各一条。 */
const SKILLS_DATA = {
  complete: true,
  userRoot: 'C:/Users/17915/.dsh/skills',
  cwd: 'F:/work',
  skills: [
    {
      name: 'office',
      description: '官方 Office 技能',
      source: 'bundled',
      category: 'official',
      path: 'E:/app/office/SKILL.md',
      invocation: { modelInvocable: true, userInvocable: true },
      userManaged: false,
    },
    {
      name: 'mine',
      description: '我自己写的',
      whenToUse: '做报表时',
      source: 'user-dsh',
      category: 'user',
      path: 'C:/Users/17915/.dsh/skills/mine/SKILL.md',
      invocation: { modelInvocable: true, userInvocable: false },
      userManaged: true,
    },
    {
      name: 'shared',
      description: '共享 Agent 目录里的',
      source: 'user-agents',
      category: 'user',
      path: 'C:/Users/17915/.agents/skills/shared/SKILL.md',
      invocation: { modelInvocable: true, userInvocable: true },
      userManaged: false,
    },
    {
      name: 'project-one',
      description: '项目里的',
      source: 'project-dsh',
      category: 'project',
      path: 'F:/work/.dsh/skills/project-one/SKILL.md',
      invocation: { modelInvocable: true, userInvocable: true },
      userManaged: false,
    },
  ],
}

test('技能页：按来源分类，官方 / 我的 / 项目分组并显示计数与安装位置', () => {
  const tree = renderSettings({ 0: SKILLS_DATA, 1: false })
  const text = collectText(tree).join(' ')

  assert.match(text, /^技能/)
  assert.match(text, /官方随包提供/)
  assert.match(text, /C:\/Users\/17915\/\.dsh\/skills/, '显示安装位置')
  for (const name of ['office', 'mine', 'shared', 'project-one']) assert.match(text, new RegExp(name))
  assert.match(text, /仅模型/, 'mine 只对模型可调（user-invocable: false）')

  const tabs = collectByType(tree, 'button').filter((node) => node.props.className === 'tsk-tab')
  assert.deepEqual(
    tabs.map((tab) => collectText(tab).join('')),
    ['全部4', '官方内置1', '我的技能2', '项目1'],
  )
  assert.equal(tabs[0].props['data-active'], 'true')
  assert.equal(tabs[1].props['data-active'], undefined)

  const rows = collectByType(tree, 'button').filter((node) => node.props.className === 'tsk-row')
  assert.deepEqual(
    rows.map((row) => collectText(row).join(' ').split(' ')[0]),
    ['office', 'mine', 'shared', 'project-one'],
    '官方排最前，用户其次，项目最后',
  )
  const badges = collectByType(tree, 'span')
    .filter((node) => typeof node.props.className === 'string' && node.props.className.startsWith('tsk-badge'))
    .map((node) => collectText(node).join(''))
  for (const badge of ['官方内置', '模型 + 用户', 'DSH 用户目录', '仅模型', '共享 Agent 目录', '项目 .dsh']) {
    assert.ok(badges.includes(badge), `缺少角标：${badge}`)
  }
})

test('技能页：加载 / 空 / 读取失败三种状态都有一句人话', () => {
  assert.match(collectText(renderSettings({ 0: null, 1: true })).join(' '), /正在读取技能/)
  assert.match(
    collectText(renderSettings({ 0: { skills: [], userRoot: 'x', complete: true }, 1: false })).join(' '),
    /还没有技能/,
  )
  assert.match(collectText(renderSettings({ 0: null, 1: false, 2: 'boom' })).join(' '), /技能读取失败：boom/)
  assert.match(
    collectText(renderSettings({ 0: { ...SKILLS_DATA, complete: false }, 1: false })).join(' '),
    /没有读全/,
  )
})

test('技能详情：正文按需读取；只有用户技能根里的才露出删除按钮', () => {
  const mine = SKILLS_DATA.skills[1]
  const detailTree = renderSettings({
    0: SKILLS_DATA,
    1: false,
    3: { query: '', filter: 'all', modal: { kind: 'detail', skill: mine }, notice: '', busy: '' },
    4: { loading: false, content: '# 完整正文\n\n照着做。', error: '' },
  })
  const text = collectText(detailTree).join(' ')
  const dialog = collectByType(detailTree, 'div').find((node) => node.props.role === 'dialog')
  assert.equal(dialog.props['aria-label'], '技能详情')
  assert.match(text, /# 完整正文/)
  assert.match(text, /删除技能/)
  assert.match(text, /做报表时/)

  const official = SKILLS_DATA.skills[0]
  const officialTree = renderSettings({
    0: SKILLS_DATA,
    1: false,
    3: { query: '', filter: 'all', modal: { kind: 'detail', skill: official }, notice: '', busy: '' },
    4: { loading: false, content: '官方正文', error: '' },
  })
  const officialButtons = collectByType(officialTree, 'button')
    .filter((node) => node.props.className === 'tsk-btn')
    .map((node) => collectText(node).join(''))
  assert.equal(officialButtons.includes('删除技能'), false, '官方技能只读')
})

test('技能上传弹窗：目录输入、文件清单、识别结果与安装按钮', () => {
  const tree = renderSettings({
    0: SKILLS_DATA,
    1: false,
    3: { query: '', filter: 'all', modal: { kind: 'upload' }, notice: '', busy: '' },
    5: {
      files: [
        { path: 'mine/SKILL.md', size: 2048 },
        { path: 'mine/references/a.md', size: 512 },
      ],
      name: 'mine',
      description: '我自己写的',
      reading: false,
      error: '',
      hasSkillMd: true,
      dragging: false,
    },
  })
  const text = collectText(tree).join(' ')
  assert.match(text, /上传技能/)
  assert.match(text, /识别到技能：mine/)
  assert.match(text, /mine\/SKILL\.md/)
  assert.match(text, /2 KB/)
  assert.match(text, /安装/)

  const inputs = collectByType(tree, 'input')
  assert.ok(inputs.some((input) => input.props.type === 'file' && input.props.webkitdirectory === ''), '有目录选择输入')
  assert.ok(inputs.some((input) => input.props.type === 'file' && input.props.webkitdirectory === undefined), '也有单文件输入')
})

test('新建技能弹窗：四个字段都受控，点安装发 installSkill', () => {
  const tree = renderSettings({
    0: SKILLS_DATA,
    1: false,
    3: { query: '', filter: 'all', modal: { kind: 'create' }, notice: '', busy: '' },
    6: { name: 'report-builder', description: '做报表', whenToUse: '每月初', body: '# 步骤', error: '' },
  })
  const text = collectText(tree).join(' ')
  assert.match(text, /新建技能/)
  assert.match(text, /report-builder/)

  const inputs = collectByType(tree, 'input').filter((input) => input.props.className === 'tsk-input')
  assert.deepEqual(
    inputs.map((input) => input.props.value),
    ['report-builder', '做报表', '每月初'],
  )
  const textarea = collectByType(tree, 'textarea').find((node) => node.props.className === 'tsk-textarea')
  assert.equal(textarea.props.value, '# 步骤')
})

// ---- v0.13：会话锚点（「你在这里」+ 点一下就定位打开它所属的项目 / 任务） ----

/**
 * 一座「有当前会话」的侧栏实例。
 *
 * `retainedBy.mainView` 在 bootstrap 时就写死在会话快照里（假 React 不重渲染），
 * 所以每个用例各起一份实例，`moduleUrl` 带个后缀免得 import 缓存把它们并成一个。
 * @param {string} current - 谁的 retainedBy.mainView 置 1。
 * @param {string} tag - 缓存后缀。
 * @returns {Promise<object>} bootstrap 的返回值。
 */
async function clientWithCurrent(current, tag) {
  const bundle = await bootstrap({ current, moduleUrl: `../client.js?anchor-${tag}` })
  bundle.module.apply(bundle.ctx)
  return bundle
}

/**
 * 按 `data-session-id` 找一行会话（v0.13 起会话行带这个属性，定位要用它认 DOM）。
 * @param {object} tree - 元素树。
 * @param {string} id - 会话 id。
 * @returns {object|undefined} 行节点。
 */
function sessionRowById(tree, id) {
  return collectByType(tree, 'div').find((node) => node.props['data-session-id'] === id)
}

/**
 * 一份「这条会话只挂在项目名下」的状态（fixtureState 里 cccc 同时在任务区与工作区，
 * 那两条路径都找得到它——定位按「任务区优先」，测归属就得把它从任务区里摘掉）。
 * @returns {object} Host 状态。
 */
function workspaceOnlyState() {
  const state = fixtureState()
  state.dayGroups = [{ day: TODAY, sessions: [{ id: 'session-bbbb2222', day: TODAY, createdAt: 2, live: false, archived: false }] }]
  return state
}

/**
 * 找常驻头里的锚点行。
 * @param {object} tree - 元素树。
 * @returns {object|undefined} 按钮节点。
 */
function anchorButton(tree) {
  return collectByType(tree, 'button').find((node) => node.props.className === 'tsb-anchor')
}

test('当前会话那一行挂 is-current + aria-current：主视图开着哪条，侧栏就标哪条', async () => {
  const bundle = await clientWithCurrent('session-aaaa1111', 'current-row')
  const tree = renderFrom(bundle, fixtureState())

  const row = sessionRowById(tree, 'session-aaaa1111')
  assert.ok(row, '任务区那条会话照旧画出来')
  assert.match(String(row.props.className), /\bis-current\b/, '当前会话行挂 is-current')
  assert.equal(row.props['aria-current'], 'true', '无障碍也认得出「你在这里」')

  const other = sessionRowById(tree, 'session-bbbb2222')
  assert.ok(other)
  assert.doesNotMatch(String(other.props.className), /\bis-current\b/, '别的行不挂')
  assert.equal(other.props['aria-current'], undefined)
})

test('入口先说清是哪条会话（「当前会话 · 标题」），再写出它在哪（任务 / 项目）', async () => {
  const taskBundle = await clientWithCurrent('session-aaaa1111', 'anchor-task')
  const taskTree = renderFrom(taskBundle, fixtureState())
  const anchor = anchorButton(taskTree)
  assert.ok(anchor, '有当前会话就有这一行')
  assert.equal(anchor.props.className, 'tsb-anchor')
  // 这一行分成四格：准星 / 「当前会话」/ 标题 / 归属
  const parts = anchor.children
    .map((child) => (child?.props?.className ?? '') || (typeof child === 'string' ? child : ''))
    .filter((part) => part !== '')
  assert.deepEqual(parts, ['tsb-anchor-icon', 'tsb-anchor-prefix', 'tsb-anchor-sep', 'tsb-anchor-title', 'tsb-anchor-loc'])
  const text = collectText(anchor).join('')
  assert.match(text, /^当前会话·聊聊登录重构/, '先是「当前会话 · <标题>」，标题取会话自己的名字')
  assert.match(text, /任务 · 今天$/, '右边才是归属：任务按天')
  assert.match(String(anchor.props.title), /当前会话：聊聊登录重构/, '悬停说清是哪条')
  assert.match(String(anchor.props.title), /你在这里：任务 · 今天/, '再说它在哪')
  assert.match(String(anchor.props.title), /定位当前会话/, '并且说明点它会定位')
  assert.equal(anchor.props['aria-label'], '当前会话：聊聊登录重构（任务 · 今天）')
  assert.equal(anchor.props.disabled, false)

  const wsBundle = await clientWithCurrent('session-cccc3333', 'anchor-workspace')
  const wsText = collectText(anchorButton(renderFrom(wsBundle, workspaceOnlyState()))).join('')
  assert.match(wsText, /当前会话·别的项目会话/, '工作区里的会话也一样：先说哪条')
  assert.match(wsText, /我的项目$/, '再写项目名')
})

test('没有打开的会话就没有锚点行：不占那一行的位置', () => {
  assert.equal(anchorButton(render(fixtureState())), undefined)
})

test('当前会话不属于侧栏里任何项目 / 任务：入口照旧在，右边如实写「不在侧栏里」且不可点', async () => {
  const bundle = await clientWithCurrent('session-eeee5555', 'anchor-missing')
  const anchor = anchorButton(renderFrom(bundle, fixtureState()))
  assert.ok(anchor, '入口照旧在（「不在侧栏里」也是一种答案）')
  assert.match(collectText(anchor).join(''), /^当前会话·远程搜到的/, '先说是哪条')
  assert.match(collectText(anchor).join(''), /不在侧栏里$/, '再如实说找不到落点')
  assert.equal(anchor.props.disabled, true, '点不动，别给空承诺')
  assert.equal(anchor.props['aria-label'], '当前会话：远程搜到的（不在侧栏里）')
})

test('点锚点行 = 定位：展开折着的项目组，再排一次「滚到眼前 + 闪一下」', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-locate')
  const calls = []
  // useState 序号：5 = workspacesOpen（先折着），6 = expanded（没有展开任何一个项目），18 = locateTarget
  const tree = renderFrom(bundle, workspaceOnlyState(), { wide: true }, { 5: false, 6: new Set() }, calls)
  const anchor = anchorButton(tree)
  assert.ok(anchor)
  anchor.props.onClick()

  const slots = calls.map(([index]) => index)
  assert.ok(slots.includes(5), '工作区组跟着展开')
  assert.ok(slots.includes(6), '它所属的项目（ws:w-plain）跟着展开')
  const locate = calls.find(([index]) => index === 18)
  assert.ok(locate, '排了一次定位')
  assert.equal(locate[1].id, 'session-cccc3333')
})

/**
 * 一份「任务区里塞满会话」的状态，并且把**排在最后**（createdAt 最小 → 倒序后最底下）那条
 * 换成指定会话 id：这样它必然落在「展开其余 N 个会话」之外，用来测定位要不要展开。
 * @param {number} count - 会话条数。
 * @param {string} id - 要放到最后那条的会话 id。
 * @returns {object} Host 状态。
 */
function bulkStateEndingWith(count, id) {
  const state = bulkTasksState(count)
  const sessions = state.dayGroups[0].sessions.map((session) => ({ ...session }))
  const last = sessions.reduce((worst, session) => (session.createdAt < worst.createdAt ? session : worst), sessions[0])
  last.id = id
  last.createdAt = -1
  state.dayGroups = [{ day: TODAY, sessions }]
  return state
}

test('会话排在「展开其余 N 个会话」之外：定位会连那一段一起展开，不然滚也滚不到', async () => {
  // 用「不在跑」的会话：跑着 / 等回话的那几条本来就不折（visibleSessions 的例外），测不出展开。
  const bundle = await clientWithCurrent('session-bbbb2222', 'anchor-fold')
  const calls = []
  // 4 = tasksOpen（先折着）、15 = tasksExpanded（先折着）
  const tree = renderFrom(bundle, bulkStateEndingWith(12, 'session-bbbb2222'), { wide: true }, { 4: false, 15: false }, calls)
  const anchor = anchorButton(tree)
  assert.ok(anchor)
  assert.match(collectText(anchor).join(''), /任务 · 今天$/, '归属还是「任务 · 今天」')
  anchor.props.onClick()

  const slots = calls.map(([index]) => index)
  assert.ok(slots.includes(4), '任务组展开')
  assert.ok(slots.includes(15), '「展开其余 N 个会话」也展开')
  assert.equal(calls.find(([index]) => index === 18)?.[1]?.id, 'session-bbbb2222')
})

test('归档会话被「隐藏已归档」滤掉时：点锚点先切到「全部对话」，再定位', async () => {
  const bundle = await clientWithCurrent('session-dddd4444', 'anchor-archived')
  const calls = []
  const tree = renderFrom(bundle, fixtureWithArchives(), { wide: true }, undefined, calls)
  const anchor = anchorButton(tree)
  assert.ok(anchor)
  assert.match(collectText(anchor).join(''), /任务 · 今天$/, '归档的会话也认得出在哪天')
  anchor.props.onClick()

  assert.deepEqual(calls[0], [9, 'show'], '第一件事是把视图档位切到「全部对话」（9 = archivedFilter）')
  assert.equal(calls.find(([index]) => index === 18)?.[1]?.id, 'session-dddd4444', '然后才排定位')
})

test('刚被定位过的那一行挂 is-flash：闪一下，不永久染色', async () => {
  const bundle = await clientWithCurrent('session-aaaa1111', 'anchor-flash')
  // 19 = flashId
  const tree = renderFrom(bundle, fixtureState(), { wide: true }, { 19: 'session-aaaa1111' })
  const row = sessionRowById(tree, 'session-aaaa1111')
  assert.match(String(row.props.className), /\bis-flash\b/)

  const other = sessionRowById(tree, 'session-bbbb2222')
  assert.doesNotMatch(String(other.props.className), /\bis-flash\b/, '别的行不闪')
})

test('锚点与定位的样式：主色竖条、一次淡出、锚点行 22px/11px 且走 DSH 令牌', () => {
  const css = client.styles[0].textContent
  assert.match(
    css,
    /\.tsb-row\.is-current \{[^}]*box-shadow: inset 2px 0 0 var\(--dsw-alias-state-business-primary\)/,
    '当前会话：主色竖条贴在行左缘（inset 阴影，不占布局）',
  )
  assert.match(css, /\.tsb-row\.is-current \.tsb-title \{[^}]*--dsw-alias-label-primary/, '标题升到 label-primary')
  assert.match(css, /\.tsb-row\.is-flash \{ animation: tsb-locate 1\.4s/, '定位那一下是一次 1.4s 的动画')
  assert.match(
    css,
    /@keyframes tsb-locate \{[^}]*--dsw-alias-state-business-tertiary/,
    '闪的是 business 的浅底，与竖条同一色系',
  )
  assert.match(css, /\.tsb-anchor \{[^}]*height: 22px/, '锚点行比会话行还轻一档')
  assert.match(css, /\.tsb-anchor \{[^}]*font-size: 11px/, '11px 小字：它是「说明」不是「条目」')
  assert.match(css, /\.tsb-anchor-icon \{[^}]*--dsw-alias-state-business-primary/, '准星用 business 主色')
  assert.match(css, /\.tsb-anchor-tag \{/, '归档角标有独立样式')
  assert.match(css, /prefers-reduced-motion/, '减少动态效果时不出动画')
})

// ---- v0.13：真跑一遍 effect（假 DOM 挂 ref，滚动的几何与「闪一下」都验到） ----

/**
 * 把假元素树「挂」成一组假 DOM 节点：按文档顺序给每样东西一个 top，行 32px、
 * 滚动容器 240px，再按 React 的顺序调 `props.ref`（子节点挂完才调 ref）。
 *
 * 这样 v0.13 的定位才验得动：`rowNodes` / `scrollBox` 得先有真节点，
 * `scrollRowIntoView` 才量得到几何、才动得了 `scrollTop`。
 * @param {object} tree - 假元素树。
 * @param {{boxHeight?: number, rowHeight?: number}} [options] - 几何。
 * @returns {{nodes: object[], byClass: Map<string, object[]>}} 挂出来的节点。
 */
function mountFakeDom(tree, options = {}) {
  const nodes = []
  const byClass = new Map()
  const boxHeight = options.boxHeight ?? 240
  const rowHeight = options.rowHeight ?? 32
  let cursor = 0
  const visit = (node) => {
    if (node === null || node === undefined || typeof node !== 'object' || Array.isArray(node)) return
    if (typeof node.type !== 'string') return
    const className = typeof node.props?.className === 'string' ? node.props.className : ''
    const classes = className.split(' ').filter(Boolean)
    const height = classes.includes('tsb-scroll') ? boxHeight : classes.includes('tsb-row') ? rowHeight : 4
    const fake = {
      className,
      scrollTop: 0,
      rect: { top: cursor, height },
      getBoundingClientRect() {
        return { top: this.rect.top, height: this.rect.height }
      },
      scrollIntoView() {
        this.scrolledIntoView = true
      },
      contains() {
        return false
      },
      focus() {},
    }
    cursor += height
    nodes.push(fake)
    for (const name of classes) byClass.set(name, [...(byClass.get(name) ?? []), fake])
    // 位置按文档顺序给（容器在自己孩子前面），ref 等孩子挂完再调——与 React 同一个次序。
    for (const child of node.children ?? []) visit(child)
    const ref = node.props?.ref
    if (typeof ref === 'function') ref(fake)
    else if (ref !== null && ref !== undefined && typeof ref === 'object') ref.current = fake
  }
  for (const child of tree.children ?? []) visit(child)
  return { nodes, byClass }
}

/**
 * 渲染一次 + 挂假 DOM（ref 在 effect 之前，跟 React 一样）+ 跑一遍 effect。
 *
 * 假 React 的 useState 只记账不重渲染，所以「展开」这类要等下一次渲染才看得见的变化，
 * 靠断言 setState 的意图来验；而滚动 / 闪一下这类**当场动 DOM** 的副作用能直接验。
 * @param {object} bundle - bootstrap 返回值。
 * @param {object} state - Host 状态。
 * @param {Record<number, unknown>} [extra] - useState 初值覆盖（按序号）。
 * @param {Array} [calls] - setState 记账。
 * @returns {{tree: object, dom: object, calls: Array, dispose: Function}} 结果。
 */
function renderWithEffects(bundle, state, extra, calls) {
  const React = bundle.react
  const effects = []
  const originalUseEffect = React.useEffect
  React.useEffect = (fn) => {
    effects.push(fn)
  }
  let tree
  try {
    tree = renderFrom(bundle, state, { wide: true }, extra, calls)
  } finally {
    React.useEffect = originalUseEffect
  }
  const dom = mountFakeDom(tree)
  const cleanups = []
  for (const fn of effects) {
    const cleanup = fn()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  const dispose = () => {
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup()
      } catch {
        /* 清理失败不影响断言 */
      }
    }
  }
  return { tree, dom, calls, dispose }
}

test('定位的第二步真会滚：把队列里的那行滚进容器正中，并点上「闪一下」（假 DOM）', async () => {
  const bundle = await clientWithCurrent('session-bbbb2222', 'anchor-dom-scroll')
  const calls = []
  // 排在列表最底（第 12 条）的那条会话：不滚就看不见，滚了 scrollTop 一定为正。
  // 15 = tasksExpanded（先展开，行才画得出来），18 = locateTarget，19 = flashId
  const pass = renderWithEffects(
    bundle,
    bulkStateEndingWith(12, 'session-bbbb2222'),
    { 15: true, 18: { id: 'session-bbbb2222', at: 1, flash: true } },
    calls,
  )
  try {
    // rAF 缺席时退回 setTimeout(16)：等它自己跑
    await new Promise((resolve) => setTimeout(resolve, 80))
    const box = pass.dom.byClass.get('tsb-scroll')[0]
    assert.ok(box, '滚动容器挂上了 ref')
    assert.ok(box.scrollTop > 0, `滚到那一行（scrollTop=${box.scrollTop}）`)
  } finally {
    pass.dispose()
  }
  assert.deepEqual(
    calls.filter(([index]) => index === 19).map(([, value]) => value),
    ['', 'session-bbbb2222'],
    '闪的开关：先撤掉上一次，下一帧再点上（同一个 class 挂着不会重播动画）',
  )
})

test('打开一条藏在折起来的项目里的会话：自动定位先把那一段展开（effect 真跑）', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-dom-auto')
  const calls = []
  // expanded（序号 6）是空的：这条会话眼下根本画不出来
  const pass = renderWithEffects(bundle, workspaceOnlyState(), undefined, calls)
  try {
    const slots = calls.map(([index]) => index)
    assert.ok(slots.includes(6), '请求展开它所属的项目（ws:w-plain）')
    const expandedCall = calls.find(([index]) => index === 6)
    assert.ok(expandedCall[1] instanceof Set && expandedCall[1].has('ws:w-plain'), '展开的正是那个项目')
    assert.ok(slots.includes(18), '并排了一次「滚到眼前 + 闪一下」')
  } finally {
    pass.dispose()
  }
})

test('当前会话本来就露着：自动定位什么都不动（不抖，也不闪）', async () => {
  const bundle = await clientWithCurrent('session-aaaa1111', 'anchor-dom-visible')
  const calls = []
  const pass = renderWithEffects(bundle, fixtureState(), undefined, calls)
  try {
    await new Promise((resolve) => setTimeout(resolve, 50))
    const touched = calls.map(([index]) => index).filter((index) => [4, 5, 6, 11, 15, 16, 18].includes(index))
    assert.deepEqual(touched, [], '没有展开、没有排队定位：已经看得见就不该动')
  } finally {
    pass.dispose()
  }
})


/**
 * 一份「当前会话挂在一个**已归档项目**名下」的状态。
 *
 * 归档项目那一组只画项目行、不画会话行（原来就只列项目 + 「恢复」），所以 v0.13 的落点
 * 只能是那个项目行本身——这条路径以前没有任何用例盯着，正是最容易说了做不到的地方。
 * @returns {object} Host 状态。
 */
function archivedProjectOnlyState() {
  const state = fixtureWithArchives()
  state.dayGroups = [{ day: TODAY, sessions: [{ id: 'session-bbbb2222', day: TODAY, createdAt: 2, live: false, archived: false }] }]
  state.workspaces = [
    {
      id: 'w-old',
      title: '归档的老项目',
      path: 'F:\ssdwork\vscode\work\old',
      order: 1,
      sessionIds: ['session-cccc3333'],
      live: [],
      archived: true,
    },
  ]
  return state
}

test('会话挂在已归档项目里：锚点说得出项目名 + 「已归档」，点它展开那一组并把落点改成项目行', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-archived-project')
  const calls = []
  // 11 = archivedProjectsOpen（先折着）
  const tree = renderFrom(bundle, archivedProjectOnlyState(), { wide: true }, { 11: false }, calls)
  const anchor = anchorButton(tree)
  assert.ok(anchor, '归档项目里的会话也有锚点')
  assert.match(collectText(anchor).join(''), /当前会话·别的项目会话/, '先说哪条')
  assert.match(collectText(anchor).join(''), /归档的老项目已归档$/, '再写项目名 + 已归档角标')
  assert.equal(anchor.props.disabled, false, '点得动——它确实能带你到那个项目')

  anchor.props.onClick()
  const slots = calls.map(([index]) => index)
  assert.ok(slots.includes(11), '展开「已归档项目」那一组')
  const locate = calls.find(([index]) => index === 18)
  assert.ok(locate, '排了一次定位')
  assert.equal(locate[1].id, 'ws:w-old', '归档项目里不画会话行，落点是项目行本身')
})

test('归档项目那一行自己就是锚点：装着当前会话挂 is-current，被定位时挂 is-flash', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-archived-row')
  // 11 = archivedProjectsOpen（开着才画行），19 = flashId
  const tree = renderFrom(bundle, archivedProjectOnlyState(), { wide: true }, { 11: true, 19: 'ws:w-old' })
  const row = collectByType(tree, 'div').find((node) => node.props['data-workspace-id'] === 'w-old')
  assert.ok(row, '归档项目行画出来了')
  assert.match(String(row.props.className), /\bis-current\b/, '装着当前会话 → 你在这里')
  assert.match(String(row.props.className), /\bis-flash\b/, '落点是它 → 闪它')
  assert.equal(row.props['aria-current'], 'true')
})

test('会话在归档项目里时不该拿「归档过滤」说事：人挑的「仅已归档」不许被改掉', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-archived-filter')
  const calls = []
  // 9 = archivedFilter
  const tree = renderFrom(bundle, archivedProjectOnlyState(), { wide: true }, { 9: 'only' }, calls)
  anchorButton(tree).props.onClick()
  assert.deepEqual(
    calls.filter(([index]) => index === 9),
    [],
    '归档项目里的会话本来就不画在树上，与归档过滤无关',
  )
})

test('搜索开着时点锚点：先收起搜索（清词 + 收框），再定位——结果页里没有树可滚', async () => {
  const bundle = await clientWithCurrent('session-aaaa1111', 'anchor-search-close')
  const calls = []
  const tree = renderFrom(bundle, fixtureState(), { wide: true }, { 7: '昨天', 8: true }, calls)
  anchorButton(tree).props.onClick()
  assert.deepEqual(calls.slice(0, 2), [[7, ''], [8, false]], '先收搜索')
  assert.ok(calls.some(([index]) => index === 18), '再排定位')
})

test('「闪一下」只动底色：主色竖条是常驻的，不能被动画抹掉 1.4 秒', () => {
  const css = client.styles[0].textContent
  assert.match(css, /@keyframes tsb-locate \{[^}]*background/, '闪的是底色')
  assert.doesNotMatch(css, /@keyframes tsb-locate \{[^}]*box-shadow/, '竖条留给 .tsb-row.is-current 常驻')
})

/**
 * 一份「这条会话既在按天分组里、又挂在某个归档项目名下」的状态（两条判据是独立的，
 * 插件的 `lib/state.js` 里确实可能出现这种形状）。
 * @returns {object} Host 状态。
 */
function ambiguousMembershipState() {
  const state = fixtureWithArchives()
  state.workspaces = [
    { ...state.workspaces[0], sessionIds: ['session-cccc3333'] },
    {
      id: 'w-old',
      title: '归档的老项目',
      path: 'F:\ssdwork\vscode\work\old',
      order: 1,
      sessionIds: ['session-cccc3333'],
      live: [],
      archived: true,
    },
  ]
  return state
}

test('「你在这里」只有一处：既在按天分组里、又挂在归档项目名下时，只标会话行', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-single')
  // 11 = archivedProjectsOpen：开着才画归档项目行
  const tree = renderFrom(bundle, ambiguousMembershipState(), { wide: true }, { 11: true })
  const row = sessionRowById(tree, 'session-cccc3333')
  assert.ok(row)
  assert.match(String(row.props.className), /\bis-current\b/, '会话行标「你在这里」')

  const archivedRow = collectByType(tree, 'div').find((node) => node.props['data-workspace-id'] === 'w-old')
  assert.ok(archivedRow, '归档项目行画出来了')
  assert.doesNotMatch(String(archivedRow.props.className), /\bis-current\b/, '同一件事只能标一处')
  assert.equal(archivedRow.props['aria-current'], undefined, '读屏不该听到两个「当前」')
})

test('归档项目里的会话：锚点说的是「定位到所在项目」，不是「定位当前会话」', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-archived-wording')
  const tree = renderFrom(bundle, archivedProjectOnlyState(), { wide: true }, { 11: true })
  assert.match(String(anchorButton(tree).props.title), /定位到所在项目/)
})

test('搜索开着时自动定位先不动（树被结果页顶掉了），收起搜索后补一次', async () => {
  const bundle = await clientWithCurrent('session-cccc3333', 'anchor-auto-search')
  const calls = []
  // 7 = query（有词），8 = searchOpen
  const pass = renderWithEffects(bundle, workspaceOnlyState(), { 7: '昨天', 8: true }, calls)
  try {
    const touched = calls.map(([index]) => index).filter((index) => [4, 5, 6, 11, 15, 16, 18].includes(index))
    assert.deepEqual(touched, [], '搜索开着：没行可滚，先别展开也别排定位')
  } finally {
    pass.dispose()
  }
})

// ---- v0.14：「最近」——树顶按时间排的一块入口，点一条就定位回它真正待的位置 ----

/**
 * 找「最近」那一组的标题行。
 * @param {object} tree - 元素树。
 * @returns {object|undefined} 节点。
 */
function recentGroup(tree) {
  return collectByType(tree, 'div').find(
    (node) => node.props.className === 'tsb-group' && collectText(node).join('').startsWith('最近'),
  )
}

/**
 * 「最近」里的那些行（带自己的 `tsb-recent` 类，与树上的会话行分开认）。
 * @param {object} tree - 元素树。
 * @returns {object[]} 行节点。
 */
function recentRows(tree) {
  return collectByType(tree, 'div').filter((node) =>
    String(node.props?.className ?? '')
      .split(' ')
      .includes('tsb-recent'),
  )
}

/**
 * 「查看更多 (N) / 收起」那一颗。
 * @param {object} tree - 元素树。
 * @returns {object|undefined} 按钮节点。
 */
function recentMoreButton(tree) {
  return collectByType(tree, 'button').find((node) =>
    String(node.props?.className ?? '')
      .split(' ')
      .includes('tsb-recent-more'),
  )
}

test('「最近」在树顶：按最近活跃倒序，行尾写「今天 / 昨天」', () => {
  const tree = render(fixtureState())
  const root = collectByType(tree, 'div').find((node) => node.props.className === 'tsb-root')
  const scroll = collectByType(root, 'div').find((node) => node.props.className === 'tsb-scroll')

  const groups = collectByType(scroll, 'div').filter((node) => node.props.className === 'tsb-group')
  assert.match(collectText(groups[0]).join(''), /^最近/, '滚动区第一组就是「最近」')
  assert.ok(recentGroup(tree), '组标题在')

  // 三条：aaaa（1 分钟）/ bbbb（2 小时）/ cccc（约 25 小时前）→ 时间倒序，跨天写「昨天」
  assert.deepEqual(
    recentRows(tree).map((row) => collectText(row).join('|')),
    ['聊聊登录重构|今天', '昨天那条|今天', '别的项目会话|昨天'],
    '最近的排最前，行尾是日历日（不是「3 分钟」）',
  )
  assert.equal(recentMoreButton(tree), undefined, '不满 5 条就不画「查看更多」')
})

test('「最近」默认 5 条，「查看更多 (N)」一页页铺开（20 条一页），全铺出来才变「收起」', () => {
  const tree = render(bulkTasksState(30))
  assert.equal(recentRows(tree).length, 5, '默认 5 条（与内置侧栏的水位一致）')
  const more = recentMoreButton(tree)
  assert.ok(more, '多出来的折进一颗按钮')
  assert.equal(collectText(more).join(''), '查看更多 (25)', '括号里是还差几条')
  assert.equal(more.props['aria-expanded'], false)

  // 21 = recentShown（当前铺几条）：点一下多一页
  const calls = []
  const clickable = render(bulkTasksState(30), { wide: true }, undefined, calls)
  recentMoreButton(clickable).props.onClick()
  assert.deepEqual(calls, [[21, 25]], '5 → 25：一次多铺 20 条')

  const second = render(bulkTasksState(30), { wide: true }, { 21: 25 }, calls)
  assert.equal(recentRows(second).length, 25)
  assert.equal(collectText(recentMoreButton(second)).join(''), '查看更多 (5)', '还剩 5 条')
  recentMoreButton(second).props.onClick()
  assert.deepEqual(calls, [[21, 25], [21, 45]], '25 → 45：再点一页（超出的由 slice 截掉）')

  const all = render(bulkTasksState(30), { wide: true }, { 21: 45 })
  assert.equal(recentRows(all).length, 30, '全铺出来')
  assert.equal(collectText(recentMoreButton(all)).join(''), '收起')
  assert.equal(recentMoreButton(all).props['aria-expanded'], true)

  // 收起来 = 回到初始那 5 条，别把浮点似的状态一直留着
  const collapseCalls = []
  const collapsedClick = render(bulkTasksState(30), { wide: true }, { 21: 45 }, collapseCalls)
  recentMoreButton(collapsedClick).props.onClick()
  assert.deepEqual(collapseCalls, [[21, 5]])
})

test('点「最近」一行 = 打开 + 定位：展开折着的项目、排上「滚到眼前 + 闪一下」', async () => {
  const bundle = await bootstrap({ moduleUrl: '../client.js?recent-click' })
  bundle.module.apply(bundle.ctx)
  const calls = []
  // 5 = workspacesOpen（先折着），6 = expanded（项目都收着），18 = locateTarget
  const tree = renderFrom(bundle, workspaceOnlyState(), { wide: true }, { 5: false, 6: new Set() }, calls)
  const row = recentRows(tree).find((node) => node.props['data-recent-session-id'] === 'session-cccc3333')
  assert.ok(row, '工作区里的那条也在「最近」里')
  collectByType(row, 'button')
    .find((node) => node.props.className === 'tsb-row-main')
    .props.onClick()

  assert.deepEqual(bundle.opened, ['session-cccc3333'], '点一条先打开它')
  const slots = calls.map(([index]) => index)
  assert.ok(slots.includes(5), '工作区组跟着展开')
  assert.ok(slots.includes(6), '它所属的项目（ws:w-plain）跟着展开')
  const locate = calls.find(([index]) => index === 18)
  assert.equal(locate?.[1]?.id, 'session-cccc3333', '然后才排定位')
  assert.equal(locate?.[1]?.flash, true, '显式点开的那次要闪一下')
})

test('搜索框开着（还没输词）时点「最近」：先收起搜索（清词 + 收框），再开再定位', async () => {
  const bundle = await bootstrap({ moduleUrl: '../client.js?recent-click-search' })
  bundle.module.apply(bundle.ctx)
  const calls = []
  // 7 = query，8 = searchOpen：框开着但没词——树与「最近」都还在（有词时整块让位，见另一条用例）
  const tree = renderFrom(bundle, workspaceOnlyState(), { wide: true }, { 8: true }, calls)
  const row = recentRows(tree).find((node) => node.props['data-recent-session-id'] === 'session-cccc3333')
  assert.ok(row, '空词的搜索框不影响这一块')
  collectByType(row, 'button')
    .find((node) => node.props.className === 'tsb-row-main')
    .props.onClick()

  assert.deepEqual(calls.slice(0, 2), [
    [7, ''],
    [8, false],
  ], '先清词、再收框')
  assert.deepEqual(bundle.opened, ['session-cccc3333'])
  assert.equal(calls.find(([index]) => index === 18)?.[1]?.id, 'session-cccc3333')
})

test('「最近」只是入口：不挂 data-session-id / aria-current，不抢「你在这里」', async () => {
  const bundle = await clientWithCurrent('session-aaaa1111', 'recent-not-anchor')
  const tree = renderFrom(bundle, fixtureState())
  assert.ok(recentRows(tree).some((row) => row.props['data-recent-session-id'] === 'session-aaaa1111'))

  const claiming = recentRows(tree).filter(
    (row) => row.props['data-session-id'] !== undefined || row.props['aria-current'] !== undefined,
  )
  assert.deepEqual(claiming, [], '定位的账本与「你在这里」都只属于树上那行')

  const treeRow = sessionRowById(tree, 'session-aaaa1111')
  assert.equal(treeRow.props['data-session-id'], 'session-aaaa1111')
  assert.match(String(treeRow.props.className), /\bis-current\b/)
})

test('「最近」跟着归档过滤走：隐藏时不列归档会话，切到「全部对话」才出现', () => {
  const hiddenIds = recentRows(render(fixtureWithArchives())).map((row) => row.props['data-recent-session-id'])
  assert.equal(hiddenIds.includes('session-dddd4444'), false, '默认「隐藏已归档」：归档那条不进')

  const shown = render(fixtureWithArchives(), { wide: true }, { 9: 'show' })
  assert.equal(
    recentRows(shown).some((row) => row.props['data-recent-session-id'] === 'session-dddd4444'),
    true,
    '切到「全部对话」后它也在最近里',
  )
})

test('搜索开着时整块「最近」让位给结果页；没有会话时连组标题都不画', () => {
  const searching = render(fixtureState(), { wide: true }, { 7: '聊聊', 8: true })
  assert.equal(recentRows(searching).length, 0, '搜索时不画')
  assert.equal(recentGroup(searching), undefined, '组标题也不留')

  const empty = render(bulkTasksState(0))
  assert.equal(recentGroup(empty), undefined, '一条会话都没有：整块不画，不留空壳')
})

test('「最近」能折起来：收起来只剩组标题，计数还在', () => {
  const tree = render(fixtureState(), { wide: true }, { 20: false })
  assert.equal(recentRows(tree).length, 0, '折起来就没有行')
  const group = recentGroup(tree)
  assert.ok(group, '组标题照旧在')
  assert.match(collectText(group).join(''), /最近3$/, '标题 + 计数：折起来也知道有几条')
})

test('「最近」的样式：日期 11px / caption 灰，查看更多挂自己的类', () => {
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-recent-date \{[^}]*font-size: 11px/, '日期比会话行的相对时间再轻一档')
  assert.match(css, /\.tsb-recent-date \{[^}]*--dsw-alias-label-caption/, '走 DSH 令牌')
  assert.match(css, /\.tsb-recent-more \{/, '「查看更多」有自己的类（与「展开其余 N 个会话」区分）')
})

// ================= v0.15：项目块「先铺 8 个 + 一行更多」 =================
//
// 官人原话：「项目过多 会拉很长」，随后又否掉了「两个可折桶标题」的初版（「折叠太多了目前已经有3个了」）。
// 所以这一段守的是三件事：
//   1. 长度封顶（只铺 PROJECT_LIMIT 个，其余落一行「更多 N 个项目」）；
//   2. **折叠层数一个不涨**（分隔是小标题、摊开是文字按钮，都不带三角）；
//   3. 两张豁免牌（当前项目 / 在跑的项目）不许被收进「更多」里。

/**
 * v0.15 的项目块 fixture：`count` 个工作区，各带一条成员会话。
 * 越靠后登记的越「新用」（activityAt 更大），于是「按活跃倒序」与「按登记顺序」正好相反——
 * 用例因此能分辨实现到底有没有排序。
 * @param {number} count - 工作区个数。
 * @returns {object} 与 Host `state` 同形的状态。
 */
function manyProjectsState(count) {
  const state = fixtureState()
  state.workspaces = Array.from({ length: count }, (_, index) => {
    const number = index + 1
    return {
      id: `w-${String(number).padStart(2, '0')}`,
      title: `项目${number}`,
      path: `F:\proj\p${number}`,
      order: index,
      sessionIds: [`session-p${number}`],
      live: [],
    }
  })
  state.sessionMeta = Object.fromEntries(
    state.workspaces.map((workspace, index) => [
      workspace.sessionIds[0],
      // 相对「刚才」的固定点：比快照里的 updatedAt 新一档，顺序可预期又不会跑成未来时间
      { activityAt: Date.now() - 1_000_000 + index * 1_000 },
    ]),
  )
  state.totals = { sessions: count, days: 0, workspaces: count, workspaceSessions: count }
  return state
}

/**
 * 项目行（工作区行）：`.tsb-row` 且缩进 10px。
 * @param {object} tree - 元素树。
 * @returns {object[]} 项目行节点。
 */
function projectRows(tree) {
  return collectByType(tree, 'div').filter((node) => {
    const className = String(node.props.className ?? '').split(' ')
    if (className[0] !== 'tsb-row') return false
    // 「最近」那一块的入口行也是 .tsb-row / 10px，但它不是项目行（v0.14 的账本，别混进来）
    if (className.includes('tsb-recent')) return false
    return node.props.style?.['--tsb-indent'] === '10px'
  })
}

/**
 * 项目行上的标题（按画出来的顺序）。
 * @param {object} tree - 元素树。
 * @returns {string[]} 标题数组。
 */
function projectTitles(tree) {
  return projectRows(tree).map((node) => collectText(node).find((text) => text.startsWith('项目')) ?? '')
}

/**
 * 树里所有「按天小标题」档的节点（任务按天 + 项目分段）。
 * @param {object} tree - 元素树。
 * @returns {string[]} 逐条的文本。
 */
function dayLabelTexts(tree) {
  return collectByType(tree, 'div')
    .filter((node) => String(node.props.className ?? '') === 'tsb-day')
    .map((node) => collectText(node).join(''))
}

test('v0.15：项目超过 8 个只铺 8 个，其余落成一行「更多 N 个项目」', () => {
  const tree = render(manyProjectsState(10))

  assert.equal(projectRows(tree).length, 8, '先铺 8 个，不再一路铺到底')
  const labels = dayLabelTexts(tree)
  assert.ok(labels.includes('最近用过8'), '第一段挂「最近用过 + 条数」')
  assert.ok(labels.includes('更早2'), '第二段挂「更早 + 条数」')

  const more = moreSessionsButton(tree)
  assert.ok(more, '收起来的那两条要有入口')
  assert.equal(collectText(more).join(''), '更多 2 个项目', '写清还剩几个')
  assert.equal(more.props['aria-expanded'], false)
})

test('v0.15：项目按最后活跃倒序，不按登记顺序（常用的自己浮上来）', () => {
  const tree = render(manyProjectsState(10))
  assert.deepEqual(
    projectTitles(tree),
    ['项目10', '项目9', '项目8', '项目7', '项目6', '项目5', '项目4', '项目3'],
    '最新用的 w-10 排第一；登记顺序恰好相反',
  )
})

test('v0.15：点「更多 N 个项目」摊开全部，按钮换成「收起」', () => {
  const calls = []
  const tree = render(manyProjectsState(10), undefined, {}, calls)
  moreSessionsButton(tree).props.onClick()
  assert.deepEqual(calls.at(-1), [22, true], '打开的是序号 22 的 olderProjectsOpen')

  const opened = render(manyProjectsState(10), undefined, { 22: true })
  assert.equal(projectRows(opened).length, 10, '摊开后全铺')
  const more = moreSessionsButton(opened)
  assert.equal(collectText(more).join(''), '收起')
  assert.equal(more.props['aria-expanded'], true)
})

test('v0.15：分段小标题不带折叠三角——侧栏的折叠仍是「三个组标题 + 每个项目行一个」', () => {
  const tree = render(manyProjectsState(10))
  const chevrons = collectByType(tree, 'span').filter((node) =>
    String(node.props.className ?? '').split(' ').includes('tsb-chev'),
  )
  assert.equal(chevrons.length, 3 + 8, '3 个组标题 + 画出来的 8 个项目行；分段一个都没加')
})

test('v0.15：项目不多（8 个以内）时不画分段小标题，也不画「更多」', () => {
  const tree = render(manyProjectsState(8))
  assert.equal(projectRows(tree).length, 8)
  assert.ok(
    !dayLabelTexts(tree).some((text) => text.startsWith('最近用过') || text.startsWith('更早')),
    '没有分段就没有小标题',
  )
  assert.equal(moreSessionsButton(tree), undefined, '也没有「更多」')
})

test('v0.15：排到 8 名之外但在跑的项目照样露脸', () => {
  SESSION_STATUSES.set('session-p2', { running: true, pendingInteraction: undefined, completionUnread: false })
  try {
    const tree = render(manyProjectsState(10))
    assert.equal(projectRows(tree).length, 9, '8 个 + 那条在跑的')
    assert.ok(projectTitles(tree).includes('项目2'), '在跑的那个项目要在眼前')
    assert.equal(collectText(moreSessionsButton(tree)).join(''), '更多 1 个项目', '折起来的条数如实扣掉露脸的那条')
  } finally {
    SESSION_STATUSES.delete('session-p2')
  }
})

test('v0.15：当前会话所在的项目不会被收进「更多」里（否则自动定位每拍都想展开它）', async () => {
  // 「当前会话」由快照的 retainedBy.mainView 认定，所以得挑一条真在 SESSION_SUMMARIES 里的会话，
  // 把它塞进登记最旧的那个项目（w-01）——它本来会被收进「更多」。
  const state = manyProjectsState(10)
  state.workspaces[0].sessionIds = ['session-cccc3333']
  delete state.sessionMeta['session-p1']
  const currentClient = await bootstrap({
    current: 'session-cccc3333',
    moduleUrl: '../client.js?project-limit-current',
  })
  currentClient.module.apply(currentClient.ctx)
  const tree = renderFrom(currentClient, state)
  assert.ok(projectTitles(tree).includes('项目1'), 'w-01 最后活跃最旧，但它装着当前会话，得留在眼前')
  assert.equal(projectRows(tree).length, 9)
  assert.equal(collectText(moreSessionsButton(tree)).join(''), '更多 1 个项目')
})

test('v0.15：分段的样式——小标题沿用按天那一档，条数走 caption 灰', () => {
  const css = client.styles[0].textContent
  assert.match(css, /\.tsb-day-count \{[^}]*margin-left: auto/, '条数贴右边')
  assert.match(css, /\.tsb-day-count \{[^}]*--dsw-alias-label-caption/, '走 DSH 令牌')
  assert.match(css, /\.tsb-more-sessions \{[^}]*height: 28px/, '「更多 N 个项目」与会话的overflow 同高')
})
