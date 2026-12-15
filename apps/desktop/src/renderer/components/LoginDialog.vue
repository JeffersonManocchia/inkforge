<template>
  <div class="modal-mask" @click.self="$emit('close')">
    <div class="modal">
      <h3>登录云端账号</h3>
      <div class="field">
        <label>邮箱</label>
        <input v-model="email" type="email" placeholder="you@example.com" />
      </div>
      <div class="field" v-if="challenge">
        <label>验证码（已发送到邮箱）</label>
        <input v-model="code" placeholder="6 位验证码" @keyup.enter="submit" />
      </div>
      <div class="hint" :style="{ color: error ? 'var(--danger)' : 'var(--success)' }">{{ message }}</div>
      <div class="actions">
        <button class="btn" @click="$emit('close')">取消</button>
        <button v-if="!challenge" class="btn primary" :disabled="busy" @click="send">
          {{ busy ? '发送中…' : '获取验证码' }}
        </button>
        <button v-else class="btn primary" :disabled="busy" @click="submit">
          {{ busy ? '登录中…' : '登录 / 注册' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { cloud } from '../cloud'

const emit = defineEmits<{ close: []; loggedIn: [] }>()

const email = ref('')
const code = ref('')
const busy = ref(false)
const error = ref(false)
const message = ref('')
const challenge = ref<{ verificationId: string; isExistingUser: boolean } | null>(null)

async function send() {
  if (!/^\S+@\S+\.\S+$/.test(email.value)) {
    error.value = true
    message.value = '请输入正确的邮箱地址'
    return
  }
  busy.value = true
  error.value = false
  message.value = '正在发送验证码…'
  try {
    const sent = await cloud.auth.sendOtp({ email: email.value })
    if (sent.error) {
      error.value = true
      message.value = sent.error.message || '发送失败'
    } else {
      challenge.value = {
        verificationId: sent.data.verificationId,
        isExistingUser: sent.data.isExistingUser,
      }
      message.value = '验证码已发送，请查收邮箱'
    }
  } catch (e) {
    error.value = true
    message.value = e instanceof Error ? e.message : '发送失败'
  } finally {
    busy.value = false
  }
}

async function submit() {
  if (!challenge.value || code.value.trim().length < 4) {
    error.value = true
    message.value = '请输入收到的验证码'
    return
  }
  busy.value = true
  error.value = false
  message.value = '正在验证…'
  try {
    const done = await cloud.auth.verifyOtp({
      email: email.value,
      verificationId: challenge.value.verificationId,
      isExistingUser: challenge.value.isExistingUser,
      token: code.value.trim(),
    })
    if (done.error) {
      error.value = true
      message.value = done.error.message || '验证码错误'
    } else {
      message.value = '登录成功'
      emit('loggedIn')
      emit('close')
    }
  } catch (e) {
    error.value = true
    message.value = e instanceof Error ? e.message : '登录失败'
  } finally {
    busy.value = false
  }
}
</script>
