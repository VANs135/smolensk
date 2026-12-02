<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { BaseButton, BaseTag, RuleTip } from '@/components/base'
import { CounterPicker, type CounterPickerItem } from '@/components/game'
import { SessionStep } from '@/components/session'
import { counterImageUrlOf, useWorkbenchStore } from '@/stores'

/**
 * 专规 2.4 慢动员（v32 定稿：一行键值 + 40×40 阵列 + 单一提交键）
 *
 * 规则判断仍全部走 store：这里只保留本段未提交的勾选与一句话错误。
 * 非 sheet 的完整页仍保留旧的 CounterPicker + 小节标题。
 */

const props = defineProps<{ embedded: boolean }>()

const workbench = useWorkbenchStore()

const slowMobilizationArmy = ref<'30th' | '28th' | '24th'>('30th')
const slowMobilizationPick = ref<string[]>([])
const slowFinishError = ref('')

/** 该集团军仍锁定、且按「与指挥部同一到达卡分组」纳入本专规的师 */
const slowMobilizationCandidates = computed(() =>
  workbench.slowMobilizationLockedOf(slowMobilizationArmy.value),
)

/** 当日可挑选数（引擎按表 2-2 算；界面只显示） */
const slowMobilizationQuota = computed(() =>
  workbench.slowMobilizationQuotaOf(slowMobilizationArmy.value),
)

/** 今日应解锁数 = min(当日剩余配额, 仍锁定师数) */
const slowMobilizationRequired = computed(() =>
  workbench.slowMobilizationRequiredOf(slowMobilizationArmy.value),
)

const slowMobilizationLimitReached = computed(
  () => slowMobilizationPick.value.length >= slowMobilizationQuota.value,
)

/** 勾选已达配额 ⇒ 未勾的师不再出现（不摆灰掉不可用项） */
const slowMobilizationSelectable = computed(() =>
  slowMobilizationCandidates.value.filter(
    (unit) =>
      slowMobilizationPick.value.includes(unit.instanceId) || !slowMobilizationLimitReached.value,
  ),
)

/** 2.4 阵列投影（纯数据；名字只进 title / aria-label） */
const slowMobilizationItems = computed<CounterPickerItem[]>(() =>
  slowMobilizationSelectable.value.map((unit) => ({
    id: unit.instanceId,
    imageUrl: counterImageUrlOf(unit),
    name: `${unit.name}（${slowMobilizationArmy.value} 集团军，仍锁定）`,
    selected: slowMobilizationPick.value.includes(unit.instanceId),
    hex: unit.hex,
  })),
)

/** 悬停阵列里的一枚 ⇒ 同步地图高亮它所在的格 */
function hoverUnit(id: string | null): void {
  const unit = id === null ? null : (workbench.units.find((item) => item.instanceId === id) ?? null)
  workbench.setHoverHex(unit?.hex ?? null)
}

function toggleSlowMobilizationPick(instanceId: string): void {
  const index = slowMobilizationPick.value.indexOf(instanceId)
  if (index >= 0) {
    slowMobilizationPick.value.splice(index, 1)
    return
  }
  if (slowMobilizationPick.value.length >= slowMobilizationQuota.value) return
  slowMobilizationPick.value.push(instanceId)
}

function submitSlowMobilizationPick(): void {
  slowFinishError.value = ''
  if (slowMobilizationPick.value.length !== slowMobilizationRequired.value) {
    slowFinishError.value = `还差 ${
      slowMobilizationRequired.value - slowMobilizationPick.value.length
    } 个师未选`
    return
  }
  if (!workbench.unlockSlowMobilizationBatch(slowMobilizationPick.value)) return
  slowMobilizationPick.value = []
  // 2.3 口径：当日已无未用满配额 ⇒ 提交即收束第一段
  if (!workbench.slowMobilizationOutstanding()) workbench.endSlowMobilizationSegmentNow()
}

/** 第一段·慢动员结束（当日仍有未用满配额时拒绝） */
function finishSlowSegment(): void {
  slowFinishError.value = ''
  if (!workbench.endSlowMobilizationSegmentNow()) {
    slowFinishError.value = '按表 2-2 还有未用满的当日配额：请先提交本回合解锁'
  }
}

/** 换集团军即清空未提交的勾选 */
watch(slowMobilizationArmy, () => {
  slowMobilizationPick.value = []
})

/** 该集团军已解锁的师＋解锁履历（非 sheet 完整页回执） */
const slowMobilizationUnlocked = computed(() =>
  workbench.units
    .filter((unit) => unit.slowMobilizationArmy === slowMobilizationArmy.value && !unit.locked)
    .map((unit) => ({
      instanceId: unit.instanceId,
      name: unit.name,
      at: workbench.slowMobilizationUnlockedAt(unit.instanceId),
    })),
)

