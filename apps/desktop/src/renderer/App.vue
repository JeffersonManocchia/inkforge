<template>
  <div class="app-shell" :data-theme="theme">
    <div v-if="!store.hydrated" class="app-loading">正在载入草稿…</div>

    <!-- 书架视图 -->
    <LibraryView
      v-else-if="view === 'library'"
      :theme="theme"
      @update:theme="theme = $event"
      @open="enterEditor"
    />

    <!-- 编辑视图 -->
    <template v-else>
      <div class="topbar">
        <button class="btn sm" title="返回书架" @click="view = 'library'">← 书架</button>
        <span class="brand">墨铸</span>
        <input class="title-input" :value="store.currentBook?.title || ''" @change="onBookTitle" />
        <span class="hint">{{ store.currentBook?.author || '' }}</span>
        <div class="spacer"></div>
        <button class="btn sm" @click="toggleNight">{{ theme === 'night' ? '☀ 日间' : '☾ 夜间' }}</button>
        <select v-model="theme" class="btn sm theme-select" title="界面配色">
          <option value="light">默认</option>
          <option value="night">夜间</option>
          <option value="eye">护眼</option>
          <option value="paper">羊皮纸</option>
        </select>
        <button class="btn sm" title="写作设置（新建章节编号风格等）" @click="openSettings">设置</button>
      </div>

      <div class="tabbar">
        <div
          v-for="b in store.openBooks"
          :key="b.id"
          class="book-tab"
          :class="{ active: b.id === store.currentBookId }"
          :title="b.title"
          @click="switchTab(b.id)"
        >
          <span class="tab-title">{{ b.title }}</span>
          <span class="tab-close" title="关闭标签（不删除书籍）" @click.stop="closeTab(b.id)">×</span>
        </div>
        <button class="btn sm tab-add" title="打开书架" @click="view = 'library'">＋ 书架</button>
        <div class="spacer"></div>
        <span v-if="store.targetWords" class="hint tab-progress">
          目标 {{ fmtNum(store.targetWords) }} 字 · 还差 {{ fmtNum(store.remainingWords) }} 字（{{ store.bookProgressPct }}%）
        </span>
        <span v-else class="hint tab-progress">未设目标字数</span>
      </div>

      <div class="main">
        <aside class="sidebar" :style="sidebarStyle">
          <div class="sidebar-head">
            <span class="section-label">目录</span>
            <div class="row">
              <button class="btn sm" title="新建卷" @click="onAddVolume">+ 卷</button>
              <button class="btn sm" title="在当前卷新建章" @click="onAddChapterCurrent">+ 章</button>
            </div>
          </div>
          <div class="tree">
            <template v-for="v in store.currentBook?.volumes || []" :key="v.id">
              <div class="tree-row volume" @click="toggleVolume(v.id)" @dblclick="startRenameVolume(v)">
                <span class="caret">{{ collapsedVolumes[v.id] ? '▸' : '▾' }}</span>
                <input
                  v-if="renameTarget?.kind === 'volume' && renameTarget.id === v.id"
                  :ref="bindRenameInput"
                  v-model="renameDraft"
                  class="tree-rename"
                  maxlength="60"
                  aria-label="卷标题"
                  @click.stop
                  @dblclick.stop
                  @keydown.enter.prevent="commitRename"
                  @keydown.esc.prevent="cancelRename"
                  @blur="commitRename"
                />
                <template v-else>
                  <span class="vol-title" title="双击重命名本卷">{{ v.title }}</span>
                  <button class="tree-edit" title="重命名本卷" @click.stop="startRenameVolume(v)">✎</button>
                </template>
                <span class="wc">{{ volWords(v) }}</span>
                <button class="btn sm add-chapter-btn" title="在本卷新建章节" @click.stop="onAddChapter(v.id)">+章</button>
              </div>
              <template v-if="!collapsedVolumes[v.id]">
                <div
                  v-for="c in v.chapters"
                  :key="c.id"
                  class="tree-row chapter"
                  :class="{ selected: c.id === store.currentChapterId }"
                  @click="store.currentChapterId = c.id"
                  @dblclick="startRenameChapter(c)"
                >
                  <input
                    v-if="renameTarget?.kind === 'chapter' && renameTarget.id === c.id"
                    :ref="bindRenameInput"
                    v-model="renameDraft"
                    class="tree-rename"
                    maxlength="80"
                    aria-label="章节标题"
                    @click.stop
                    @dblclick.stop
                    @keydown.enter.prevent="commitRename"
                    @keydown.esc.prevent="cancelRename"
                    @blur="commitRename"
                  />
                  <template v-else>
                    <span class="chap-title" title="双击重命名本章">{{ c.title }}</span>
                    <button class="chap-edit" title="重命名本章" @click.stop="startRenameChapter(c)">✎</button>
                  </template>
                  <span class="wc">{{ countWords(c.content) }}</span>
                  <button class="chap-del" title="删除本章" @click.stop="onDeleteChapter(c)">×</button>
                </div>
              </template>
            </template>
          </div>
          <div class="sidebar-foot">
            <template v-if="store.targetWords">
              <div class="progress" style="margin-bottom: 5px">
                <i :style="{ width: store.bookProgressPct + '%' }"></i>
              </div>
              <div class="hint">
                目标 {{ fmtNum(store.targetWords) }} 字 · 已写 {{ fmtNum(store.totalWords) }} 字 · 距目标
                <b>{{ fmtNum(store.remainingWords) }}</b> 字
              </div>
            </template>
            <div v-else class="hint">未设目标字数，可在书架「设置」里预设。</div>
            <div class="row" style="margin-top: 6px">
              <span class="hint">{{ syncLabel }}</span>
              <div class="spacer"></div>
              <button class="btn sm" @click="openSync">同步</button>
            </div>
          </div>
        </aside>

        <div
          class="resizer resizer-left"
          :class="{ dragging: resizingSide === 'left' }"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整左侧目录宽度"
          title="拖动调整目录宽度（最大 420px，双击恢复默认）"
          @pointerdown.prevent="startResize('left', $event)"
          @dblclick="resetSidebarWidth"
        ></div>

        <section class="editor-area">
          <div class="toolbar">
            <button class="btn sm" @click="formatCurrent">一键排版</button>
            <label class="hint">预设</label>
            <select v-model="presetId" class="mini-select">
              <option v-for="p in store.presets" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <label class="row hint" style="gap: 4px">
              <input type="checkbox" v-model="blankBetween" /> 段间空行
            </label>
            <button class="btn sm" @click="openPresetSettings">排版设置</button>
            <button class="btn sm" @click="findReplaceOpen = true">查找替换</button>
            <button
              class="btn sm proof-btn"
              data-action="proofread"
              title="检查当前章节的常见错别字与人物名疑似误写（依据人物卡姓名），逐条确认后修改"
              @click="proofOpen = true"
            >纠错<template v-if="proofHitCount"> ({{ proofHitCount }})</template></button>
            <span class="toolbar-sep"></span>
            <button
              class="btn sm ai-btn"
              data-action="polish-chapter"
              title="调用默认 AI 对整章正文润色；左右对照确认后才替换，原文自动保留副本"
              @click="openChapterPolish"
            >全章润色</button>
            <button
              class="btn sm ai-btn"
              data-action="polish-selection"
              title="先在正文中选中一段文字，再点此用 AI 只润色选中部分"
              @click="openSelectionPolish"
            >选区润色</button>
            <button
              class="btn sm ai-btn"
              data-action="continue-chapter"
              title="卡文时让 AI 紧接本章末尾续写；结果在独立确认窗口中预览，确认后才追加到正文，未确认关闭自动保存为副本"
              @click="openChapterContinue"
            >AI 续写</button>
            <span class="hint fmt-tip">排版、格式、查找与 AI 写作在顶部；其它功能在右侧竖排工具栏</span>
          </div>

          <FeeMeter @open-settings="feeOpen = true" />

          <div class="editor-wrap">
            <div class="editor">
              <RichEditor
                ref="richRef"
                :content-style="editorStyle"
                placeholder="在此开始码字……"
                @change="onEditorChange"
              />
            </div>

            <div
              class="resizer resizer-right"
              :class="{ dragging: resizingSide === 'right' }"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整右侧工具栏宽度"
              title="拖动调整右侧工具栏宽度（最大 6 列选项，双击恢复默认）"
              @pointerdown.prevent="startResize('right', $event)"
              @dblclick="resetRightToolsWidth"
            ></div>

            <div class="right-dock">
              <!-- 右侧竖排工具栏：所有非文本编辑功能集中在这里 -->
              <nav class="right-tools" :style="rtStyle" aria-label="右侧工具栏">
                <div class="rt-group">
                  <span class="rt-group-label">工作台</span>
                  <button class="rt-btn" title="大纲编辑（独立窗口）" @click="openWindow('outline')">
                    <span class="rt-ico">▤</span><span class="rt-txt">大纲</span>
                  </button>
                  <button class="rt-btn" title="思维导图（独立窗口）" @click="openWindow('mindmap')">
                    <span class="rt-ico">⌘</span><span class="rt-txt">导图</span>
                  </button>
                  <button class="rt-btn" title="人物与关系图（独立窗口）" @click="openWindow('characters')">
                    <span class="rt-ico">◉</span><span class="rt-txt">人物</span>
                  </button>
                  <button class="rt-btn" title="取名器（独立窗口）" @click="openWindow('names')">
                    <span class="rt-ico">✦</span><span class="rt-txt">取名</span>
                  </button>
                  <button class="rt-btn" title="小说节点 · 细纲与完成度（独立窗口）" @click="openWindow('storynodes')">
                    <span class="rt-ico">▦</span><span class="rt-txt">节点</span>
                  </button>
                </div>
                <div class="rt-group">
                  <span class="rt-group-label">辅助</span>
                  <button class="rt-btn" title="灵感随笔（独立窗口）" @click="openWindow('notes')">
                    <span class="rt-ico">✎</span><span class="rt-txt">灵感</span>
                  </button>
                  <button class="rt-btn" title="敏感词检测" @click="sensitiveOpen = true">
                    <span class="rt-ico">⚠</span><span class="rt-txt">敏感词</span>
                  </button>
                  <button class="rt-btn" title="时光机 · 历史版本" @click="historyOpen = true">
                    <span class="rt-ico">↺</span><span class="rt-txt">时光机</span>
                  </button>
                  <button class="rt-btn" :class="{ active: pomoOpen }" title="番茄钟" @click="pomoOpen = !pomoOpen">
                    <span class="rt-ico">◷</span><span class="rt-txt">番茄钟</span>
                  </button>
                  <button class="rt-btn" title="稿费预测" @click="feeOpen = true">
                    <span class="rt-ico">¥</span><span class="rt-txt">稿费</span>
                  </button>
                  <button class="rt-btn" title="强制锁定（字数/时长）" @click="lockOpen = true">
                    <span class="rt-ico">锁</span><span class="rt-txt">锁定</span>
                  </button>
                  <button class="rt-btn" title="AI 服务与额度查询（独立窗口；BYOK，只看余额不扣费）" @click="openWindow('ai')">
                    <span class="rt-ico">◈</span><span class="rt-txt">AI额度</span>
                  </button>
                </div>
                <div class="rt-group">
                  <span class="rt-group-label">输出</span>
                  <button class="rt-btn" title="云端同步" @click="openSync">
                    <span class="rt-ico">☁</span><span class="rt-txt">同步</span>
                  </button>
                  <button class="rt-btn" title="把当前章节导出为 Word" @click="doExportChapter">
                    <span class="rt-ico">↓</span><span class="rt-txt">本章</span>
                  </button>
                  <button class="rt-btn" title="把整本书导出为 Word" @click="doExportBook">
                    <span class="rt-ico">⇩</span><span class="rt-txt">整书</span>
                  </button>
                </div>
                <div class="spacer"></div>
                <button
                  class="rt-btn rt-preview"
                  :class="{ active: rightOpen }"
                  title="展开 / 收起工作台预览"
                  @click="rightOpen = !rightOpen"
                >
                  <span class="rt-ico">◫</span><span class="rt-txt">预览</span>
                </button>
              </nav>

            <aside class="right-panel" :class="{ open: rightOpen }" :style="rightPanelStyle">
              <div class="inner">
                <div class="panel-head">
                  <span class="section-label">工作台预览</span>
                  <span class="hint">点击卡片打开独立窗口编辑</span>
                </div>
                <div class="panel-body previews">
                  <div class="preview-card" @click="openWindow('outline')">
                    <div class="preview-head"><b>大纲</b><span class="hint">编辑窗口 ↗</span></div>
                    <div v-if="outlinePreview.length" class="preview-tree">
                      <div
                        v-for="r in outlinePreview"
                        :key="r.id"
                        class="pv-row"
                        :style="{ paddingLeft: `${r.depth * 12}px` }"
                      >
                        <span class="pv-dot"></span>{{ r.title }}
                      </div>
                    </div>
                    <div v-else class="hint">暂无大纲节点，点击打开大纲窗口创建。</div>
                  </div>

                  <div class="preview-card" @click="openWindow('mindmap')">
                    <div class="preview-head"><b>思维导图</b><span class="hint">编辑窗口 ↗</span></div>
                    <svg
                      v-if="mindPreview.nodes.length"
                      class="preview-svg"
                      :viewBox="`0 0 ${Math.max(mindPreview.width, 160)} ${Math.max(mindPreview.height, 80)}`"
                      preserveAspectRatio="xMidYMid meet"
                    >
                      <path
                        v-for="(e, i) in mindPreview.edges"
                        :key="i"
                        :d="mindEdge(e.from, e.to)"
                        fill="none"
                        stroke="var(--border)"
                        stroke-width="1.6"
                      />
                      <rect
                        v-for="n in mindPreview.nodes"
                        :key="n.id"
                        :x="n.x"
                        :y="n.y - 9"
                        :width="mindW(n.title)"
                        height="18"
                        rx="4"
                        fill="var(--accent-soft)"
                        stroke="var(--border)"
                      />
                      <text
                        v-for="n in mindPreview.nodes"
                        :key="n.id + 't'"
                        :x="n.x + 5"
                        :y="n.y + 4"
                        font-size="10"
                        fill="var(--text)"
                      >{{ shortTitle(n.title, 6) }}</text>
                    </svg>
                    <div v-else class="hint">暂无导图节点。</div>
                  </div>

                  <div class="preview-card" @click="openWindow('characters')">
                    <div class="preview-head"><b>人物与关系图</b><span class="hint">编辑窗口 ↗</span></div>
                    <div v-if="store.bookCharacters.length" class="row wrap">
                      <span
                        v-for="c in sortedPreviewCharacters.slice(0, 8)"
                        :key="c.id"
                        class="chip"
                        :style="{ borderColor: c.color }"
                      >{{ c.name }}<template v-if="c.importance"> · {{ c.importance }}</template></span>
                      <span class="hint" style="width: 100%">
                        {{ store.bookCharacters.length }} 位人物 · {{ store.bookRelations.length }} 条关系
                      </span>
                    </div>
                    <div v-else class="hint">暂无人物，点击打开人物窗口添加卡片与关系。</div>
                    <svg
                      v-if="charPreview.nodes.length"
                      class="preview-svg"
                      viewBox="0 0 1000 680"
                      preserveAspectRatio="xMidYMid meet"
                    >
                      <line
                        v-for="e in charPreview.edges"
                        :key="e.id"
                        :x1="charPos(e.from).x"
                        :y1="charPos(e.from).y"
                        :x2="charPos(e.to).x"
                        :y2="charPos(e.to).y"
                        stroke="var(--border)"
                        stroke-width="3"
                      />
                      <circle
                        v-for="n in charPreview.nodes"
                        :key="n.id"
                        :cx="n.x"
                        :cy="n.y"
                        :r="n.radius"
                        :fill="n.color"
                      />
                      <text
                        v-for="n in charPreview.nodes"
                        :key="n.id + 't'"
                        :x="n.x"
                        :y="n.y + 8"
                        text-anchor="middle"
                        font-size="22"
                        fill="#fff"
                      >{{ n.name.slice(0, 2) }}</text>
                    </svg>
                  </div>

                  <div class="preview-card" @click="openWindow('names')">
                    <div class="preview-head"><b>取名器</b><span class="hint">编辑窗口 ↗</span></div>
                    <div v-if="store.recentNames.length" class="row wrap">
                      <span v-for="n in store.recentNames.slice(0, 6)" :key="n.full" class="chip">{{ n.full }}</span>
                    </div>
                    <div v-else-if="store.favoriteNames.length" class="row wrap">
                      <span v-for="n in store.favoriteNames.slice(0, 6)" :key="n.full" class="chip">{{ n.full }}</span>
                    </div>
                    <div v-else class="hint">
                      人物、地名、势力、招式、装备、天材地宝取名，点击打开取名器。
                    </div>
                    <div v-if="store.favoriteNames.length" class="hint" style="margin-top: 4px">
                      已收藏 {{ store.favoriteNames.length }} 个名字
                    </div>
                  </div>

                  <div class="preview-card" @click="openWindow('storynodes')">
                    <div class="preview-head"><b>小说节点</b><span class="hint">编辑窗口 ↗</span></div>
                    <template v-if="storyPreview.total">
                      <div class="progress" style="margin-bottom: 5px"><i :style="{ width: storyPreview.pct + '%' }"></i></div>
                      <div class="hint">
                        已完成 {{ storyPreview.done }} / {{ storyPreview.total }} 个节点（{{ storyPreview.pct }}%）
                        · 进行中 {{ storyPreview.doing }} · 未开始 {{ storyPreview.todo }}
                      </div>
                      <div v-if="storyPreview.kpTotal" class="hint" style="margin-top: 3px">
                        重要内容 {{ storyPreview.kpDone }} / {{ storyPreview.kpTotal }}
                      </div>
                    </template>
                    <div v-else class="hint">列出每个剧情节点的重要内容和细纲，全部写到即完成。</div>
                  </div>

                  <div class="preview-card" @click="openWindow('notes')">
                    <div class="preview-head"><b>灵感随笔</b><span class="hint">编辑窗口 ↗</span></div>
                    <div v-if="store.bookInspirations.length" class="col" style="gap: 4px">
                      <div v-for="n in store.bookInspirations.slice(0, 4)" :key="n.id" class="pv-row">
                        <span class="pv-dot"></span>{{ n.title || '无标题灵感' }}
                      </div>
                      <span class="hint">共 {{ store.bookInspirations.length }} 条</span>
                    </div>
                    <div v-else class="hint">随手记下设定、桥段或一句话，按书归类保存。</div>
                  </div>
                </div>
              </div>
            </aside>

            </div>
          </div>

          <div class="statusbar">
            <span>全书 <b>{{ store.totalWords }}</b> 字</span>
            <span v-if="store.targetWords">
              目标 <b>{{ fmtNum(store.targetWords) }}</b> 字 · 距目标 <b>{{ fmtNum(store.remainingWords) }}</b> 字（{{ store.bookProgressPct }}%）
            </span>
            <span v-else>未设目标字数</span>
            <span>本章 <b>{{ store.chapterWords }}</b> 字</span>
            <span>本次 <b>{{ live.sessionChars }}</b> 字</span>
            <span>速度 <b>{{ live.speed }}</b> 字/分</span>
            <span>码字 <b>{{ fmtDuration(live.activeMs) }}</b></span>
            <div class="spacer"></div>
            <span
              class="autosave"
              :class="store.autoSaveState"
              :title="store.autoSavePath ? `保存位置：${store.autoSavePath}` : ''"
            >{{ autoSaveText }}</span>
            <span><i class="dot" :class="store.syncState"></i>{{ store.statusText }}</span>
            <span>{{ clock }}</span>
          </div>
        </section>
      </div>
    </template>

    <!-- 番茄钟浮窗：v-show 保持计时状态 -->
    <PomodoroPanel v-show="pomoOpen && view === 'editor'" @close="pomoOpen = false" />

    <!-- 查找替换 -->
    <div v-if="findReplaceOpen" class="modal-mask" @click.self="findReplaceOpen = false">
      <div class="modal">
        <h3>查找替换（本章）</h3>
        <div class="field"><label>查找</label><input v-model="findText" /></div>
        <div class="field"><label>替换为</label><input v-model="replaceText" /></div>
        <div v-if="findText" class="hint">匹配 {{ matchCount }} 处</div>
        <div class="actions">
          <button class="btn" @click="findReplaceOpen = false">取消</button>
          <button class="btn primary" @click="doReplaceAll">全部替换</button>
        </div>
      </div>
    </div>

    <!-- 强制锁定 -->
    <div v-if="lockOpen" class="modal-mask" @click.self="lockOpen = false">
      <div class="modal">
        <h3>强制锁定</h3>
        <div class="row">
          <div class="field" style="flex: 1">
            <label>字数目标</label>
            <input type="number" v-model.number="lockChars" min="100" max="100000" />
          </div>
          <div class="field" style="flex: 1">
            <label>时长（分钟）</label>
            <input type="number" v-model.number="lockMinutes" min="1" max="600" />
          </div>
        </div>
        <div class="hint">达成任一目标后自动解除；上限已设置，避免无法退出。</div>
        <div class="actions">
          <button class="btn" @click="lockOpen = false">取消</button>
          <button class="btn primary" @click="startLock">开始锁定</button>
        </div>
      </div>
    </div>

    <!-- 排版设置 -->
    <div v-if="presetOpen" class="modal-mask" @click.self="presetOpen = false">
      <div class="modal" style="width: 480px">
        <h3>排版设置（另存为自定义预设）</h3>
        <div class="field">
          <label>预设名称</label>
          <input v-model="draftPreset.name" placeholder="留空则自动命名" />
        </div>
        <div class="row wrap">
          <div class="field" style="width: 48%">
            <label>首行缩进（字）</label>
            <input type="number" v-model.number="draftPreset.bodyIndentChars" min="0" max="8" />
          </div>
          <div class="field" style="width: 48%">
            <label>正文字号（Word 半磅，24≈小四）</label>
            <input type="number" v-model.number="draftPreset.fontSize" min="12" max="48" />
          </div>
          <div class="field" style="width: 48%">
            <label>行距（倍）</label>
            <input type="number" step="0.05" v-model.number="draftPreset.lineSpacing" min="1" max="3" />
          </div>
          <div class="field" style="width: 48%">
            <label>字体</label>
            <input v-model="draftPreset.fontFamily" />
          </div>
          <div class="field" style="width: 48%">
            <label>对齐方式</label>
            <select v-model="draftPreset.alignment">
              <option value="left">左对齐</option>
              <option value="justify">两端对齐</option>
              <option value="center">居中</option>
            </select>
          </div>
          <div class="field" style="width: 48%; justify-content: flex-end">
            <label class="row" style="gap: 6px; margin-top: auto; padding-bottom: 8px">
              <input type="checkbox" v-model="draftPreset.blankBetweenParagraphs" /> 段间空行
            </label>
          </div>
        </div>
        <div class="actions">
          <button class="btn" @click="presetOpen = false">取消</button>
          <button class="btn primary" @click="savePreset">保存为自定义预设</button>
        </div>
      </div>
    </div>

    <!-- 云端同步 -->
    <div v-if="syncOpen" class="modal-mask" @click.self="syncOpen = false">
      <div class="modal" style="width: 460px">
        <h3>云端同步</h3>
        <div v-if="store.syncUser" class="card">
          <div class="row">
            <span class="chip">{{ store.syncUser.name || store.syncUser.id.slice(0, 8) }}</span>
            <span class="hint">已登录云端</span>
            <div class="spacer"></div>
            <span v-if="store.lastCloudSyncAt" class="hint">上次同步 {{ fmtDateTime(store.lastCloudSyncAt) }}</span>
          </div>
        </div>
        <div v-else class="hint" style="line-height: 1.7; margin-bottom: 10px">
          当前为本地优先模式。登录云端账号后，可整书上传与章节双向同步；冲突会自动生成副本，不覆盖本地稿件。
        </div>
        <div class="col" style="gap: 8px">
          <button v-if="!store.syncUser" class="btn primary" @click="syncOpen = false; loginOpen = true">
            登录云端账号
          </button>
          <template v-else>
            <button class="btn primary" :disabled="store.syncState === 'syncing'" @click="doCloudPushBook">
              上传整书到云端
            </button>
            <button class="btn" :disabled="store.syncState === 'syncing'" @click="doCloudSyncChapter">
              同步当前章节
            </button>
            <button class="btn sm" @click="doCloudSignOut">退出登录</button>
          </template>
        </div>
        <div class="field" style="margin-top: 12px">
          <label>草稿自动保存位置</label>
          <input :value="store.autoSavePath || '将保存到应用安装目录 drafts/autosave.json'" readonly />
        </div>
        <div class="hint" style="margin-top: 6px">{{ store.statusText }}</div>
        <div class="actions">
          <button class="btn" @click="syncOpen = false">关闭</button>
        </div>
      </div>
    </div>

    <!-- 关闭前云端同步确认 -->
    <div v-if="closeDialog" class="modal-mask">
      <div class="modal" style="width: 440px">
        <h3>退出前是否同步到云端？</h3>
        <div class="hint" style="line-height: 1.8">
          检测到本地有尚未同步到云端的修改
          <template v-if="store.lastCloudSyncAt">（上次同步：{{ fmtDateTime(store.lastCloudSyncAt) }}）</template>。<br />
          先上传整书再退出，可以避免换设备后看不到最新稿子。
        </div>
        <div v-if="closeMsg" class="hint" style="color: var(--danger); margin-top: 8px">{{ closeMsg }}</div>
        <div class="actions">
          <button class="btn" :disabled="closingBusy" @click="cancelClose">取消</button>
          <button class="btn danger" :disabled="closingBusy" @click="quitDirect">直接退出</button>
          <button class="btn primary" :disabled="closingBusy" @click="quitAfterSync">
            {{ closingBusy ? '正在同步…' : '先同步再退出' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 写作设置 -->
    <div v-if="settingsOpen" class="modal-mask" @click.self="settingsOpen = false">
      <div class="modal" style="width: 470px">
        <h3>写作设置</h3>
        <div class="field">
          <label>新建章节的编号风格（只影响之后新建的章节）</label>
          <label class="row sn-radio">
            <input v-model="chapterStyleDraft" type="radio" value="cn" data-field="chapter-style-cn" />
            <span>中文数字：第一章、第二章 … 第十章、第十一章</span>
          </label>
          <label class="row sn-radio">
            <input v-model="chapterStyleDraft" type="radio" value="arabic" data-field="chapter-style-arabic" />
            <span>阿拉伯数字：第1章、第2章 … 第10章、第11章</span>
          </label>
          <div class="hint" style="margin-top: 7px; line-height: 1.7">
            预览：<b>{{ chapterStylePreview }}</b>。新建卷时自动创建的首章也使用同一种风格；
            已有章节不会被自动改名（在左侧目录双击章节名，或点 ✎ 即可重命名）。
          </div>
        </div>
        <div class="actions">
          <button class="btn" @click="settingsOpen = false">取消</button>
          <button class="btn primary" data-action="save-settings" @click="saveSettings">保存设置</button>
        </div>
      </div>
    </div>

    <!-- 新建卷 / 章节命名弹窗：只需填写名称，自动拼在「第一卷 / 第1章」后 -->
    <div v-if="nameDialog" class="modal-mask" @click.self="cancelNameDialog">
      <div class="modal" style="width: 430px" data-role="name-dialog">
        <h3>{{ nameDialog.kind === 'volume' ? '新建卷' : '新建章节' }}</h3>
        <div class="field">
          <label>{{ nameDialog.kind === 'volume' ? '卷名（可选）' : '章节名（可选）' }}</label>
          <div class="name-dialog-row">
            <span class="name-dialog-prefix" data-role="name-dialog-prefix">{{ nameDialog.prefix }}</span>
            <input
              ref="nameDialogInput"
              v-model="nameDialogSuffix"
              class="mini-input name-dialog-suffix"
              :maxlength="nameDialog.kind === 'volume' ? 40 : 60"
              :placeholder="nameDialog.kind === 'volume' ? '如：初入江湖' : '如：退婚'"
              data-field="name-dialog-input"
              aria-label="卷名或章节名"
              @keydown.enter.prevent="confirmNameDialog"
              @keydown.esc.prevent="cancelNameDialog"
            />
          </div>
          <div class="hint name-dialog-preview">预览：<b data-role="name-dialog-preview">{{ nameDialogPreview }}</b></div>
          <div class="hint name-dialog-tip">
            只填卷名 / 章节名即可，系统自动拼在「{{ nameDialog.prefix }}」后面并用空格隔开；留空则直接使用「{{ nameDialog.prefix }}」。
          </div>
        </div>
        <div class="actions">
          <button class="btn" data-action="name-dialog-cancel" @click="cancelNameDialog">取消</button>
          <button class="btn primary" data-action="name-dialog-confirm" @click="confirmNameDialog">创建</button>
        </div>
      </div>
    </div>

    <!-- AI 续写确认窗口（确认后追加，未确认关闭保存副本） -->
    <ContinueDialog
      v-if="continueOpen"
      :key="continueKey"
      :chapter-id="continueTarget.chapterId"
      :chapter-title="continueTarget.chapterTitle"
      :book-title="continueTarget.bookTitle"
      :volume-title="continueTarget.volumeTitle"
      :original="continueTarget.original"
      :node-hint="continueTarget.nodeHint"
      :character-hint="continueTarget.characterHint"
      @apply="onContinueApply"
      @close="onContinueClose"
    />

    <!-- AI 润色对照确认 -->
    <PolishDialog
      v-if="polishOpen"
      :key="polishKey"
      :mode="polishMode"
      :original="polishOriginal"
      :context="polishContext"
      @close="polishOpen = false"
      @apply="onPolishApply"
    />

    <!-- 新功能弹窗 -->
    <HistoryDialog v-if="historyOpen" @close="historyOpen = false" @restored="onHistoryRestored" />
    <SensitiveDialog v-if="sensitiveOpen" @close="sensitiveOpen = false" />
    <FeeDialog v-if="feeOpen" @close="feeOpen = false" />
    <ProofreadDialog v-if="proofOpen" @close="proofOpen = false" @fix="onProofFix" />

    <LoginDialog v-if="loginOpen" @close="loginOpen = false" @logged-in="onLoggedIn" />

    <div v-if="toastMsg" class="toast" :class="{ err: toastErr }" :title="toastMsg">{{ toastMsg }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch, nextTick, type CSSProperties } from 'vue'
import {
  applyProofFix,
  countChineseWords,
  formatChapterTitle,
  proofreadText,
  hasInlineFormat,
  htmlToPlain,
  nodeProgress,
  nodeStatus,
  StatsTracker,
  buildTree,
  layoutMindmap,
  layoutGraph,
  sortCharactersByImportance,
  type Chapter,
  type FormatPreset,
  type OutlineNode,
  type ProofHit,
  type Volume,
} from '@inkforge/core'
import { useStore } from './store'
import LoginDialog from './components/LoginDialog.vue'
import LibraryView from './components/LibraryView.vue'
import RichEditor from './components/RichEditor.vue'
import HistoryDialog from './components/HistoryDialog.vue'
import SensitiveDialog from './components/SensitiveDialog.vue'
import PomodoroPanel from './components/PomodoroPanel.vue'
import FeeDialog from './components/FeeDialog.vue'
import FeeMeter from './components/FeeMeter.vue'
import ProofreadDialog from './components/ProofreadDialog.vue'
import PolishDialog from './components/PolishDialog.vue'
import ContinueDialog from './components/ContinueDialog.vue'

type Theme = 'light' | 'night' | 'eye' | 'paper'
const store = useStore()

const savedTheme = (() => {
  try {
    return localStorage.getItem('inkforge.theme')
  } catch {
    return null
  }
})()
const theme = ref<Theme>(
  savedTheme === 'night' || savedTheme === 'eye' || savedTheme === 'paper' ? savedTheme : 'light'
)
watch(theme, (t) => {
  try {
    localStorage.setItem('inkforge.theme', t)
  } catch {
    /* 忽略 */
  }
})
function toggleNight() {
  theme.value = theme.value === 'night' ? 'light' : 'night'
}

/** 当前视图：书架 / 编辑。默认进书架，打开书籍后进入编辑页。 */
const view = ref<'library' | 'editor'>('library')
const richRef = ref<InstanceType<typeof RichEditor> | null>(null)
const rightOpen = ref(false)

// ---- 可拖拽布局：左侧目录 / 右侧工具栏（均设最大宽度，并持久化到本地） ----
const LAYOUT_LS_KEY = 'inkforge.layout'
const SIDEBAR_DEFAULT = 238
const SIDEBAR_MIN = 170
/** 左侧目录最大宽度。 */
const SIDEBAR_MAX = 420
/** 右侧工具栏默认/最小宽度（默认 2 列，最小 1 列）。 */
const RT_DEFAULT = 132
const RT_MIN = 72
/** 右侧工具栏最多一行 6 个选项：最大宽度 = 6 列 × 单列最小宽 + 间距 + 内边距。 */
const RT_COLS_MAX = 6
const RT_COL_MIN = 56
const RT_GAP = 4
const RT_PAD = 6
const RT_MAX = RT_COLS_MAX * RT_COL_MIN + (RT_COLS_MAX - 1) * RT_GAP + RT_PAD * 2
/** 编辑区最小保留宽度，防止两侧拖满把正文挤没。 */
const EDITOR_MIN_W = 340

const winW = ref(typeof window !== 'undefined' ? window.innerWidth : 1280)
const sidebarW = ref(SIDEBAR_DEFAULT)
const rtWidth = ref(RT_DEFAULT)
const resizingSide = ref<'left' | 'right' | null>(null)
/** 预览面板宽度随窗口收缩（280~360px）。 */
function previewWidthFor(vw: number): number {
  return Math.min(360, Math.max(280, Math.round(vw * 0.32)))
}
const previewW = computed(() => previewWidthFor(winW.value))
const rightDockW = computed(() => rtWidth.value + (rightOpen.value ? previewW.value : 0))
const rtCols = computed(() =>
  Math.max(
    1,
    Math.min(RT_COLS_MAX, Math.floor((rtWidth.value - RT_PAD * 2 + RT_GAP) / (RT_COL_MIN + RT_GAP)))
  )
)
const sidebarStyle = computed(() => `width:${sidebarW.value}px;flex-basis:${sidebarW.value}px`)
const rtStyle = computed(
  () => `width:${rtWidth.value}px;flex-basis:${rtWidth.value}px;--rt-cols:${rtCols.value}`
)
const rightPanelStyle = computed(() => {
  const w = rightOpen.value ? previewW.value : 0
  return `width:${w}px;flex-basis:${w}px`
})

function clampSidebar(w: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : winW.value
  const dock = rtWidth.value + (rightOpen.value ? previewWidthFor(vw) : 0)
  const maxByEditor = vw - dock - EDITOR_MIN_W
  const upper = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, maxByEditor))
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(w, upper)))
}
function clampRightTools(w: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : winW.value
  const preview = rightOpen.value ? previewWidthFor(vw) : 0
  const maxByEditor = vw - sidebarW.value - preview - EDITOR_MIN_W
  const upper = Math.max(RT_MIN, Math.min(RT_MAX, maxByEditor))
  return Math.round(Math.max(RT_MIN, Math.min(w, upper)))
}
function resetSidebarWidth() {
  sidebarW.value = clampSidebar(SIDEBAR_DEFAULT)
}
function resetRightToolsWidth() {
  rtWidth.value = clampRightTools(RT_DEFAULT)
}

