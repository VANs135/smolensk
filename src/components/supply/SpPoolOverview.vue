<script setup lang="ts">
import { computed } from 'vue'

import { BaseTag } from '@/components/base'
import { useWorkbenchStore } from '@/stores'

import { panzerGroupSpPools } from './sp-pools'

/** 专规 3.4b：轴心 SP 分池总览（只投影，不另立账户） */
const workbench = useWorkbenchStore()
const pools = computed(() =>
  workbench.panzerGroupRulesOn
    ? panzerGroupSpPools(workbench.spDumps, workbench.panzerGroupOfDump)
    : null,
)
</script>

<template>
  <div v-if="pools !== null" class="row" data-testid="sp-pools">
    <span class="muted">3.4b SP 池</span>
    <BaseTag kind="info"> Guderian {{ pools.guderian.sp }} SP + {{ pools.guderian.t }} T </BaseTag>
    <BaseTag kind="info"> Hoth {{ pools.hoth.sp }} SP + {{ pools.hoth.t }} T </BaseTag>
    <BaseTag v-if="pools.unassigned.sp > 0 || pools.unassigned.t > 0" kind="danger">
      未归属 {{ pools.unassigned.sp }} SP + {{ pools.unassigned.t }} T
    </BaseTag>
  </div>
</template>
