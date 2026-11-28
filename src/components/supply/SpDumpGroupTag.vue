<script setup lang="ts">
import { computed } from 'vue'

import { BaseTag } from '@/components/base'
import { useWorkbenchStore } from '@/stores'

import { panzerGroupLabelOf } from './sp-pools'

/** 专规 3.4b：账本里单个补给站的集群标签 */
const props = defineProps<{ dumpId: string }>()
const workbench = useWorkbenchStore()
const label = computed(() => panzerGroupLabelOf(workbench.panzerGroupOfDump(props.dumpId)))
</script>

<template>
  <BaseTag v-if="workbench.panzerGroupRulesOn" kind="neutral">{{ label }}</BaseTag>
</template>
