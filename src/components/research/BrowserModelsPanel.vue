<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { browserModelBytes, browserModelCacheEntry, browserModelCatalog } from '@/data/browser-models';

type Row = { name: string; size: string; cached: boolean; loading: boolean };
const rows = ref<Row[]>([]);
const message = ref('');

onMounted(async () => {
  try {
    const catalog = await browserModelCatalog();
    const weights = Object.entries(catalog).filter(([, item]) => item.path.endsWith('.onnx'));
    rows.value = await Promise.all(weights.map(async ([name, asset]) => ({
      name, size: (asset.bytes / 1048576).toFixed(2), loading: false,
      cached: Boolean((await browserModelCacheEntry(name))?.present),
    })));
  } catch (error) {
    message.value = String(error);
  }
});

async function download(row: Row) {
  row.loading = true;
  try {
    await browserModelBytes(row.name);
    row.cached = Boolean((await browserModelCacheEntry(row.name))?.present);
    message.value = row.cached ? row.name + ' 已校验并缓存' : '已校验，本浏览器未保留缓存';
  } catch (error) { message.value = String(error); }
  finally { row.loading = false; }
}
</script>

<template>
  <div class="panel">
    <div class="p-head">浏览器模型</div>
    <div class="p-body">
      <p>合成模型在进站后自动准备。其他模型在使用时下载，也可以在这里提前缓存。</p>
      <p class="setting-desc">
        网页轻量版 <code>Text2Prosody-Lite</code> 训练集包含普通话、英语与无标调窄标 IPA；日语（东京声调词典）、粤语、方言及显式标调 <code>[IPA]</code> 按词典声调、连读变调与规则时长合成。
      </p>
      <div v-for="row in rows" :key="row.name" class="setting-row">
        <span>{{ row.name }}</span>
        <span class="mono">{{ row.size }} MiB</span>
        <button class="btn xs" type="button" :disabled="row.cached || row.loading" @click="download(row)">
          {{ row.cached ? '已缓存' : row.loading ? '下载并校验中…' : '提前下载' }}
        </button>
      </div>
      <p v-if="message" role="status">{{ message }}</p>
    </div>
  </div>
</template>
