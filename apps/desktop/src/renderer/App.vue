<template>
  <div class="app-shell" :data-theme="theme">
    <div class="topbar">
      <span class="brand">墨铸</span>
      <input class="title-input" :value="store.currentBook?.title || ''" @change="onBookTitle" />
      <span class="hint">{{ store.currentBook?.author || '' }}</span>
      <div class="spacer"></div>
      <button class="btn sm" @click="theme = theme === 'light' ? 'night' : 'light'">
        {{ theme === 'night' ? '☀ 日间' : '☾ 夜间' }}
      </button>
      <select v-model="theme" class="btn sm" style="padding:4px 6px">
        <option value="light">默认</option>
        <option value="night">夜间</option>
        <option value="eye">护眼</option>
        <option value="paper">羊皮纸</option>
      </select>
      <button class="btn" @click="store.exportChapter">导出本章</button>
      <button class="btn primary" @click="store.exportBook">导出整书</button>
    </div>

    <div class="main">
      <aside class="sidebar">
        <div class="sidebar-head">
          <span class="section-label">目录</span>
          <div class="row">
            <button class="btn sm" @click="store.addVolume()" title="新建卷">+卷</button>
            <button class="btn sm" @click="onAddChapter" title="新建章">+章</button>
          </div>
        </div>
        <div class="tree">
          <template v-for="v in store.currentBook?.volumes || []" :key="v.id">
            <div class="tree-row volume" @click="toggleVolume(v.id)">
              <span class="caret">{{ expanded[v.id] ? '▾' : '▸' }}</span>
              <span>{{ v.title }}</span>
              <span class="wc">{{ volWords(v) }}</span>
            </div>
            <template v-if="expanded[v.id]">
              <div
                v-for="c in v.chapters" :key="c.id"
                class="tree-row chapter"
                :class="{ selected: c.id === store.currentChapterId }"
                @click="store.currentChapterId = c.id"
                @dblclick="onRenameChapter(c)"
              >
                <span>{{ c.title }}</span>
                <span class="wc">{{ countWords(c.content) }}</span>
              </div>
            </template>
          </template>
        </div>
        <div class="sidebar-head" style="border-top:1px solid var(--border);border-bottom:none">
          <span class="section-label">{{ syncLabel }}</span>
          <button class="btn sm" @click="openSync">同步</button>
        </div>
      </aside>

      <section class="editor-area">
        <div class="toolbar">
          <button class="btn sm" @click="store.formatCurrent(presetId, blankBetween)">一键排版</button>
          <label class="hint">预设</label>
          <select v-model="presetId">
            <option v-for="p in store.presets" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <label class="row hint" style="gap:4px">
            <input type="checkbox" v-model="blankBetween" /> 段间空行
          </label>
          <span style="width:12px"></span>
          <button class="btn sm" @click="findReplaceOpen = true">查找替换</button>
          <button class="btn sm" @click="lockOpen = true">强制锁定</button>
          <button class="btn sm" @click="presetOpen = true">排版设置</button>
          <div class="spacer"></div>
          <button class="btn sm" @click="store.ensureCurrent(); rightOpen = !rightOpen">
            {{ rightOpen ? '收起面板' : '大纲 / 人物 / 取名' }}
          </button>
        </div>

        <div class="editor-wrap">
          <div class="editor">
            <textarea
              ref="editorEl"
              :value="store.currentChapter?.content || ''"
              @input="onInput"
              spellcheck="false"
              placeholder="在此开始码字……"
            ></textarea>
          </div>

          <aside class="right-panel" :class="{ open: rightOpen }">
            <div class="inner">
              <div class="panel-tabs">
                <div class="panel-tab" :class="{active: tab==='outline'}" @click="tab='outline'">大纲</div>
                <div class="panel-tab" :class="{active: tab==='mindmap'}" @click="tab='mindmap'">思维导图</div>
                <div class="panel-tab" :class="{active: tab==='chars'}" @click="tab='chars'">人物</div>
                <div class="panel-tab" :class="{active: tab==='names'}" @click="tab='names'">取名</div>
              </div>
              <div class="panel-body">
                <OutlinePanel v-if="tab==='outline' || tab==='mindmap'" :mode="tab" />
                <CharacterPanel v-else-if="tab==='chars'" />
                <NameGenerator v-else />
              </div>
            </div>
          </aside>
        </div>

        <div class="statusbar">
          <span>全书 <b>{{ store.totalWords }}</b> 字</span>
          <span>本章 <b>{{ store.chapterWords }}</b> 字</span>
          <span>本次 <b>{{ live.sessionChars }}</b> 字</span>
          <span>速度 <b>{{ live.speed }}</b> 字/分</span>
          <span>码字 <b>{{ fmtDuration(live.activeMs) }}</b></span>
          <span>空闲 <b>{{ fmtDuration(live.idleMs) }}</b></span>
          <div class="spacer"></div>
          <span><i class="dot" :class="store.syncState"></i>{{ store.statusText }}</span>
          <span>{{ clock }}</span>
        </div>
      </section>
    </div>

    <div v-if="findReplaceOpen" class="modal-mask" @click.self="findReplaceOpen=false">
      <div class="modal">
        <h3>查找替换（本章）</h3>
        <div class="field"><label>查找</label><input v-model="findText" /></div>
        <div class="field"><label>替换为</label><input v-model="replaceText" /></div>
        <div class="hint" v-if="findText">匹配 {{ matchCount }} 处</div>
        <div class="actions">
          <button class="btn" @click="findReplaceOpen=false">取消</button>
          <button class="btn primary" @click="doReplaceAll">全部替换</button>
        </div>
      </div>
    </div>

    <div v-if="lockOpen" class="modal-mask" @click.self="lockOpen=false">
      <div class="modal">
        <h3>强制锁定</h3>
        <div class="row">
          <div class="field" style="flex:1">
            <label>字数目标</label>
            <input type="number" v-model.number="lockChars" min="100" max="100000" />
          </div>
          <div class="field" style="flex:1">
            <label>时长（分钟）</label>
            <input type="number" v-model.number="lockMinutes" min="1" max="600" />
          </div>
        </div>
        <div class="hint">达成任一目标后自动解除；上限已设置，避免无法退出。</div>
        <div class="actions">
          <button class="btn" @click="lockOpen=false">取消</button>
          <button class="btn primary" @click="startLock">开始锁定</button>
        </div>
      </div>
    </div>

    <div v-if="presetOpen" class="modal-mask" @click.self="presetOpen=false">
      <div class="modal">
        <h3>排版预设</h3>
        <div class="row wrap">
          <div class="field" style="width:48%">
            <label>首行缩进（字）</label>
            <input type="number" v-model.number="draftPreset.bodyIndentChars" min="0" max="8" />
          </div>
          <div class="field" style="width:48%">
            <label>字号（磅）</label>
            <input type="number" v-model.number="draftPreset.fontSize" min="10" max="36" />
          </div>
          <div class="field" style="width:48%">
            <label>行距（倍）</label>
            <input type="number" step="0.1" v-model.number="draftPreset.lineSpacing" min="1" max="3" />
          </div>
          <div class="field" style="width:48%">
            <label>字体</label>
            <input v-model="draftPreset.fontFamily" />
          </div>
        </div>
        <div class="actions">
          <button class="btn" @click="presetOpen=false">取消</button>
          <button class="btn primary" @click="savePreset">保存预设</button>
        </div>
      </div>
    </div>

    <div v-if="syncOpen" class="modal-mask" @click.self="syncOpen=false">
      <div class="modal">
        <h3>云端同步</h3>
        <div v-if="store.syncUser" class="card">
          <div class="row">
            <span class="chip">{{ store.syncUser.name || store.syncUser.id.slice(0,8) }}</span>
            <span class="hint">已登录云端</span>
          </div>
        </div>
        <div v-else class="hint" style="line-height:1.7;margin-bottom:10px">
          当前为本地优先模式。登录云端账号后，可整书上传与章节双向同步；冲突会自动生成副本，不覆盖本地稿件。
        </div>
        <div class="col" style="gap:8px">
          <button v-if="!store.syncUser" class="btn primary" @click="syncOpen=false; loginOpen=true">登录云端账号</button>
          <template v-else>
            <button class="btn primary" @click="doCloudPushBook">上传整书到云端</button>
            <button class="btn" @click="doCloudSyncChapter">同步当前章节</button>
            <button class="btn sm" @click="doCloudSignOut">退出登录</button>
          </template>
        </div>
        <div class="field" style="margin-top:12px">
          <label>状态</label>
          <input :value="syncLabel" readonly />
        </div>
        <div class="hint" style="margin-top:6px">{{ store.statusText }}</div>
        <div class="actions">
          <button class="btn" @click="syncOpen=false">关闭</button>
        </div>
      </div>
    </div>

    <LoginDialog v-if="loginOpen" @close="loginOpen=false" @logged-in="onLoggedIn" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { countChineseWords, contentHash, StatsTracker } from '@inkforge/core'