let resizeStartX = 0
let resizeStartW = 0
function startResize(side: 'left' | 'right', e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  resizingSide.value = side
  resizeStartX = e.clientX
  resizeStartW = side === 'left' ? sidebarW.value : rtWidth.value
  document.body.classList.add('is-resizing')
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}
function onResizeMove(e: PointerEvent) {
  if (!resizingSide.value) return
  const dx = e.clientX - resizeStartX
  if (resizingSide.value === 'left') sidebarW.value = clampSidebar(resizeStartW + dx)
  else rtWidth.value = clampRightTools(resizeStartW - dx)
}
function stopResize() {
  if (!resizingSide.value) return
  resizingSide.value = null
  document.body.classList.remove('is-resizing')
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
  saveLayout()
}
function saveLayout() {
  try {
    localStorage.setItem(
      LAYOUT_LS_KEY,
      JSON.stringify({ sidebarW: sidebarW.value, rtWidth: rtWidth.value, rightOpen: rightOpen.value })
    )
  } catch {
    /* 忽略存储失败 */
  }
}
function loadLayout() {
  try {
    const raw = localStorage.getItem(LAYOUT_LS_KEY)
    if (!raw) return
    const v = JSON.parse(raw) as { sidebarW?: unknown; rtWidth?: unknown; rightOpen?: unknown }
    if (typeof v.sidebarW === 'number' && Number.isFinite(v.sidebarW)) sidebarW.value = v.sidebarW
    if (typeof v.rtWidth === 'number' && Number.isFinite(v.rtWidth)) rtWidth.value = v.rtWidth
    if (typeof v.rightOpen === 'boolean') rightOpen.value = v.rightOpen
  } catch {
    /* 忽略损坏的布局记录 */
  }
}
function reclampLayout() {
  sidebarW.value = clampSidebar(sidebarW.value)
  rtWidth.value = clampRightTools(rtWidth.value)
}
function onWinResize() {
  winW.value = window.innerWidth
  reclampLayout()
}
watch([sidebarW, rtWidth, rightOpen], saveLayout)
watch(rightOpen, () => {
  void nextTick(reclampLayout)
})
const collapsedVolumes = reactive<Record<string, boolean>>({})
const clock = ref('')

