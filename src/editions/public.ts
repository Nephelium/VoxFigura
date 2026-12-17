import { defineResilientAsyncComponent } from '@/utils/async-component';
import type { MethodReference } from '@/data/references';
import { EXPLORE_GUIDE_MODULE } from '@/data/guide-explore';
import { EXPLORE_TOUR_DEFINITION } from '@/data/tour-explore';
import { t } from '@/i18n';
import type { WorkspaceId } from '@/stores/workbench';

export const initialWorkspace: WorkspaceId = 'home';
export const exploreLabel: string = '发音探索';
export function getExploreLabel(): string {
  return t('nav.explore.label');
}
export const ExploreWorkspace = defineResilientAsyncComponent(() => import('@/views/PhoneticExploreView.vue'), {
  label: t('app.asyncExploreLabel'),
  resumeWorkspace: 'explore',
});
export const editionGuideModule = EXPLORE_GUIDE_MODULE;
export const EditionExploreBlueprint = defineResilientAsyncComponent(
  () => import('@/components/guide/blueprints/ExploreBlueprint.vue'),
  { label: t('app.asyncExploreBlueprintLabel') },
);
export const editionTourDefinition = EXPLORE_TOUR_DEFINITION;
export const editionDisplayLabel = '开源标准版（科研、发音探索与通用创作）';
export function getEditionDisplayLabel(): string {
  return t('app.editionDisplay');
}
export const webNoticeSubtitle: string = '网页版';
export function getWebNoticeSubtitle(): string {
  return t('app.webNoticeSubtitle');
}
export const editionIsolationNote = '单一开源标准版构建，默认进入首页，完整集成多格式「发音探索」阅读试听（PDF / Word / Excel / 维基）、科研合成与发音卡工坊。';
export function getEditionIsolationNote(): string {
  return t('app.editionIsolationNote');
}
export const editionCorpusBoundary = '第三方公开语料严格遵循原协议，不随仓再分发原始音频与非授权模型权重，详见 DISCLOSURE.md。';
export function getEditionCorpusBoundary(): string {
  return t('app.editionCorpusBoundary');
}
export const EditionCardModal = defineResilientAsyncComponent(() => import('@/components/phonetic-card/CardStudioModal.vue'), {
  label: t('app.asyncCardStudioLabel'),
  modal: true,
  modalStateKey: 'card-studio',
});
export const EditionCardHeaderAction = defineResilientAsyncComponent(() => import('@/components/phonetic-card/CardHeaderButton.vue'), {
  label: t('app.asyncCardButtonLabel'),
  compact: true,
});
export { brandedCard as cardOptions } from '@/components/phonetic-card/card-branding';
export const editionReferences: MethodReference[] = [];