import { useStore } from './store'
import OutlinePanel from './components/OutlinePanel.vue'
import CharacterPanel from './components/CharacterPanel.vue'
import NameGenerator from './components/NameGenerator.vue'
import LoginDialog from './components/LoginDialog.vue'

const store = useStore()
const theme = ref<'light'|'night'|'eye'|'paper'>('light')
const rightOpen = ref(false)
const tab = ref<'outline'|'mindmap'|'chars'|'names'>('outline')
const editorEl = ref<HTMLTextAreaElement | null>(null)
const expanded = reactive<Record<string, boolean>>({})
const clock = ref('')
const presetId = ref(store.presets[0]?.id || 'default')
const blankBetween = ref(true)

let tracker = new StatsTracker(store.currentChapter?.content || '')
const live = reactive({ sessionChars: 0, totalChars: 0, speed: 0, activeMs: 0, idleMs: 0 })
let tick: ReturnType<typeof setInterval> | undefined

const findReplaceOpen = ref(false)
const findText = ref('')
const replaceText = ref('')
const matchCount = computed(() => {
  const c = store.currentChapter?.content || ''
  if (!findText.value) return 0
  return c.split(findText.value).length - 1
})
const lockOpen = ref(false)
const lockChars = ref(3000)
const lockMinutes = ref(30)
const lock = reactive({ active: false, startChars: 0, startTime: 0 })
const presetOpen = ref(false)
const draftPreset = reactive({ ...store.presets[0] })
const syncOpen = ref(false)
const syncLabel = computed(() => ({
  idle: '未同步', syncing: '同步中…', success: '已同步', error: '同步失败',
}[store.syncState]))

