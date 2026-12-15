<template>
  <div class="char-panel">
    <div class="row" style="margin-bottom:8px">
      <input v-model="newName" class="btn" style="flex:1;color:var(--text)" placeholder="输入人物名" @keyup.enter="add" />
      <button class="btn primary sm" @click="add">+ 人物</button>
    </div>

    <div class="sec-title">人物关系图</div>
    <svg class="relation-svg" :viewBox="`0 0 640 380`">
      <line
        v-for="e in layout.edges" :key="e.id"
        :x1="nodePos(e.from).x" :y1="nodePos(e.from).y"
        :x2="nodePos(e.to).x" :y2="nodePos(e.to).y"
        stroke="var(--border)" stroke-width="1.5"
      />
      <text
        v-for="e in layout.edges" :key="e.id+'-l'"
        :x="(nodePos(e.from).x + nodePos(e.to).x)/2"
        :y="(nodePos(e.from).y + nodePos(e.to).y)/2 - 4"
        text-anchor="middle" font-size="10" fill="var(--text-dim)"
      >{{ e.label }}</text>
      <g v-for="n in layout.nodes" :key="n.id" @click="selectChar(n.id)" style="cursor:pointer">
        <circle :cx="n.x" :cy="n.y" r="22" :fill="n.color" opacity="0.9" />
        <text :x="n.x" :y="n.y+4" text-anchor="middle" font-size="11" fill="#fff">{{ n.name.slice(0,2) }}</text>
      </g>
    </svg>

    <div class="sec-title">人物卡片</div>
    <div v-for="c in store.characters" :key="c.id" class="card" @click="selectChar(c.id)">
      <div class="row">
        <span :style="{width:'10px',height:'10px',borderRadius:'50%',background:c.color,display:'inline-block'}"></span>
        <b>{{ c.name }}</b>
        <span class="chip" v-if="c.role">{{ c.role }}</span>
        <span class="chip" v-if="c.faction">{{ c.faction }}</span>
        <div class="spacer" style="flex:1"></div>
        <button class="btn sm danger" @click.stop="removeChar(c.id)">×</button>
      </div>
      <div v-if="selected === c.id" class="col" style="margin-top:8px">
        <div class="field"><label>身份 / 阵营</label><input :value="c.role||''" @change="update(c.id,{role:($event.target as HTMLInputElement).value})" /></div>
        <div class="field"><label>外貌</label><input :value="c.appearance||''" @change="update(c.id,{appearance:($event.target as HTMLInputElement).value})" /></div>
        <div class="field"><label>性格</label><input :value="c.personality||''" @change="update(c.id,{personality:($event.target as HTMLInputElement).value})" /></div>
        <div class="field"><label>简介</label><textarea :value="c.description||''" @change="update(c.id,{description:($event.target as HTMLTextAreaElement).value})"></textarea></div>
        <div class="field"><label>别名（逗号分隔）</label><input :value="c.aliases.join(',')" @change="update(c.id,{aliases:($event.target as HTMLInputElement).value.split(',').filter(Boolean)})" /></div>
        <div class="row">
          <select v-model="relFrom"><option value="">关系起点</option><option v-for="x in store.characters" :key="x.id" :value="x.id">{{x.name}}</option></select>
          <select v-model="relKind"><option>亲属</option><option>师徒</option><option>盟友</option><option>敌对</option><option>爱慕</option><option>君臣</option><option>其他</option></select>
          <button class="btn sm" @click="addRel(c.id)">连到此人</button>
        </div>
      </div>
    </div>
    <div v-if="!store.characters.length" class="hint">添加人物后，正文中的名字将自动高亮，并可在关系图中查看关联。</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { layoutGraph } from '@inkforge/core'
import { useStore } from '../store'
import type { CharacterRelation } from '@inkforge/core'

const store = useStore()
const newName = ref('')
const selected = ref('')
const relFrom = ref('')
const relKind = ref<CharacterRelation['kind']>('盟友')
const layout = computed(() => layoutGraph(store.characters, store.relations, { cx: 320, cy: 190, radius: 140 }))
function nodePos(id: string) {
  return layout.value.nodes.find((n) => n.id === id) ?? { x: 0, y: 0 }
}
function add() {
  if (!newName.value.trim()) return
  store.addCharacter(newName.value.trim())
  newName.value = ''
}
function selectChar(id: string) { selected.value = id }
function update(id: string, patch: Partial<import('@inkforge/core').Character>) {
  const c = store.characters.find((x) => x.id === id)
  if (c) Object.assign(c, patch)
  store.persist()
}
function removeChar(id: string) {
  store.characters = store.characters.filter((c) => c.id !== id)
  store.relations = store.relations.filter((r) => r.from !== id && r.to !== id)
  store.persist()
}
function addRel(to: string) {
  if (!relFrom.value || relFrom.value === to) return
  store.addRelation(relFrom.value, to, relKind.value, relKind.value)
  relFrom.value = ''
}
</script>
