<script setup lang="ts">
defineProps<{ page: number; pageSize: number; total: number; busy: boolean; failed: boolean }>();
const emit = defineEmits<{ change: [page: number] }>();
</script>

<template>
  <div class="list-foot">
    <button v-if="failed" type="button" class="text-link" @click="emit('change', page)">重新加载</button>
    <span v-else aria-live="polite">共 {{ total }} 条记录</span>
    <el-pagination :current-page="page" :page-size="pageSize" :total="total" :disabled="busy || failed" :pager-count="5" layout="prev, pager, next" background @current-change="emit('change', $event)" />
  </div>
</template>