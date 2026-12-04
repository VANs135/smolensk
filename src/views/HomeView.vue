<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { BaseButton, BaseDialog } from '@/components/base'
import {
  useGameSessionStore,
  useOnlineStore,
  useRecorderStore,
  useSetupStore,
  useUiStore,
} from '@/stores'
import { downloadTextFile } from '@/shared/download'

/**
 * 首页（v32 样稿 p64–p67 落地）
 *
 * ## 三枚固定动作（用户 2026-12-02 裁定）
 *   `新建对局` · `联机游戏` · `读取存档`。次序 / 位置 / 宽度都不随状态变，
 *   只换主 CTA 落点：联机中 → 中间那枚；有存档 → `读取存档`；无存档 → `新建对局`。
 *   无档时 `读取存档` 置暗但**保位**（唯一允许的置暗项），底下补一行小字。
 *
 * ## 读取存档
 *   接全局的 `ui.openSaveDialog()`（`SaveLoadDialog` 由 `App.vue` 挂载，保存 / 读取同一个窗）。
 *   置暗判据是**槽里有没有档**（`game.slot`），不是内存里有没有会话 —— 没档就确实读不出来。
 */
const game = useGameSessionStore()
const setup = useSetupStore()
const online = useOnlineStore()
const ui = useUiStore()
const recorder = useRecorderStore()
const confirmNew = ref(false)

/**
 * 最近一局的对局记录摘要（用户 2026-12-04）
 *
 * 刷新后落在首页，而记录器入口原本只在棋桌设置里 —— 想拿最近一局的 JSONL
 * 得先「新建对局 → 进剧本 → 进棋桌」。这里直接给一枚下载，不显示任何说明段。
 * 取的是「最近一份」：当前会话优先，没有才退回上一份（刷新后刚打的那局还在 current）。
 */
const latestRecording = computed(() => recorder.latest)

async function onDownloadLatestRecording(): Promise<void> {
  await recorder.whenReady()
  const file = recorder.latestSnapshot()
  if (file !== null) downloadTextFile(file)
}

/** 内存里有进度（对局或未完成的初设）：决定「新建」要不要先确认 */
const hasCurrent = computed(() => game.session !== null || (setup.applied && !setup.finished))

/** 槽里有档（`SaveLoadDialog` 读得出摘要即为有档） */
const hasSave = computed<boolean>(() => game.slot !== null)

/** 主 CTA 落点：联机优先，其次有档读档，最后新建 */
const primary = computed<'new' | 'online' | 'load'>(() => {
  if (online.active) return 'online'
  return hasSave.value ? 'load' : 'new'
})

/** 中间那枚的文案：联机中逐态换，未联机恒为「联机游戏」 */
const onlineLabel = computed<string>(() => {
  if (!online.active) return '联机游戏'
  if (online.stage === 'game') return '继续联机对局'
  if (online.stage === 'setup') return '继续联机初设'
  if (online.host) return '继续联机准备'
  return `联机房间 ${online.roomCode ?? ''} · 等待房主`
})

function onResumeOnline(): void {
  if (!online.active) return
  if (online.stage === 'game' || online.stage === 'setup') {
    ui.navigate('game')
    return
  }
  ui.navigate('lobby')
}

watch(
  () => online.stage,
  (stage) => {
    if ((stage === 'setup' || stage === 'game') && online.active && !online.host) {
      ui.navigate('game')
    }
  },
)

/** 进首页先看一眼槽（别处存了档、这里要立刻反映出来） */
onMounted(() => game.refreshSlotNow())

function onNewGame(): void {
  if (hasCurrent.value) {
    confirmNew.value = true
    return
  }
  ui.navigate('scenario')
}

function onRestart(): void {
  if (setup.restartGameNow()) {
    confirmNew.value = false
    ui.navigate('scenario')
  }
}

function onOnline(): void {
  if (online.active) {
    onResumeOnline()
    return
  }
  ui.navigate('lobby')
}