const finishLabel = computed<string>(() => (props.embedded ? '完成' : '结束本段'))
</script>

<template>
  <SessionStep
    item="reinforce:slow"
    :ackable="!embedded"
    :ack-label="finishLabel"
    :bare="embedded"
    @ack="finishSlowSegment()"
  >
    <!-- v32 定稿：一行键值 + 40×40 阵列 + 单一提交键，不再铺小节标题和说明 -->
    <template v-if="embedded">
      <div class="repl-kv repl-kv--row" data-testid="slow-kv">
        <span class="repl-kv__i"
          >集团军
          <select v-model="slowMobilizationArmy" class="repl-kv__sel" aria-label="集团军">
            <option value="30th">30th</option>
            <option value="28th">28th</option>
            <option value="24th">24th</option>
          </select>
        </span>
        <span
          >配额 <b>{{ slowMobilizationQuota }}</b></span
        >
        <span
          >应解锁 <b>{{ slowMobilizationRequired }}</b></span
        >
        <span
          >已选 <b>{{ slowMobilizationPick.length }}</b></span
        >
      </div>
      <div v-if="slowMobilizationItems.length > 0" class="repl-pk" data-testid="slow-pk">
        <button
          v-for="item in slowMobilizationItems"
          :key="item.id"
          type="button"
          class="repl-pk__c"
          :class="{ 'repl-pk__c--on': item.selected }"
          :title="item.name"
          :aria-label="item.name"
          :aria-pressed="item.selected"
          @click="toggleSlowMobilizationPick(item.id)"
          @mouseenter="hoverUnit(item.id)"
          @mouseleave="hoverUnit(null)"
        >
          <img v-if="item.imageUrl !== null" :src="item.imageUrl" :alt="item.name" />
          <span v-else class="repl-pk__nm">{{ item.name }}</span>
        </button>
      </div>
      <p v-if="slowFinishError !== ''" class="warn repl-warn" data-testid="slow-finish-error">
        {{ slowFinishError }}
      </p>
      <div class="repl-foot">
        <BaseButton variant="primary" size="sm" @click="submitSlowMobilizationPick">
          提交本回合解锁（2.4）
        </BaseButton>
      </div>
    </template>
    <template v-else>
      <div class="repl-sub">
        慢动员
        <RuleTip rule="专规 2.4">
          被锁的师不能移动、不能拆 breakdown；按表 2-2 逐日解锁（玩家在锁定师中自选）。
        </RuleTip>
      </div>
      <!--
        用户 2026-11-30（定稿）：2.4 的解锁＝**点这一排算子图**选中本回合要解锁的师（点第二下取消），
        凑满「今日应解锁」后提交；原来并排的「仍锁定」复选框列是同一批师的第二遍，已删。
      -->
      <div class="row">
        <label class="muted">
          集团军
          <select v-model="slowMobilizationArmy">
            <option value="30th">30th</option>
            <option value="28th">28th</option>
            <option value="24th">24th</option>
          </select>
        </label>
        <BaseTag>当日配额 {{ slowMobilizationQuota }}</BaseTag>
        <BaseTag>今日应解锁 {{ slowMobilizationRequired }}</BaseTag>
        <BaseTag>已选 {{ slowMobilizationPick.length }}</BaseTag>
      </div>
      <CounterPicker
        title="仍锁定的师（点算子上选中／再点取消）"
        :items="slowMobilizationItems"
        :size="34"
        @pick="toggleSlowMobilizationPick"
        @hover="hoverUnit"
      />
      <div
        v-if="
          slowMobilizationRequired > 0 && slowMobilizationPick.length === slowMobilizationRequired
        "
        class="row"
      >
        <BaseButton variant="secondary" size="sm" @click="submitSlowMobilizationPick">
          提交本回合解锁（2.4）
        </BaseButton>
      </div>
      <p v-if="slowFinishError !== ''" class="warn" data-testid="slow-finish-error">
        {{ slowFinishError }}
      </p>
      <p v-if="slowMobilizationUnlocked.length > 0" class="muted">
        已解锁：<span v-for="item in slowMobilizationUnlocked" :key="item.instanceId">
          {{ item.name }}（{{
            item.at === null ? '履历未开局' : `${item.at.date} / 第 ${item.at.turn} 回合`
          }}）
        </span>
      </p>
    </template>
  </SessionStep>
</template>

<style scoped src="./ReinforcementPanel.css"></style>
