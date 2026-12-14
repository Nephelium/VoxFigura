import { defineResilientAsyncComponent } from '@/utils/async-component';
import type { MethodReference } from '@/data/references';
import { EXPLORE_GUIDE_MODULE } from '@/data/guide-explore';
import { EXPLORE_TOUR_DEFINITION } from '@/data/tour-explore';
import type { WorkspaceId } from '@/stores/workbench';

export const initialWorkspace: WorkspaceId = 'home';
export const exploreLabel: string = '发音探索';
export const ExploreWorkspace = defineResilientAsyncComponent(() => import('@/views/PhoneticExploreView.vue'), {
  label: '发音探索',
  resumeWorkspace: 'explore',
});
export const editionGuideModule = EXPLORE_GUIDE_MODULE;
export const EditionExploreBlueprint = defineResilientAsyncComponent(
  () => import('@/components/guide/blueprints/ExploreBlueprint.vue'),
  { label: '发音探索页结构图' },
);
export const editionTourDefinition = EXPLORE_TOUR_DEFINITION;
export const editionDisplayLabel = '开源标准版（科研、发音探索与通用创作）';
export const webNoticeSubtitle: string = '网页版';
export const editionIsolationNote = '同一套前端与声学内核代码输出开源标准版与专题构建入口：开源标准版默认进入首页，完整集成多格式「发音探索」阅读试听（PDF / Word / Excel / 维基）、科研合成与发音卡工坊。';
export const editionCorpusBoundary = '第三方公开语料严格遵循原协议，不随仓再分发原始音频与非授权模型权重，详见 DISCLOSURE.md。';
export const EditionCardModal = defineResilientAsyncComponent(() => import('@/components/phonetic-card/CardStudioModal.vue'), {
  label: '发音卡工坊',
  modal: true,
  modalStateKey: 'card-studio',
});
export const EditionCardHeaderAction = defineResilientAsyncComponent(() => import('@/components/phonetic-card/CardHeaderButton.vue'), {
  label: '发音卡',
  compact: true,
});
export { brandedCard as cardOptions } from './hackathon/branded-card';
export const editionReferences: MethodReference[] = [];
export const hostedAiFallbackPaths: { status: string; chat: string } | null = null;
