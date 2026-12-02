<script setup lang="ts">
import { useWorkbenchStore } from '@/stores'
import { counterImageUrlOf } from '@/stores/workbench-model'

const workbench = useWorkbenchStore()
</script>

<template>
  <div class="pile" data-testid="rebuild-pile">
    <div class="pile__c pile__c--sp">
      <span>PAX</span>
      <b>{{ workbench.boardReplTotals.pax }}</b>
    </div>
    <div class="pile__c pile__c--sp">
      <span>EQ</span>
      <b>{{ workbench.boardReplTotals.eq }}</b>
    </div>
    <button
      v-for="unit in workbench.rebuildCandidates"
      :key="unit.instanceId"
      type="button"
      class="pile__c"
      :title="`${unit.name}：点一下 → 地图高亮重建落点（13.5）`"
      data-testid="rebuild-pile-card"
      @click="workbench.beginDeadPileRebuildNow(unit.instanceId)"
    >
      <img
        v-if="counterImageUrlOf(unit) !== null"
        :src="counterImageUrlOf(unit) ?? undefined"
        alt=""
      />
      <span v-else class="pile__fallback" :title="unit.name">?</span>
    </button>
  </div>
</template>

<style scoped>
.pile {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(6, 40px);
  align-content: start;
  gap: 4px;
  min-height: 0;
  padding: 8px 10px 4px;
  overflow-y: auto;
}

.pile__c {
  position: relative;
  display: grid;
  width: 40px;
  height: 40px;
  place-items: center;
  padding: 0;
  overflow: hidden;
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-cold-ink);
  cursor: pointer;
}

.pile__c:hover {
  border-color: var(--color-cold-brass-2);
}

.pile__c img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.pile__c--sp {
  display: flex;
  flex-direction: column;
  gap: 1px;
  border-color: var(--color-cold-line);
  cursor: default;
}

.pile__c--sp span {
  color: var(--color-cold-mute);
  font-size: 8px;
  line-height: 1;
}

.pile__c--sp b {
  color: var(--color-cold-ink);
  font-family: var(--font-head);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.pile__fallback {
  color: var(--color-cold-mute);
  font-size: 10px;
}
</style>
