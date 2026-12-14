<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import CustomSelect, { type SelectOption } from '@/components/common/CustomSelect.vue';
import IconSvg from '@/components/common/IconSvg.vue';
import { createModalBackdropGuard } from './modal-backdrop-guard';
import {
  CANONICAL_GUANGYUN_INITIALS,
  cloneCustomOcRules,
  createCustomOcTemplate,
  CUSTOM_OC_TEMPLATES,
  previewCustomOcRules,
  sanitizeCustomOcRuleProfile,
  TRAD_30_GROUPS,
  type CustomOcRuleProfile,
  type CustomOcTemplateId,
  type CustomOcToneMode,
} from '@/data/custom-oc-rules';
import type { UserLexiconBook } from '@/data/user-lexicon';

const props = defineProps<{
  open: boolean;
  editingBook?: UserLexiconBook;
}>();

const emit = defineEmits<{
  close: [];
  save: [payload: { existingBookId?: string; name: string; rules: CustomOcRuleProfile; callAlias?: string }];
}>();

const ruleTab = ref<'rhymes' | 'initials' | 'medials' | 'json'>('rhymes');
const dictName = ref('自定上古拟音规则');
const callAlias = ref('');
const templateId = ref<CustomOcTemplateId>('wangli-1985');
const draftRules = ref<CustomOcRuleProfile>(createCustomOcTemplate('wangli-1985'));
const jsonDraft = ref('');
const jsonError = ref('');
const validationError = ref('');
const backdropGuard = createModalBackdropGuard();

const templateOptions: ReadonlyArray<SelectOption<CustomOcTemplateId>> = CUSTOM_OC_TEMPLATES.map((t) => ({
  value: t.id,
  label: t.label,
}));

const toneModeOptions: ReadonlyArray<SelectOption<CustomOcToneMode>> = [
  { value: 'chao', label: '五度调值（如 ˧ / ˧˥ / ˥˩）' },
  { value: 'segmental', label: '音段调尾（如 -ʔ / -h / -s）' },
  { value: 'none', label: '无声调后缀' },
];

watch(
  () => [props.open, props.editingBook?.id],
  ([isOpen]) => {
    backdropGuard.reset();
    validationError.value = '';
    if (!isOpen) return;
    jsonError.value = '';
    ruleTab.value = 'rhymes';
    if (props.editingBook?.customOcRules) {
      dictName.value = props.editingBook.name;
      callAlias.value = '';
      draftRules.value = cloneCustomOcRules(props.editingBook.customOcRules);
      templateId.value = draftRules.value.templateId;
    } else {
      dictName.value = '自定上古拟音规则';
      callAlias.value = '自定上古';
      templateId.value = 'wangli-1985';
      draftRules.value = createCustomOcTemplate('wangli-1985');
    }
    jsonDraft.value = JSON.stringify(draftRules.value, null, 2);
  },
  { immediate: true },
);

function applyTemplate(nextTpl: CustomOcTemplateId) {
  templateId.value = nextTpl;
  draftRules.value = createCustomOcTemplate(nextTpl);
  jsonDraft.value = JSON.stringify(draftRules.value, null, 2);
  jsonError.value = '';
}

const previewItems = computed(() => previewCustomOcRules(draftRules.value));
const currentTemplateSummary = computed(
  () => CUSTOM_OC_TEMPLATES.find((t) => t.id === draftRules.value.templateId)?.summary ?? '',
);

watch(
  ruleTab,
  (tab) => {
    if (tab === 'json') {
      jsonDraft.value = JSON.stringify(draftRules.value, null, 2);
      jsonError.value = '';
    }
  },
);

function applyJsonText() {
  jsonError.value = '';
  try {
    const parsed = JSON.parse(jsonDraft.value) as unknown;
    const clean = sanitizeCustomOcRuleProfile(parsed);
    if (!clean) {
      jsonError.value = '规则 JSON 字段格式无效，请检查声母表、30 韵部与声调配置。';
      return;
    }
    draftRules.value = clean;
    templateId.value = clean.templateId;
    jsonError.value = '';
  } catch {
    jsonError.value = 'JSON 语法无效，请检查引号或逗号。';
  }
}