function countWords(t: string) { return countChineseWords(t) }
function volWords(v: { chapters: {content:string}[] }) {
  return v.chapters.reduce((n, c) => n + countChineseWords(c.content), 0)
}
function toggleVolume(id: string) { expanded[id] = !expanded[id] }
function onBookTitle(e: Event) {
  if (store.currentBook) store.currentBook.title = (e.target as HTMLInputElement).value
  store.persist()
}
function onAddChapter() {
  const v = store.currentBook?.volumes[0]
  if (v) { store.addChapter(v.id); expanded[v.id] = true }
}
function onRenameChapter(c: {id:string;title:string}) {
  const name = window.prompt('章节标题', c.title)
  if (name) store.renameChapter(c.id, name)
}
function onInput(e: Event) {
  const v = (e.target as HTMLTextAreaElement).value
  store.updateContent(v)
  tracker.update(v)
  refreshLive()
}
function refreshLive() {
  const s = tracker.snapshot(store.totalWords)
  live.sessionChars = s.sessionChars
  live.totalChars = s.totalChars
  live.speed = s.speed
  live.activeMs = s.activeMs
  live.idleMs = s.idleMs
}
function fmtDuration(ms: number) {
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${m}分${String(s).padStart(2,'0')}秒`
}
function doReplaceAll() {
  const c = store.currentChapter
  if (!c || !findText.value) return
  c.content = c.content.split(findText.value).join(replaceText.value)
  c.hash = contentHash(c.content)
  c.rev += 1
  c.updatedAt = Date.now()
  store.persist()
  findReplaceOpen.value = false
}
function startLock() {
  lock.active = true
  lock.startChars = store.chapterWords
  lock.startTime = Date.now()
  lockOpen.value = false
  store.setSync('idle', `锁定中：${lockChars.value}字 / ${lockMinutes.value}分`)
}
function checkLock() {
  if (!lock.active) return
  const gained = store.chapterWords - lock.startChars
  const mins = (Date.now() - lock.startTime) / 60000
  if (gained >= lockChars.value || mins >= lockMinutes.value) {
    lock.active = false
    store.setSync('success', '锁定目标达成')
  }
}
function savePreset() {
  const p = {
    id: presetId.value,
    name: `自定义 ${new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}`,
    firstLineIndent: draftPreset.bodyIndentChars,
    paragraphSpacing: 0,
    lineSpacing: draftPreset.lineSpacing,
    fontSize: draftPreset.fontSize,
    fontFamily: draftPreset.fontFamily,
    alignment: 'left' as const,
    bodyIndentChars: draftPreset.bodyIndentChars,
  }
  const i = store.presets.findIndex((x) => x.id === presetId.value)
  if (i >= 0) store.presets[i] = p
  else store.presets.push(p)
  presetOpen.value = false
  store.persist()
}
function mockSync() {
  store.setSync('syncing', '同步中…')
  setTimeout(() => store.setSync('success', '已同步（本地）'), 700)
}
function openSync() {
  syncOpen.value = true
  store.initCloud()
}
const loginOpen = ref(false)
async function onLoggedIn() {
  await store.initCloud()
  syncOpen.value = true
}
async function doCloudPushBook() {
  const r = await store.cloudPushBook()
  if (!r.ok) window.alert(`同步失败：${r.error}`)
}
async function doCloudSyncChapter() {
  const r = await store.cloudSyncChapter()
  if (!r.ok) window.alert(`同步失败：${r.error}`)
}
async function doCloudSignOut() {
  await store.cloudSignOut()
}

watch(() => store.currentChapterId, () => {
  tracker = new StatsTracker(store.currentChapter?.content || '')
  refreshLive()
})
watch(() => store.currentBook, (b) => {
  if (b) b.volumes.forEach((v) => { expanded[v.id] = true })
}, { immediate: true })

let clockTimer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await store.hydrate()
  store.currentBook?.volumes.forEach((v) => { expanded[v.id] = true })
  clockTimer = setInterval(() => { clock.value = new Date().toLocaleTimeString('zh-CN', {hour12:false}) }, 1000)
  tick = setInterval(() => { refreshLive(); checkLock() }, 1000)
})
onUnmounted(() => {
  if (clockTimer) clearInterval(clockTimer)
  if (tick) clearInterval(tick)
})
</script>
