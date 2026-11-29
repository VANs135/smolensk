<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'

import { BaseButton } from '@/components/base'
import { useOnlineStore } from '@/stores'

/**
 * 2v2 房间聊天条
 *
 * 大厅的“当前房间”页、选剧本页与棋桌设置抽屉共用同一块；只在团队房出现。
 * 消息本身由中继保存在房间行顶层 `chat`，这里只做最近 8 条的投影和发送入口。
 */
const online = useOnlineStore()
const chatBusy = ref(false)
const chatDraft = ref('')
const chatList = ref<HTMLElement | null>(null)
const stickToBottom = ref(true)

const teamLive = computed<boolean>(() => online.active && online.isTeamRoom)
const canSend = computed<boolean>(() => online.canChat)
const chatMessages = computed(() => online.chatMessages.slice(-8))
const lastMessageId = computed(() => online.chatMessages[online.chatMessages.length - 1]?.id ?? '')
const CHAT_QUICK = ['收到', '等我一下', '需要支援'] as const

async function scrollToBottom(): Promise<void> {
  await nextTick()
  const list = chatList.value
  if (list !== null) list.scrollTop = list.scrollHeight
}

function onChatScroll(): void {
  const list = chatList.value
  if (list === null) return
  // 离开底部超过一行的距离视为用户正在翻阅旧消息，不强行拉回。
  stickToBottom.value = list.scrollHeight - list.scrollTop - list.clientHeight < 24
}

watch(lastMessageId, () => {
  if (stickToBottom.value) void scrollToBottom()
})

onMounted(() => {
  void scrollToBottom()
})

async function sendChat(text: string = chatDraft.value): Promise<void> {
  if (chatBusy.value || !canSend.value) return
  const body = text.trim()
  if (body === '') return
  chatBusy.value = true
  try {
    if (await online.sendTeamChat(body)) {
      if (text === chatDraft.value) chatDraft.value = ''
    }
  } finally {
    chatBusy.value = false
  }
}
</script>

<template>
  <section v-if="teamLive" class="online-chat" data-testid="online-team-chat" aria-label="房间聊天">
    <p class="online-chat__head">
      <strong>房间聊天</strong>
      <span class="num">{{ online.chatMessages.length }} 条</span>
    </p>
    <ol
      v-if="chatMessages.length > 0"
      ref="chatList"
      class="online-chat__list"
      aria-live="polite"
      @scroll="onChatScroll"
    >
      <li
        v-for="message in chatMessages"
        :key="message.id"
        class="online-chat__row"
        :class="{ 'online-chat__row--mine': message.seatId === online.mySeatId }"
      >
        <span class="online-chat__seat">{{ message.playerId }}</span>
        <span class="online-chat__text">{{ message.text }}</span>
      </li>
    </ol>
    <p v-else class="online-chat__empty">还没有消息；发一句给同桌。</p>
    <div v-if="canSend" class="online-chat__quick" aria-label="快捷短语">
      <button
        v-for="quick in CHAT_QUICK"
        :key="quick"
        type="button"
        class="online-chat__chip"
        :disabled="chatBusy"
        @click="sendChat(quick)"
      >
        {{ quick }}
      </button>
    </div>
    <form v-if="canSend" class="online-chat__form" @submit.prevent="sendChat()">
      <input
        v-model="chatDraft"
        class="online-chat__input"
        type="text"
        maxlength="120"
        autocomplete="off"
        aria-label="聊天输入"
        placeholder="发一句话给同桌"
      />
      <BaseButton
        type="submit"
        variant="secondary"
        size="sm"
        :disabled="chatBusy || chatDraft.trim() === ''"
      >
        发送
      </BaseButton>
    </form>
    <p v-else class="online-chat__empty">观察者只读，不能发消息。</p>
  </section>
</template>

<style scoped>
.online-chat {
  display: grid;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px dashed var(--color-command-line);
}

.online-chat__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0;
  color: var(--color-command-ink);
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online-chat__list {
  display: grid;
  gap: 2px;
  max-height: 8.4em;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.online-chat__row {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: baseline;
  gap: var(--space-2);
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online-chat__seat {
  color: var(--color-command-muted);
  font-size: var(--text-xs);
  white-space: nowrap;
}

.online-chat__text {
  min-width: 0;
  color: var(--color-command-ink);
  overflow-wrap: anywhere;
}

.online-chat__row--mine .online-chat__text {
  color: var(--color-command-teal);
}

.online-chat__empty {
  margin: 0;
  color: var(--color-command-muted);
  font-size: var(--text-sm);
  line-height: 1.5;
}

.online-chat__quick {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.online-chat__chip {
  min-height: 2em;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-command-muted);
  font: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
}

.online-chat__chip:disabled {
  cursor: default;
  opacity: 0.5;
}

.online-chat__form {
  display: flex;
  gap: var(--space-2);
}

.online-chat__input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-command-line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-command-ink);
  font: inherit;
  font-size: var(--text-sm);
  line-height: 2;
}
</style>