const presetId = ref(store.presets[0]?.id || 'default')
const blankBetween = ref(true)
const currentPreset = computed(
  () => store.presets.find((p) => p.id === presetId.value) ?? store.presets[0] ?? null
)
const editorStyle = computed<CSSProperties>(() => {
  const p = currentPreset.value
  if (!p) return {}
  return {
    fontSize: `${Math.round((p.fontSize * 2) / 3)}px`,
    lineHeight: String(p.lineSpacing),
    fontFamily: `"${p.fontFamily}", var(--font)`,
    textAlign: p.alignment === 'justify' ? 'justify' : p.alignment === 'center' ? 'center' : 'left',
  }
})

let tracker = new StatsTracker(store.currentChapter?.content || '')
const live = reactive({ sessionChars: 0, totalChars: 0, speed: 0, activeMs: 0, idleMs: 0 })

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
const draftPreset = reactive<FormatPreset>({ ...store.presets[0] })
const syncOpen = ref(false)
const loginOpen = ref(false)
const historyOpen = ref(false)
const sensitiveOpen = ref(false)
const pomoOpen = ref(false)
const feeOpen = ref(false)
const proofOpen = ref(false)
const proofCharacterNames = computed(() => {
  const names: string[] = []
  for (const c of store.bookCharacters) {
    if (c.name) names.push(c.name)
    for (const a of c.aliases || []) if (a) names.push(a)
  }
  return names
})
const proofHitCount = computed(() =>
  proofreadText(store.currentChapter?.content || '', { characterNames: proofCharacterNames.value }).length
)
function onProofFix(hit: ProofHit) {
  const c = store.currentChapter
  if (!c) return
  if (c.content.slice(hit.start, hit.end) !== hit.wrong) {
    toast('正文内容已变化，已重新检测，请再次确认')
    return
  }
  const replaced = richRef.value?.replacePlainRange(hit.start, hit.end, hit.expected) ?? false
  if (replaced) {
    toast(`已修改：${hit.wrong} → ${hit.expected}`)
    return
  }
  // 无行内格式时退化为纯文本替换并重载（不损失格式）；有富文本格式则提示手动处理
  if (!c.contentHtml) {
    const fixed = applyProofFix(c.content, hit)
    if (fixed.ok) {
      store.updateContent(fixed.text, '')
      void nextTick(() => richRef.value?.reload())
      toast(`已修改：${hit.wrong} → ${hit.expected}`)
      return
    }
  }
  toast('替换失败：编辑器内容与正文不一致，请手动修改', true)
}