function submitRules() {
  validationError.value = '';
  if (ruleTab.value === 'json') {
    applyJsonText();
    if (jsonError.value) return;
  }
  if (!dictName.value.trim()) {
    validationError.value = '请填写词典名称。';
    return;
  }
  for (const grp of TRAD_30_GROUPS) {
    const val = draftRules.value.rhymeGroups[grp];
    if (typeof val !== 'string' || val.trim().length === 0 || val.trim().length > 16) {
      ruleTab.value = 'rhymes';
      validationError.value = `请填写有效的「${grp}」部韵母配置（1–16 个字符）。`;
      return;
    }
  }
  for (const init of CANONICAL_GUANGYUN_INITIALS) {
    const val = draftRules.value.initials[init];
    if (typeof val !== 'string' || val.trim().length === 0 || val.trim().length > 12) {
      ruleTab.value = 'initials';
      validationError.value = `请填写有效的「${init}」母音值（1–12 个字符）。`;
      return;
    }
  }
  const sanitized = sanitizeCustomOcRuleProfile(draftRules.value);
  if (!sanitized) {
    validationError.value = '规则字段存在无效配置，请检查韵部、声母与声调参数。';
    return;
  }
  emit('save', {
    existingBookId: props.editingBook?.id,
    name: dictName.value.trim(),
    rules: cloneCustomOcRules(sanitized),
    callAlias: callAlias.value.trim() || undefined,
  });
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="export-modal-mask"
      role="dialog"
      aria-modal="true"
      aria-labelledby="oc-rule-modal-title"
      @pointerdown="backdropGuard.onPointerDown"
      @pointermove="backdropGuard.onPointerMove"
      @pointerup="backdropGuard.onPointerUp"
      @click.self="backdropGuard.onMaskClick(() => emit('close'))"
      @keydown.esc.stop.prevent="emit('close')"
    >
      <div class="export-modal-card oc-rule-modal">
        <header class="p-head">
          <h2 id="oc-rule-modal-title">{{ editingBook ? '编辑自定上古规则词典' : '新建自定上古规则词典' }}</h2>
          <button type="button" class="btn xs icon-only" aria-label="关闭规则编辑器" @click="emit('close')">
            <IconSvg name="close" :size="12" />
          </button>
        </header>

        <form class="p-body oc-rule-body" @submit.prevent="submitRules">
          <div class="oc-rule-top-grid">
            <label class="oc-rule-field">
              <span>词典名称</span>
              <input v-model="dictName" class="inp" required maxlength="60" placeholder="如：自定上古六元音" />
            </label>
            <label v-if="!editingBook" class="oc-rule-field">
              <span>调用标签【…】</span>
              <input v-model="callAlias" class="inp" maxlength="24" placeholder="如：自定上古" />
            </label>
            <label class="oc-rule-field">
              <span>起始规则模板</span>
              <CustomSelect
                :model-value="templateId"
                :options="templateOptions"
                size="sm"
                aria-label="起始规则模板"
                @update:model-value="applyTemplate(String($event) as CustomOcTemplateId)"
              />
            </label>
          </div>
          <p class="muted oc-rule-summary">
            基于洁净室 CC0《广韵》地位与 Apache-2.0《说文》谐声底表实时展开 21,088 字；{{ currentTemplateSummary }}
          </p>

          <div class="oc-rule-preview-box" aria-label="实时规则试推样例">
            <div class="oc-rule-preview-head">
              <strong>实时例字预览（修改下方规则即时重算）</strong>
              <span class="muted">仅保留 ~2.5 KB 规则配置，不占用大体积词条缓存</span>
            </div>
            <div class="oc-rule-preview-strip">
              <div v-for="item in previewItems" :key="item.ch" class="oc-rule-preview-chip">
                <span class="oc-rule-ch">{{ item.ch }}</span>
                <span class="ipa notranslate" translate="no">{{ item.ipa }}</span>
              </div>
            </div>
          </div>

          <div class="seg" role="tablist" aria-label="规则分区">
            <button type="button" class="btn xs" :class="{ active: ruleTab === 'rhymes' }" @click="ruleTab = 'rhymes'">30 韵部</button>
            <button type="button" class="btn xs" :class="{ active: ruleTab === 'initials' }" @click="ruleTab = 'initials'">声母</button>
            <button type="button" class="btn xs" :class="{ active: ruleTab === 'medials' }" @click="ruleTab = 'medials'">介音与声调</button>
            <button type="button" class="btn xs" :class="{ active: ruleTab === 'json' }" @click="ruleTab = 'json'">规则 JSON</button>
          </div>

          <div v-if="ruleTab === 'rhymes'" class="oc-rule-scroll">
            <div class="oc-rule-kv-grid">
              <label v-for="grp in TRAD_30_GROUPS" :key="grp" class="oc-rule-kv">
                <span>{{ grp }}</span>
                <input v-model="draftRules.rhymeGroups[grp]" class="inp ipa notranslate" translate="no" maxlength="16" required />
              </label>
            </div>
          </div>

          <div v-else-if="ruleTab === 'initials'" class="oc-rule-scroll">
            <div class="oc-rule-kv-grid">
              <label v-for="init in CANONICAL_GUANGYUN_INITIALS" :key="init" class="oc-rule-kv">
                <span>{{ init }}</span>
                <input v-model="draftRules.initials[init]" class="inp ipa notranslate" translate="no" maxlength="12" required />
              </label>
            </div>
          </div>

          <div v-else-if="ruleTab === 'medials'" class="oc-rule-scroll oc-rule-medials">
            <div class="oc-rule-top-grid">
              <label class="oc-rule-field">
                <span>二等介音（如 e / r）</span>
                <input v-model="draftRules.medials.div2" class="inp ipa notranslate" translate="no" maxlength="6" />
              </label>
              <label class="oc-rule-field">
                <span>三等介音（如 i / j）</span>
                <input v-model="draftRules.medials.div3" class="inp ipa notranslate" translate="no" maxlength="6" />
              </label>
              <label class="oc-rule-field">
                <span>牙喉合口（如 ʷ / w）</span>
                <input v-model="draftRules.medials.hekouVelar" class="inp ipa notranslate" translate="no" maxlength="6" />
              </label>
              <label class="oc-rule-field">
                <span>非牙喉合口（如 u / w）</span>
                <input v-model="draftRules.medials.hekouOther" class="inp ipa notranslate" translate="no" maxlength="6" />
              </label>
            </div>
            <div class="oc-rule-checks">
              <label><input v-model="draftRules.medials.applyHekouVelar" type="checkbox" /> 牙喉音启用合口唇化</label>
              <label><input v-model="draftRules.medials.applyHekouOther" type="checkbox" /> 端精知章等启用合口介音</label>
              <label><input v-model="draftRules.tones.ruUnreleased" type="checkbox" /> 入声 p/t/k 自动标无声除阻 ̚</label>
              <label><input v-model="draftRules.voicelessSonorants.enabled" type="checkbox" /> 曉母谐声派生清鼻流音（m̥/n̥/ŋ̥/l̥）</label>
            </div>
            <div class="oc-rule-top-grid">
              <label class="oc-rule-field">
                <span>声调标法</span>
                <CustomSelect v-model="draftRules.tones.mode" :options="toneModeOptions" size="sm" aria-label="声调标法" />
              </label>
              <label class="oc-rule-field">
                <span>平声（或入声五度）</span>
                <input v-model="draftRules.tones.ping" class="inp ipa notranslate" translate="no" maxlength="8" />
              </label>
              <label class="oc-rule-field">
                <span>上声</span>
                <input v-model="draftRules.tones.shang" class="inp ipa notranslate" translate="no" maxlength="8" />
              </label>
              <label class="oc-rule-field">
                <span>去声</span>
                <input v-model="draftRules.tones.qu" class="inp ipa notranslate" translate="no" maxlength="8" />
              </label>
            </div>
          </div>

          <div v-else class="oc-rule-json-box">
            <textarea v-model="jsonDraft" class="inp mono oc-rule-json-area" rows="10" spellcheck="false" aria-label="规则 JSON 配置" />
            <p v-if="jsonError" class="muted">{{ jsonError }}</p>
            <div>
              <button type="button" class="btn xs" @click="applyJsonText">应用 JSON 到当前表单</button>
            </div>
          </div>

          <p v-if="validationError" class="oc-rule-error" role="alert">{{ validationError }}</p>
          <footer class="oc-rule-actions">
            <button type="submit" class="btn xs primary">保存并展开（约 2.1 万字）</button>
            <button type="button" class="btn xs" @click="emit('close')">取消</button>
          </footer>
        </form>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.oc-rule-modal {
  width: min(760px, calc(100vw - 32px));
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.oc-rule-body {
  display: grid;
  gap: 10px;
  padding: 14px 16px;
  overflow: auto;
}
.oc-rule-top-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 8px;
}
.oc-rule-field {
  display: grid;
  gap: 4px;
  font-size: 0.85rem;
}
.oc-rule-field .inp {
  width: 100%;
  min-width: 0;
}
.oc-rule-summary {
  margin: 0;
  font-size: 0.8rem;
}
.oc-rule-preview-box {
  display: grid;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--panel-border);
  border-radius: var(--r-ctrl);
  background: var(--ctrl-bg);
}
.oc-rule-preview-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 10px;
  font-size: 0.82rem;
}
.oc-rule-preview-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.oc-rule-preview-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 7px;
  border: 1px solid var(--panel-border);
  border-radius: var(--r-pill);
  background: var(--selected);
  font-size: 0.84rem;
}
.oc-rule-ch {
  font-weight: 600;
}
.oc-rule-scroll {
  max-height: 240px;
  overflow: auto;
  padding: 4px 2px;
}
.oc-rule-kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(98px, 1fr));
  gap: 6px;
}
.oc-rule-kv {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  align-items: center;
  gap: 4px;
  font-size: 0.82rem;
}
.oc-rule-kv .inp {
  width: 100%;
  min-width: 0;
  padding: 3px 5px;
}
.oc-rule-medials {
  display: grid;
  gap: 10px;
}
.oc-rule-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  font-size: 0.84rem;
}
.oc-rule-checks label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.oc-rule-json-box {
  display: grid;
  gap: 6px;
}
.oc-rule-json-area {
  width: 100%;
  resize: vertical;
}
.oc-rule-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.oc-rule-error {
  margin: 0;
  font-size: 0.82rem;
  color: var(--danger);
}
</style>