function onLoad(): void {
  if (!hasSave.value) return
  ui.openSaveDialog()
}
</script>

<template>
  <div class="home">
    <div class="home__art" aria-hidden="true" />

    <section class="home__c" aria-labelledby="campaign-title">
      <span class="home__kick num">OCS / 17</span>
      <h2 id="campaign-title" class="home__t">斯摩棱斯克</h2>
      <p class="home__sub">Smolensk: Barbarossa Derailed</p>

      <div class="home__acts">
        <button class="ha" :class="{ 'ha--p': primary === 'new' }" type="button" @click="onNewGame">
          新建对局 <span class="ha__arr" aria-hidden="true">›</span>
        </button>
        <button
          class="ha"
          :class="{ 'ha--p': primary === 'online' }"
          type="button"
          @click="onOnline"
        >
          {{ onlineLabel }} <span class="ha__arr" aria-hidden="true">›</span>
        </button>
        <button
          class="ha"
          :class="{ 'ha--p': primary === 'load', 'ha--off': !hasSave }"
          type="button"
          :disabled="!hasSave"
          @click="onLoad"
        >
          读取存档 <span class="ha__arr" aria-hidden="true">›</span>
        </button>
        <p v-if="!hasSave" class="ha__note">尚无存档 · 读取存档不可用</p>

        <button
          v-if="latestRecording !== null"
          class="home__rec"
          type="button"
          data-testid="home-recorder-download"
          :title="`下载最近一局的对局记录（${latestRecording.count} 条）`"
          @click="onDownloadLatestRecording"
        >
          <span class="home__rec-k">对局记录</span>
          <span class="home__rec-t">
            {{ latestRecording.scenarioName || '最近一局' }} · {{ latestRecording.count }} 条
          </span>
          <span class="home__rec-a" aria-hidden="true">↓</span>
        </button>
      </div>
    </section>

    <BaseDialog v-model:open="confirmNew" title="新建对局">
      <p v-if="game.session !== null">新建会替换当前对局。需要保留进度时请先保存。</p>
      <p v-else>新建会替换当前初设。返回后可继续初设。</p>
      <template #footer>
        <BaseButton variant="secondary" @click="confirmNew = false">返回</BaseButton>
        <BaseButton variant="primary" @click="onRestart">确认新建</BaseButton>
      </template>
    </BaseDialog>
  </div>
</template>

<style scoped>
/* 满屏、无顶栏：底色就是画面本身（样稿 p64） */
.home {
  position: relative;
  isolation: isolate;
  flex: 1;
  display: flex;
  align-items: center;
  min-height: 0;
  overflow: hidden;
  background: var(--color-cold-bg);
  color: var(--color-cold-ink);
}

/*
 * 军图：右起压暗两层 + 地图本体；`::after` 再叠一层噪点（soft-light），
 * 让大块黑面不至于是死黑。地图与噪点都在 `aria-hidden` 的装饰层里。
 */
.home__art {
  position: absolute;
  z-index: -1;
  inset: 0 0 0 34%;
  background:
    linear-gradient(
      90deg,
      var(--color-cold-bg) 0%,
      color-mix(in srgb, var(--color-cold-bg) 58%, transparent) 30%,
      transparent 74%
    ),
    linear-gradient(0deg, var(--color-cold-bg) 0%, transparent 32%),
    url('../map/Smolensk-map-011717.png') 74% 58% / 140% auto no-repeat;
}

.home__art::after {
  position: absolute;
  inset: 0;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='.9'/%3E%3C/svg%3E");
  mix-blend-mode: soft-light;
  opacity: 0.4;
  content: '';
}

/* 430 宽的竖栏：左起，垂直居中（桌面与手机同一套量） */
.home__c {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(100%, 430px);
  padding: 0 32px calc(0px + var(--safe-bottom)) calc(32px + var(--safe-left));
}