const closeDialog = ref(false)
const closingBusy = ref(false)
const closeMsg = ref('')

// ---- 写作设置（新建章节编号风格） ----
const settingsOpen = ref(false)
const chapterStyleDraft = ref<'cn' | 'arabic'>('cn')
const chapterStylePreview = computed(
  () => `${formatChapterTitle(1, chapterStyleDraft.value)} … ${formatChapterTitle(10, chapterStyleDraft.value)} … ${formatChapterTitle(12, chapterStyleDraft.value)}`
)
function openSettings() {
  chapterStyleDraft.value = store.chapterNumberStyle
  settingsOpen.value = true
}
function saveSettings() {
  store.setChapterNumberStyle(chapterStyleDraft.value)
  settingsOpen.value = false
  toast(`已保存：新建章节将使用「${formatChapterTitle(1, chapterStyleDraft.value)}」风格命名`)
}

// ---- 目录内联重命名（替代 Electron 不支持的 window.prompt） ----
const renameTarget = ref<{ kind: 'chapter' | 'volume'; id: string } | null>(null)
const renameDraft = ref('')
let renameInput: HTMLInputElement | null = null
// 注意：函数 ref 在每次重新渲染（每次按键）都会再次调用，不能在 ref 回调里 focus/select，
// 否则输入一个字后就会被重新全选，导致无法修改单个字。这里只记录元素，聚焦只在打开重命名时做一次。
function bindRenameInput(el: unknown) {
  if (el instanceof HTMLInputElement) renameInput = el
}
function focusRenameInput() {
  void nextTick(() => {
    const el = renameInput
    if (!el) return
    el.focus()
    const end = el.value.length
    // 只把光标放到末尾，不默认全选，方便直接修改某一个字
    el.setSelectionRange(end, end)
  })
}
function startRenameChapter(c: Chapter) {
  const c2 = store.findChapter(c.id) ?? c
  renameTarget.value = { kind: 'chapter', id: c.id }
  renameDraft.value = c2.title
  focusRenameInput()
}
function startRenameVolume(v: Volume) {
  renameTarget.value = { kind: 'volume', id: v.id }
  renameDraft.value = v.title
  focusRenameInput()
}
function cancelRename() {
  renameTarget.value = null
  renameDraft.value = ''
}
function commitRename() {
  const target = renameTarget.value
  if (!target) return
  const name = renameDraft.value.trim()
  renameTarget.value = null
  if (!name) return
  if (target.kind === 'chapter') {
    const c = store.findChapter(target.id)
    if (c && c.title !== name) {
      store.renameChapter(target.id, name)
      toast(`章节已重命名为「${name}」`)
    }
  } else {
    const v = store.currentBook?.volumes.find((x) => x.id === target.id)
    if (v && v.title !== name) {
      store.renameVolume(target.id, name)
      toast(`卷已重命名为「${name}」`)
    }
  }
}