.home__kick {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--color-cold-mute);
  font-family: var(--font-mono);
  font-size: 11.5px;
  letter-spacing: 0.18em;
}

.home__kick::before {
  width: 24px;
  height: 2px;
  background: currentColor;
  content: '';
}

.home__t {
  margin: 10px 0 0;
  color: var(--color-cold-brass-2);
  font-family: var(--font-head);
  font-size: 46px;
  font-weight: 600;
  line-height: 1.05;
  letter-spacing: 0;
}

.home__sub {
  margin: 8px 0 22px;
  color: var(--color-cold-mute);
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.04em;
}

.home__acts {
  display: grid;
  gap: 6px;
  width: 268px;
  max-width: 100%;
}

/*
 * 三枚动作：40 高、无圆角、1px 线；主 CTA 换成铜白实底，
 * 置暗项只改边与字（`ha--off`，唯一允许置暗的地方）。
 */
.ha {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--color-cold-line);
  border-radius: 0;
  background: color-mix(in srgb, var(--color-cold-panel) 92%, transparent);
  color: var(--color-cold-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out);
}

.ha:hover {
  border-color: var(--color-cold-edge);
  background: var(--color-cold-raised);
}

.ha__arr {
  color: var(--color-cold-mute);
  font-family: var(--font-mono);
}

.ha--p,
.ha--p:hover {
  border-color: var(--color-cold-brass);
  background: var(--color-cold-brass);
  color: var(--color-cold-on-brass);
}

.ha--p .ha__arr {
  color: var(--color-cold-on-brass);
}

.ha--off,
.ha--off:hover {
  border-color: var(--color-cold-line-dim);
  background: transparent;
  color: var(--color-cold-ghost);
  cursor: default;
}

.ha--off .ha__arr {
  color: var(--color-cold-ghost);
}

.ha:focus-visible {
  outline: 2px solid var(--color-cold-edge);
  outline-offset: 2px;
}

.ha__note {
  margin: 2px 0 0;
  color: var(--color-cold-mute);
  font-size: 10px;
  letter-spacing: 0.04em;
}

/*
 * 对局记录（最近一局）：一行、低调，只在真有历史时出现。
 * 不用实底 —— 它不是三枚固定动作之一，只是「顺手把上一局日志拿走」的出口。
 */
.home__rec {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 26px;
  margin-top: 6px;
  padding: 0 10px;
  border: 0;
  border-left: 2px solid var(--color-cold-line);
  background: none;
  color: var(--color-cold-mute);
  font: inherit;
  font-size: 10.5px;
  text-align: left;
  cursor: pointer;
}

.home__rec:hover {
  border-left-color: var(--color-command-teal);
  color: var(--color-cold-ink);
}

.home__rec:focus-visible {
  outline: 2px solid var(--color-cold-edge);
  outline-offset: 2px;
}

.home__rec-k {
  flex: 0 0 auto;
  letter-spacing: 0.08em;
}

.home__rec-t {
  flex: 1 1 auto;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.home__rec-a {
  flex: 0 0 auto;
  font-family: var(--font-mono);
}

/* 窄屏：军图铺满，左起再压一道更重的暗，保证字读得出来 */
@media (max-width: 720px) {
  .home__art {
    inset: 0;
    background:
      linear-gradient(
        90deg,
        var(--color-cold-bg) 4%,
        color-mix(in srgb, var(--color-cold-bg) 72%, transparent) 62%,
        color-mix(in srgb, var(--color-cold-bg) 40%, transparent)
      ),
      linear-gradient(0deg, var(--color-cold-bg) 0%, transparent 42%),
      url('../map/Smolensk-map-011717.png') 62% 50% / cover no-repeat;
  }

  .home__c {
    width: 100%;
    padding: var(--safe-top) 24px calc(24px + var(--safe-bottom)) calc(24px + var(--safe-left));
  }
}
</style>