// ---- AI 润色（整章 / 选区） ----
const polishOpen = ref(false)
const polishMode = ref<'chapter' | 'selection'>('chapter')
const polishOriginal = ref('')
const polishContext = ref('')
const polishKey = ref(0)

async function ensureAiReady(): Promise<string> {
  try {
    const r = await window.inkforge?.aiGetConfig()
    if (!r || !r.ok) return r?.error || '读取 AI 配置失败'
    const active = ((r.providers || []) as Array<{ id: string }>).find((p) => p.id === r.activeProviderId)
    if (!active) {
      return '还没有可用的 AI 服务：请先在右侧「AI 额度」窗口保存任一厂商的 API Key（如智谱 GLM-4-Flash 免费档），并选好模型。'
    }
    return ''
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
async function openChapterPolish() {
  const c = store.currentChapter
  if (!c) return
  if (!(c.content || '').trim()) {
    window.alert('当前章节还没有正文，无法润色。')
    return
  }
  const notReady = await ensureAiReady()
  if (notReady) {
    toast(notReady, true)
    window.alert(notReady)
    return
  }
  polishMode.value = 'chapter'
  polishOriginal.value = c.content
  polishContext.value = ''
  polishKey.value++
  polishOpen.value = true
}
async function openSelectionPolish() {
  const c = store.currentChapter
  if (!c) return
  const text = richRef.value?.getSelectedText() || ''
  if (!text.trim()) {
    window.alert('请先在正文中用鼠标选中一段要润色的文字，再点「选区润色」。')
    return
  }
  const notReady = await ensureAiReady()
  if (notReady) {
    toast(notReady, true)
    window.alert(notReady)
    return
  }
  const content = c.content || ''
  const idx = content.indexOf(text)
  let context = ''
  if (idx >= 0) {
    const before = content.slice(Math.max(0, idx - 240), idx)
    const after = content.slice(idx + text.length, idx + text.length + 240)
    context = `${before}${text}${after}`
  }
  polishMode.value = 'selection'
  polishOriginal.value = text
  polishContext.value = context
  polishKey.value++
  polishOpen.value = true
}
function onPolishApply(text: string) {
  if (polishMode.value === 'chapter') {
    const r = store.applyChapterPolish(text)
    if (!r.ok) {
      toast(r.error || '替换失败', true)
      window.alert(r.error || '替换失败')
      return
    }
    polishOpen.value = false
    tracker = new StatsTracker(store.currentChapter?.content || '')
    refreshLive()
    void nextTick(() => richRef.value?.reload())
    toast(`已替换为润色稿；原文已保留为副本「${r.copyTitle || '润色前原稿'}」并存入时光机`)
    return
  }
  store.snapshotAiPolish('AI 局部润色前')
  const ok = richRef.value?.replaceSelectedText(text)
  polishOpen.value = false
  if (!ok) {
    window.alert('找不到原来的选区（可能切换了章节或移动了光标）。请重新选中文字后再试；本次未改动正文。')
    return
  }
  tracker = new StatsTracker(store.currentChapter?.content || '')
  refreshLive()
  toast('已替换选中的文字（替换前内容已存入时光机）')
}

// ---- AI 续写（独立确认窗口：确认后才追加到章节末尾，未确认关闭保存副本） ----
const continueOpen = ref(false)
const continueKey = ref(0)
const continueTarget = reactive({
  chapterId: '',
  chapterTitle: '',
  bookTitle: '',
  volumeTitle: '',
  original: '',
  nodeHint: '',
  characterHint: '',
})

/** 从当前书里收集本章关联小说节点摘要与人物名单（只作续写方向参考，控制长度）。 */
function buildContinueHints(chapterId: string): { nodeHint: string; characterHint: string } {
  const nodeLines: string[] = []
  const nodes = store.bookStoryNodes.filter((n) => (n.chapterIds || []).includes(chapterId)).slice(0, 3)
  for (const n of nodes) {
    const parts = [`节点「${n.title}」`]
    const summary = (n.summary || '').trim()
    if (summary) parts.push(`细纲：${summary.slice(0, 260)}`)
    const kps = n.keyPoints
      .map((k) => k.text.trim())
      .filter(Boolean)
      .slice(0, 8)
    if (kps.length) parts.push(`重要内容：${kps.join('、')}`)
    nodeLines.push(parts.join('；'))
  }
  const nodeHint = nodeLines.join('\n').slice(0, 800)
  const characterHint = sortCharactersByImportance(store.bookCharacters)
    .slice(0, 12)
    .map((c) => `${c.name}${c.role ? `（${c.role}）` : ''}`)
    .join('、')
    .slice(0, 400)
  return { nodeHint, characterHint }
}

async function openChapterContinue() {
  const c = store.currentChapter
  if (!c) return
  if (!(c.content || '').trim()) {
    window.alert('当前章节还没有正文。请先写一小段，再让 AI 接着续写。')
    return
  }
  const notReady = await ensureAiReady()
  if (notReady) {
    toast(notReady, true)
    window.alert(notReady)
    return
  }
  const book = store.currentBook
  let volumeTitle = ''
  for (const v of book?.volumes || []) {
    if (v.chapters.some((x) => x.id === c.id)) {
      volumeTitle = v.title
      break
    }
  }
  const hints = buildContinueHints(c.id)
  Object.assign(continueTarget, {
    chapterId: c.id,
    chapterTitle: c.title,
    bookTitle: book?.title || '',
    volumeTitle,
    original: c.content,
    nodeHint: hints.nodeHint,
    characterHint: hints.characterHint,
  })
  continueKey.value++
  continueOpen.value = true
}

function onContinueApply(text: string) {
  const targetId = continueTarget.chapterId
  const r = store.applyChapterContinue(targetId, text)
  if (!r.ok) {
    toast(r.error || '追加失败', true)
    window.alert(r.error || '追加失败')
    return
  }
  continueOpen.value = false
  refreshAfterContinue(targetId)
  toast(`已把 AI 续写追加到章节末尾（+${r.appendedChars || 0} 字；追加前内容已存入时光机）`)
}

function onContinueClose(pending: string) {
  const targetId = continueTarget.chapterId
  continueOpen.value = false
  const text = (pending || '').trim()
  if (!text) return
  const r = store.saveContinueCopy(targetId, text)
  if (r.ok) toast(`未确认追加，已保存副本「${r.title}」（原文未改动，可随时删除）`)
  else toast(r.error || '保存续写副本失败', true)
}

/** 确认追加后刷新编辑器与实时统计（仅当追加的仍是当前章节）。 */
function refreshAfterContinue(chapterId: string) {
  if (store.currentChapterId !== chapterId) return
  tracker = new StatsTracker(store.currentChapter?.content || '')
  refreshLive()
  void nextTick(() => richRef.value?.reload())
}

const toastMsg = ref('')
const toastErr = ref(false)
let toastMsgTimer: ReturnType<typeof setTimeout> | undefined
function toast(msg: string, err = false) {
  if (toastMsgTimer) clearTimeout(toastMsgTimer)
  toastErr.value = err
  toastMsg.value = msg
  toastMsgTimer = setTimeout(() => (toastMsg.value = ''), 5000)
}

const autoSaveText = computed(() => {
  if (store.autoSaveState === 'saving') return '自动保存中…'
  if (store.autoSaveState === 'error') return '自动保存失败'
  if (store.autoSaveState === 'saved' && store.autoSaveAt > 0) return `自动保存 ${fmtTime(store.autoSaveAt)}`
  if (store.autoSaveState === 'saved') return '草稿已载入'
  return '自动保存就绪'
})
const syncLabel = computed(
  () =>
    ({
      idle: '未同步',
      syncing: '同步中…',
      success: '已同步',
      error: '同步失败',
    })[store.syncState]
)

function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}
function fmtDateTime(ts: number) {
  const d = new Date(ts)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function fmtNum(n: number) {
  return Math.round(n).toLocaleString('zh-CN')
}
function countWords(t: string) {
  return countChineseWords(t)
}
function volWords(v: Volume) {
  return v.chapters.reduce((n, c) => n + countChineseWords(c.content), 0)
}
function toggleVolume(id: string) {
  collapsedVolumes[id] = !collapsedVolumes[id]
}

function enterEditor() {
  view.value = 'editor'
  void nextTick(() => richRef.value?.reload())
}

function switchTab(id: string) {
  if (id === store.currentBookId) return
  store.openBook(id)
}
function closeTab(id: string) {
  store.closeBookTab(id)
  if (!store.currentBook) view.value = 'library'
}
watch(
  () => store.currentBookId,
  (id) => {
    if (!id && view.value === 'editor') view.value = 'library'
  }
)

function onBookTitle(e: Event) {
  if (!store.currentBook) return
  store.updateBook(store.currentBook.id, { title: (e.target as HTMLInputElement).value.trim() || '未命名书籍' })
}
// ---- 新建卷 / 章节：先弹命名弹窗，只填名称，自动拼接在「第N卷 / 第N章」后面（空格隔开） ----
const nameDialog = ref<{ kind: 'volume' | 'chapter'; volumeId?: string; prefix: string } | null>(null)
const nameDialogSuffix = ref('')
const nameDialogInput = ref<HTMLInputElement | null>(null)
const nameDialogPreview = computed(() => {
  const d = nameDialog.value
  if (!d) return ''
  const suffix = nameDialogSuffix.value.trim().replace(/\s+/g, ' ')
  return suffix ? `${d.prefix} ${suffix}` : d.prefix
})
function openNameDialog(payload: { kind: 'volume' | 'chapter'; volumeId?: string; prefix: string }) {
  nameDialog.value = payload
  nameDialogSuffix.value = ''
  void nextTick(() => {
    nameDialogInput.value?.focus()
  })
}
function cancelNameDialog() {
  nameDialog.value = null
  nameDialogSuffix.value = ''
}
function confirmNameDialog() {
  const d = nameDialog.value
  if (!d) return
  const suffix = nameDialogSuffix.value.trim().replace(/\s+/g, ' ')
  nameDialog.value = null
  nameDialogSuffix.value = ''
  if (d.kind === 'volume') {
    store.addVolume(suffix || undefined)
    return
  }
  if (!d.volumeId) return
  collapsedVolumes[d.volumeId] = false
  store.addChapter(d.volumeId, suffix || undefined)
  void nextTick(() => richRef.value?.reload())
}
function onAddVolume() {
  if (!store.currentBook) return
  const prefix = `第${store.currentBook.volumes.length + 1}卷`
  openNameDialog({ kind: 'volume', prefix })
}
function onAddChapter(volumeId: string) {
  const v = store.currentBook?.volumes.find((x) => x.id === volumeId)
  if (!v) return
  const prefix = formatChapterTitle(v.chapters.length + 1, store.chapterNumberStyle)
  openNameDialog({ kind: 'chapter', volumeId, prefix })
}
function onAddChapterCurrent() {
  if (!store.currentBook) return
  if (!store.currentBook.volumes.length) store.addVolume()
  const vols = store.currentBook.volumes
  let target = vols.find((v) => v.chapters.some((c) => c.id === store.currentChapterId))
  if (!target) target = vols[vols.length - 1]
  if (target) onAddChapter(target.id)
}
function onDeleteChapter(c: Chapter) {
  if (!window.confirm(`确定删除章节「${c.title}」吗？\n本章内容（${countWords(c.content)} 字）将被删除，此操作不可撤销。`)) return
  store.deleteChapter(c.id)
  void nextTick(() => richRef.value?.reload())
}

function onEditorChange(plain: string) {
  tracker.update(plain)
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
  return `${m}分${String(s).padStart(2, '0')}秒`
}
function formatCurrent() {
  store.formatCurrent(presetId.value, blankBetween.value)
  tracker = new StatsTracker(store.currentChapter?.content || '')
  refreshLive()
  richRef.value?.reload()
  toast('已按当前预设一键排版（保留加粗/斜体/下划线/颜色/字体），排版前内容已存入时光机')
}
function openPresetSettings() {
  const p = currentPreset.value ?? store.presets[0]
  Object.assign(draftPreset, { ...p, name: '' })
  presetOpen.value = true
}
function savePreset() {
  const now = new Date()
  const p: FormatPreset = {
    id: `custom-${Date.now().toString(36)}`,
    name:
      (draftPreset.name || '').trim() ||
      `自定义排版 ${now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    firstLineIndent: draftPreset.bodyIndentChars,
    paragraphSpacing: 0,
    lineSpacing: draftPreset.lineSpacing,
    fontSize: draftPreset.fontSize,
    fontFamily: draftPreset.fontFamily || '宋体',
    alignment: draftPreset.alignment || 'left',
    bodyIndentChars: draftPreset.bodyIndentChars,
    blankBetweenParagraphs: draftPreset.blankBetweenParagraphs,
  }
  store.addPreset(p)
  presetId.value = p.id
  presetOpen.value = false
  toast(`已保存自定义预设「${p.name}」`)
}
function doReplaceAll() {
  const c = store.currentChapter
  if (!c || !findText.value) return
  let count = 0
  if (c.contentHtml && hasInlineFormat(c.contentHtml)) {
    // 富文本章节：在文本节点内逐段替换，尽量保留加粗/颜色等格式
    const tmp = document.createElement('div')
    tmp.innerHTML = c.contentHtml
    const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT)
    const textNodes: Text[] = []
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text)
    for (const node of textNodes) {
      const v = node.nodeValue || ''
      const n = v.split(findText.value).length - 1
      if (n > 0) {
        count += n
        node.nodeValue = v.split(findText.value).join(replaceText.value)
      }
    }
    if (count > 0) {
      const plain = htmlToPlain(tmp.innerHTML)
      store.updateContent(plain, hasInlineFormat(tmp.innerHTML) ? tmp.innerHTML : '')
    }
  } else {
    count = c.content.split(findText.value).length - 1
    if (count > 0) store.updateContent(c.content.split(findText.value).join(replaceText.value))
  }
  findReplaceOpen.value = false
  void nextTick(() => richRef.value?.reload())
  toast(`已替换 ${count} 处`)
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
    toast('锁定目标已达成，已自动解除')
  }
}

// ---- 导出 ----
async function doExportChapter() {
  await store.flushPersist()
  const r = await store.exportChapter(presetId.value)
  if (r.canceled) return
  if (r.ok) toast(`已导出本章 Word：${r.path || ''}`)
  else {
    toast(`导出本章失败：${r.error || '未知错误'}`, true)
    window.alert(`导出本章失败：${r.error || '未知错误'}`)
  }
}
async function doExportBook() {
  await store.flushPersist()
  const r = await store.exportBook(presetId.value)
  if (r.canceled) return
  if (r.ok) toast(`已导出整书 Word：${r.path || ''}`)
  else {
    toast(`导出整书失败：${r.error || '未知错误'}`, true)
    window.alert(`导出整书失败：${r.error || '未知错误'}`)
  }
}

// ---- 工作台预览（只读展示，按当前书过滤） ----
const outlinePreview = computed(() => {
  const out: Array<{ id: string; title: string; depth: number }> = []
  const walk = (nodes: OutlineNode[], depth: number) => {
    for (const n of [...nodes].sort((a, b) => a.order - b.order)) {
      if (out.length >= 8) return
      out.push({ id: n.id, title: n.title || '未命名节点', depth })
      if (!n.collapsed && n.children?.length) walk(n.children, depth + 1)
    }
  }
  walk(buildTree(store.bookOutlines), 0)
  return out
})
const mindPreview = computed(() =>
  layoutMindmap(store.bookOutlines, { colWidth: 150, rowHeight: 34, originX: 12, originY: 16 })
)
function mindW(title: string) {
  return Math.max(26, Math.min(64, title.length * 9 + 10))
}
function shortTitle(t: string, n: number) {
  return t.length > n ? t.slice(0, n) + '…' : t || '未命名'
}
function mindEdge(from: string, to: string) {
  const a = mindPreview.value.nodes.find((n) => n.id === from)
  const b = mindPreview.value.nodes.find((n) => n.id === to)
  if (!a || !b) return ''
  const x1 = a.x + mindW(a.title)
  const y1 = a.y
  const x2 = b.x
  const y2 = b.y
  const c = Math.max(16, (x2 - x1) / 2)
  return `M ${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2} ${y2}`
}
const charPreview = computed(() =>
  layoutGraph(store.bookCharacters, store.bookRelations, { cx: 500, cy: 340, radius: 220, iterations: 40 })
)
const sortedPreviewCharacters = computed(() => sortCharactersByImportance(store.bookCharacters))
function charPos(id: string) {
  return charPreview.value.nodes.find((n) => n.id === id) ?? { x: 0, y: 0 }
}
const storyPreview = computed(() => {
  const nodes = store.bookStoryNodes
  let done = 0
  let doing = 0
  let todo = 0
  let kpDone = 0
  let kpTotal = 0
  for (const n of nodes) {
    const s = nodeStatus(n)
    if (s === 'done') done++
    else if (s === 'doing') doing++
    else todo++
    const p = nodeProgress(n)
    kpDone += p.done
    kpTotal += p.total
  }
  const total = nodes.length
  return {
    total,
    done,
    doing,
    todo,
    kpDone,
    kpTotal,
    pct: total ? Math.round((done / total) * 100) : 0,
  }
})

async function openWindow(kind: 'outline' | 'mindmap' | 'characters' | 'names' | 'notes' | 'storynodes' | 'ai') {
  await store.flushPersist()
  await window.inkforge?.openWindow(kind, theme.value)
}
async function openSync() {
  syncOpen.value = true
  await store.initCloud()
}
async function onLoggedIn() {
  await store.initCloud()
  syncOpen.value = true
}
async function doCloudPushBook() {
  const r = await store.cloudPushBook()
  if (!r.ok) window.alert(`同步失败：${r.error}`)
  else toast('整书已同步到云端')
}
async function doCloudSyncChapter() {
  const r = await store.cloudSyncChapter()
  if (!r.ok) window.alert(`同步失败：${r.error}`)
  else {
    void nextTick(() => richRef.value?.reload())
    tracker = new StatsTracker(store.currentChapter?.content || '')
    refreshLive()
    toast('当前章节已与云端同步')
  }
}
async function doCloudSignOut() {
  await store.cloudSignOut()
}

function onHistoryRestored() {
  richRef.value?.reload()
  tracker = new StatsTracker(store.currentChapter?.content || '')
  refreshLive()
  toast('已恢复到所选历史版本，恢复前内容已自动存为快照')
}

// ---- 关闭确认（独立工作台开着时由主进程拦截，不走到这里）----
async function onCloseRequested() {
  if (closeDialog.value) return
  await store.flushPersist()
  if (store.syncUser && store.hasUnsyncedChanges) {
    closeMsg.value = ''
    closeDialog.value = true
    return
  }
  store.flushPersistSync()
  await window.inkforge?.quitNow()
}
function cancelClose() {
  closeDialog.value = false
  closeMsg.value = ''
}
async function quitDirect() {
  closingBusy.value = true
  closeMsg.value = ''
  try {
    store.flushPersistSync()
    await window.inkforge?.quitNow()
  } finally {
    closingBusy.value = false
  }
}
async function quitAfterSync() {
  closingBusy.value = true
  closeMsg.value = ''
  try {
    const r = await store.cloudPushBook()
    if (r.ok) {
      store.flushPersistSync()
      await window.inkforge?.quitNow()
    } else {
      closeMsg.value = `同步失败：${r.error || '未知错误'}，可选择「直接退出」或「取消」后重试。`
    }
  } catch (err) {
    closeMsg.value = `同步失败：${String(err)}`
  } finally {
    closingBusy.value = false
  }
}

function flushDraft() {
  void store.flushPersist()
}
function flushDraftSync() {
  store.flushPersistSync()
}

watch(presetId, (id) => {
  const p = store.presets.find((x) => x.id === id)
  if (p && typeof p.blankBetweenParagraphs === 'boolean') blankBetween.value = p.blankBetweenParagraphs
})
watch(
  () => store.currentChapterId,
  (id, old) => {
    if (old && old !== id) void store.flushPersist()
    tracker = new StatsTracker(store.currentChapter?.content || '')
    refreshLive()
  }
)

let offProject: (() => void) | undefined
let offClose: (() => void) | undefined
let offInsert: (() => void) | undefined
let clockTimer: ReturnType<typeof setInterval> | undefined
let tick: ReturnType<typeof setInterval> | undefined

/** 收到独立窗口（小说节点）发来的细纲文本：切到编辑页并插入正文光标处。 */
async function handleExternalInsert(text: string) {
  if (!text) return
  if (view.value !== 'editor') {
    view.value = 'editor'
    await nextTick()
    await new Promise((r) => setTimeout(r, 80))
  }
  await nextTick()
  richRef.value?.insertExternalText(text)
  toast('已把细纲插入正文当前光标处')
}

onMounted(async () => {
  loadLayout()
  await store.hydrate()
  onWinResize()
  window.addEventListener('resize', onWinResize)
  if (!store.presets.some((p) => p.id === presetId.value)) {
    presetId.value = store.presets[0]?.id ?? 'default'
  }
  const p0 = store.presets.find((x) => x.id === presetId.value)
  if (p0 && typeof p0.blankBetweenParagraphs === 'boolean') blankBetween.value = p0.blankBetweenParagraphs
  offProject = window.inkforge?.onProjectUpdated((raw) => {
    store.applySerialized(raw, { remote: true })
    richRef.value?.syncIfStale()
  })
  offClose = window.inkforge?.onCloseRequested(() => {
    void onCloseRequested()
  })
  offInsert = window.inkforge?.onInsertText?.((text) => {
    void handleExternalInsert(text)
  })
  clockTimer = setInterval(() => {
    clock.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  }, 1000)
  tick = setInterval(() => {
    refreshLive()
    checkLock()
  }, 1000)
  window.addEventListener('blur', flushDraft)
  window.addEventListener('beforeunload', flushDraftSync)
})
onUnmounted(() => {
  stopResize()
  window.removeEventListener('resize', onWinResize)
  offProject?.()
  offClose?.()
  offInsert?.()
  if (clockTimer) clearInterval(clockTimer)
  if (tick) clearInterval(tick)
  if (toastMsgTimer) clearTimeout(toastMsgTimer)
  window.removeEventListener('blur', flushDraft)
  window.removeEventListener('beforeunload', flushDraftSync)
})
</script>
