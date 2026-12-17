<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { getEditionCorpusBoundary, getEditionDisplayLabel, getEditionIsolationNote } from '@vocalcut/edition';
import {
  APP_BRAND_NAME,
  APP_CONTACT_EMAIL,
  APP_QQ_GROUP_NAME,
  APP_QQ_GROUP_NUMBER,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_VERSION,
  getAppBrandTagline,
} from '@/data/app-branding';
import { workspaceIconUrl } from '@/data/workspace-images';
import { hasUpdate, latestRelease, openUpdateModal } from '@/data/app-update';
import {
  hasUnreadAnnouncements,
  openAnnouncementModal,
  unreadAnnouncementCount,
} from '@/data/app-announcements';
import { METHOD_REFERENCES } from '@/data/references';
import { t } from '@/i18n';
import { useWorkbenchStore } from '@/stores/workbench';
import IconSvg from '@/components/common/IconSvg.vue';

const store = useWorkbenchStore();
const activeSec = ref('aboutOverview');
const aboutScrollRef = ref<HTMLElement | null>(null);

const editionLabel = computed(() => getEditionDisplayLabel());

const navItems = computed(() => [
  { id: 'aboutOverview', icon: 'info', label: t('about.nav.overview') },
  { id: 'aboutCapabilities', icon: 'layers', label: t('about.nav.capabilities') },
  { id: 'aboutPackages', icon: 'stage', label: t('about.nav.packages') },
  { id: 'aboutPtb', icon: 'book', label: t('about.nav.ptb') },
  { id: 'aboutCompliance', icon: 'shield', label: t('about.nav.compliance') },
  { id: 'aboutCredits', icon: 'folder-open', label: t('about.nav.credits', { count: METHOD_REFERENCES.length }) },
  { id: 'aboutContact', icon: 'mail', label: t('about.nav.contact') },
] as const);

const capabilityClusters = computed(() => [
  {
    code: 'CLUSTER 01',
    title: t('about.cap.c1.title'),
    modules: [
      { name: t('about.cap.c1.m1.name'), desc: t('about.cap.c1.m1.desc') },
      { name: t('about.cap.c1.m2.name'), desc: t('about.cap.c1.m2.desc') },
      { name: t('about.cap.c1.m3.name'), desc: t('about.cap.c1.m3.desc') },
    ],
  },
  {
    code: 'CLUSTER 02',
    title: t('about.cap.c2.title'),
    modules: [
      { name: t('about.cap.c2.m1.name'), desc: t('about.cap.c2.m1.desc') },
      { name: t('about.cap.c2.m2.name'), desc: t('about.cap.c2.m2.desc') },
      { name: t('about.cap.c2.m3.name'), desc: t('about.cap.c2.m3.desc') },
    ],
  },
  {
    code: 'CLUSTER 03',
    title: t('about.cap.c3.title'),
    modules: [
      { name: t('about.cap.c3.m1.name'), desc: t('about.cap.c3.m1.desc') },
      { name: t('about.cap.c3.m2.name'), desc: t('about.cap.c3.m2.desc') },
      { name: t('about.cap.c3.m3.name'), desc: t('about.cap.c3.m3.desc') },
    ],
  },
] as const);

const architecturePackages = computed(() => [
  {
    pkg: 'packages/core-ts/',
    role: t('about.pkg.core.role'),
    detail: t('about.pkg.core.detail'),
  },
  {
    pkg: 'packages/g2p-ts/',
    role: t('about.pkg.g2p.role'),
    detail: t('about.pkg.g2p.detail'),
  },
  {
    pkg: 'packages/vocal-tract-view/',
    role: t('about.pkg.view.role'),
    detail: t('about.pkg.view.detail'),
  },
  {
    pkg: 'packages/model-adapters/ + engine/',
    role: t('about.pkg.engine.role'),
    detail: t('about.pkg.engine.detail'),
  },
] as const);

const ptbToolGroups = computed(() => [
  { area: t('about.ptb.g1.area'), items: t('about.ptb.g1.items') },
  { area: t('about.ptb.g2.area'), items: t('about.ptb.g2.items') },
  { area: t('about.ptb.g3.area'), items: t('about.ptb.g3.items') },
  { area: t('about.ptb.g4.area'), items: t('about.ptb.g4.items') },
] as const);

const ptbLinks = computed(() => [
  {
    label: t('about.ptb.l1.label'),
    href: 'https://www.phonetictoolbox.com/',
    desc: t('about.ptb.l1.desc'),
    tag: t('about.ptb.l1.tag'),
  },
  {
    label: t('about.ptb.l2.label'),
    href: 'https://github.com/Nephelium/PhoneticToolbox',
    desc: t('about.ptb.l2.desc'),
    tag: t('about.ptb.l2.tag'),
  },
  {
    label: t('about.ptb.l3.label'),
    href: 'https://github.com/Nephelium/PhoneticToolbox/releases',
    desc: t('about.ptb.l3.desc'),
    tag: t('about.ptb.l3.tag'),
  },
] as const);

const scientificRedlines = computed(() => [
  t('about.redline.1'),
  t('about.redline.2'),
  t('about.redline.3'),
  t('about.redline.4'),
  t('about.redline.5'),
  t('about.redline.6'),
] as const);

const licenseLayers = computed(() => [
  { scope: t('about.lic.main.scope'), license: 'GPL-3.0-or-later', detail: t('about.lic.main.detail') },
  { scope: t('about.lic.fonts.scope'), license: 'SIL OFL 1.1', detail: t('about.lic.fonts.detail') },
  {
    scope: t('about.lic.third.scope'),
    license: 'MIT / Apache-2.0 / BSD / CC BY 4.0 / Unicode',
    detail: t('about.lic.third.detail'),
  },
  { scope: t('about.lic.corpus.scope'), license: t('about.lic.corpus.license'), detail: getEditionCorpusBoundary() },
] as const);

function copyContactText(text: string, label: string): void {
  if (!navigator.clipboard?.writeText) {
    store.pushToast(t('home.copyManualToast', { label, text }), 'info', 2600);
    return;
  }
  void navigator.clipboard.writeText(text).then(
    () => store.pushToast(t('home.copySuccessToast', { label, text }), 'info', 2000),
    () => store.pushToast(t('home.copyFailedToast', { label, text }), 'warning', 2600),
  );
}

function scrollToId(id: string): void {
  activeSec.value = id;
  const scroller = aboutScrollRef.value;
  if (!scroller) return;
  const target = scroller.querySelector<HTMLElement>(`#${id}`);
  if (!target) return;
  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const top = scroller.scrollTop + (targetRect.top - scrollerRect.top) - 14;
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

let scrollRaf = 0;
function onAboutScroll(): void {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const scroller = aboutScrollRef.value;
    if (!scroller) return;
    const items = navItems.value;
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) {
      activeSec.value = items[items.length - 1].id;
      return;
    }
    const topEdge = scroller.getBoundingClientRect().top;
    let current = items[0].id as string;
    for (const item of items) {
      const el = scroller.querySelector<HTMLElement>(`#${item.id}`);
      if (el && el.getBoundingClientRect().top - topEdge <= 96) {
        current = item.id;
      }
    }
    activeSec.value = current;
  });
}

onBeforeUnmount(() => {
  if (scrollRaf) cancelAnimationFrame(scrollRaf);
});
</script>

<template>
  <div class="settings-view">
    <!-- Left Navigation -->
    <aside class="set-nav">
      <button
        type="button"
        class="btn primary"
        style="margin-bottom: 8px; justify-content: flex-start"
        @click="store.closeOverlay()"
      >
        <IconSvg name="arrow-left" :size="13" />
        <span>{{ t('settings.backToWorkbench') }}</span>
      </button>
      <div class="about-nav-caption">{{ t('about.navCaption', { brand: APP_BRAND_NAME }) }}</div>
      <button
        v-for="item in navItems"
        :key="item.id"
        type="button"
        class="btn nav-sub-btn"
        :class="{ active: activeSec === item.id }"
        @click="scrollToId(item.id)"
      >
        <IconSvg :name="item.icon" :size="13" />
        <span>{{ item.label }}</span>
      </button>

      <div class="about-nav-footer">
        <button type="button" class="btn sm" style="width: 100%" @click="store.openOverlay('guide')">
          <IconSvg name="book" :size="12" />
          <span>{{ t('about.footerGuide') }}</span>
        </button>
        <button type="button" class="btn sm" style="width: 100%" @click="store.openOverlay('model-report')">
          <IconSvg name="cpu" :size="12" />
          <span>{{ t('about.footerReport') }}</span>
        </button>
        <button type="button" class="btn sm" style="width: 100%" @click="store.openOverlay('settings', 'engine')">
          <IconSvg name="sliders" :size="12" />
          <span>{{ t('about.footerEngine') }}</span>
        </button>
        <a
          class="btn sm"
          style="width: 100%; text-decoration: none"
          :href="APP_REPO_URL"
          target="_blank"
          rel="noopener noreferrer"
          :title="APP_REPO_URL"
        >
          <IconSvg name="github" :size="12" />
          <span>{{ APP_REPO_SLUG }}</span>
        </a>
      </div>
    </aside>

    <!-- Right Content -->
    <section ref="aboutScrollRef" class="set-content" @scroll="onAboutScroll">
      <div class="set-full-pane about-pane">
        <!-- 1. Identity, Motivation & Editions -->
        <div id="aboutOverview" class="panel">
          <div class="p-head">
            <span>{{ t('about.overviewHead', { brand: APP_BRAND_NAME, tagline: getAppBrandTagline() }) }}</span>
            <span class="tree-tag mono">v{{ APP_VERSION }} · GPL-3.0-or-later</span>
          </div>
          <div class="p-body about-body">
            <div class="editorial-card about-hero-card selectable">
              <div class="about-hero-top">
                <strong class="about-brand">
                  <img :src="workspaceIconUrl" width="28" height="28" alt="" />
                  {{ APP_BRAND_NAME }}
                </strong>
                <div class="about-meta-chips">
                  <span class="metric-chip mono">{{ t('about.chipEdition', { edition: editionLabel }) }}</span>
                  <span class="metric-chip mono">{{ t('about.chipSampleRate') }}</span>
                </div>
              </div>
              <p class="muted about-p">
                {{ t('about.overviewParagraph', { brand: APP_BRAND_NAME }) }}
              </p>
              <div class="about-portal-row">
                <button type="button" class="btn sm primary" @click="store.openOverlay('guide')">
                  <IconSvg name="book" :size="13" />
                  <span>{{ t('about.portalGuide') }}</span>
                </button>
                <button type="button" class="btn sm" @click="store.openOverlay('model-report')">
                  <IconSvg name="cpu" :size="13" />
                  <span>{{ t('about.portalReport') }}</span>
                </button>
                <button type="button" class="btn sm" @click="store.openOverlay('settings', 'engine')">
                  <IconSvg name="sliders" :size="13" />
                  <span>{{ t('about.portalEngine') }}</span>
                </button>
                <button
                  type="button"
                  class="btn sm"
                  :class="{ primary: hasUpdate }"
                  @click="openUpdateModal(true)"
                >
                  <IconSvg :name="hasUpdate ? 'sparkles' : 'download'" :size="13" />
                  <span>
                    {{ hasUpdate && latestRelease ? t('settings.newVersionFound', { version: latestRelease.version }) : t('settings.checkUpdates') }}
                  </span>
                </button>
                <button
                  type="button"
                  class="btn sm"
                  :class="{ primary: hasUnreadAnnouncements }"
                  @click="openAnnouncementModal(true)"
                >
                  <IconSvg name="bell" :size="13" />
                  <span>
                    {{ hasUnreadAnnouncements ? `${t('topbar.announcements')} (${unreadAnnouncementCount})` : t('topbar.announcements') }}
                  </span>
                </button>
                <a
                  class="btn sm"
                  style="text-decoration: none"
                  :href="APP_REPO_URL"
                  target="_blank"
                  rel="noopener noreferrer"
                  :title="APP_REPO_URL"
                >
                  <IconSvg name="github" :size="13" />
                  <span>{{ t('common.githubRepo') }}</span>
                </a>
              </div>
            </div>

            <a
              :href="APP_REPO_URL"
              target="_blank"
              rel="noopener noreferrer"
              class="ptb-link-card"
            >
              <div class="ptb-link-top">
                <strong style="display: inline-flex; align-items: center; gap: 6px">
                  <IconSvg name="github" :size="15" />
                  <span>{{ t('about.repoCardTitle', { brand: APP_BRAND_NAME, slug: APP_REPO_SLUG }) }}</span>
                </strong>
                <span class="tree-tag mono">GitHub ↗</span>
              </div>
              <span class="mono ptb-link-url">{{ APP_REPO_URL }}</span>
              <span class="muted ptb-link-desc">{{ t('about.repoCardDesc') }}</span>
            </a>

            <div class="editorial-card selectable" style="box-shadow: none; gap: 6px">
              <strong>{{ t('about.editionCardTitle') }}</strong>
              <p class="muted about-p">
                {{ getEditionIsolationNote() }}
              </p>
            </div>
          </div>
        </div>

        <!-- 2. Capabilities Overview -->
        <div id="aboutCapabilities" class="panel">
          <div class="p-head">
            <span>{{ t('about.capHead') }}</span>
            <span class="tree-tag mono">Phonetics · Experiments · Studio</span>
          </div>
          <div class="p-body about-body">
            <div class="about-cluster-grid selectable">
              <div v-for="cl in capabilityClusters" :key="cl.code" class="editorial-card about-cluster-card">
                <div class="about-cluster-head">
                  <strong>{{ cl.title }}</strong>
                  <span class="tree-tag mono">{{ cl.code }}</span>
                </div>
                <div v-for="mod in cl.modules" :key="mod.name" class="about-mod-item">
                  <strong>{{ mod.name }}</strong>
                  <p class="muted">{{ mod.desc }}</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 3. Headless-First Architecture Packages -->
        <div id="aboutPackages" class="panel">
          <div class="p-head">
            <span>{{ t('about.pkgHead') }}</span>
            <span class="tree-tag mono">Headless-First · Modular</span>
          </div>
          <div class="p-body about-body">
            <div class="settings-grid-2 selectable">
              <div v-for="item in architecturePackages" :key="item.pkg" class="editorial-card about-pillar-card">
                <div class="about-cluster-head">
                  <strong>{{ item.role }}</strong>
                  <span class="tree-tag mono">{{ item.pkg }}</span>
                </div>
                <p class="muted about-p">{{ item.detail }}</p>
              </div>
            </div>
          </div>
        </div>

        <!-- 4. Prior Open-Source Project: PhoneticToolbox -->
        <div id="aboutPtb" class="panel">
          <div class="p-head">
            <span>{{ t('about.ptbHead') }}</span>
            <span class="tree-tag mono">{{ t('about.ptbTag') }}</span>
          </div>
          <div class="p-body about-body">
            <div class="editorial-card ptb-feature-card selectable">
              <div class="about-cluster-head">
                <strong style="font-size: 1.04rem">{{ t('about.ptbSubhead') }}</strong>
                <span class="mono muted" style="font-size: 0.85rem">{{ t('about.ptbAuthor') }}</span>
              </div>
              <p class="muted about-p">
                {{ t('about.ptbPara1') }}
              </p>
              <p class="muted about-p">
                {{ t('about.ptbPara2', { brand: APP_BRAND_NAME }) }}
              </p>

              <div class="ptb-tool-grid">
                <div v-for="g in ptbToolGroups" :key="g.area" class="ptb-tool-box">
                  <strong>{{ g.area }}</strong>
                  <span class="muted">{{ g.items }}</span>
                </div>
              </div>

              <div class="ptb-links-grid">
                <a
                  v-for="lnk in ptbLinks"
                  :key="lnk.href"
                  :href="lnk.href"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="ptb-link-card"
                >
                  <div class="ptb-link-top">
                    <strong>{{ lnk.label }}</strong>
                    <span class="tree-tag mono">{{ lnk.tag }} ↗</span>
                  </div>
                  <span class="mono ptb-link-url">{{ lnk.href }}</span>
                  <span class="muted ptb-link-desc">{{ lnk.desc }}</span>
                </a>
              </div>
            </div>
          </div>
        </div>

        <!-- 5. Scientific Redlines & Privacy Boundary -->
        <div id="aboutCompliance" class="panel">
          <div class="p-head">
            <span>{{ t('about.complianceHead') }}</span>
            <span class="tree-tag mono">Auditable · Local-First</span>
          </div>
          <div class="p-body about-body">
            <div class="settings-grid-2 selectable">
              <div class="editorial-card about-pillar-card">
                <strong>{{ t('about.redlinesTitle') }}</strong>
                <ol class="about-ol">
                  <li v-for="(line, i) in scientificRedlines" :key="i">{{ line }}</li>
                </ol>
              </div>
              <div class="editorial-card about-pillar-card">
                <strong>{{ t('about.privacyTitle') }}</strong>
                <p class="muted about-p">
                  {{ t('about.privacyPara1') }}
                </p>
                <p class="muted about-p">
                  {{ t('about.privacyPara2') }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <!-- 6. Multi-layer Licenses & Academic Citations -->
        <div id="aboutCredits" class="panel">
          <div class="p-head">
            <span>{{ t('about.creditsHead', { count: METHOD_REFERENCES.length }) }}</span>
            <span class="tree-tag mono">GB/T 7714 Ready</span>
          </div>
          <div class="p-body about-body">
            <div class="editorial-card selectable" style="box-shadow: none; overflow-x: auto">
              <table class="mini-tbl about-tbl">
                <thead>
                  <tr>
                    <th>{{ t('about.tblScope') }}</th>
                    <th>{{ t('about.tblLicense') }}</th>
                    <th>{{ t('about.tblDetail') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="lic in licenseLayers" :key="lic.scope">
                    <td><strong>{{ lic.scope }}</strong></td>
                    <td><span class="tree-tag mono">{{ lic.license }}</span></td>
                    <td class="muted">{{ lic.detail }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="editorial-card selectable" style="box-shadow: none; gap: 8px">
              <p class="muted about-p">
                {{ t('about.creditsSummary') }}
              </p>
              <div>
                <button type="button" class="btn primary sm" @click="store.referencesModalOpen.value = true">
                  <IconSvg name="book" :size="13" />
                  <span>{{ t('about.openReferencesBtn', { count: METHOD_REFERENCES.length }) }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 7. Contact & Community -->
        <div id="aboutContact" class="panel">
          <div class="p-head">
            <span>{{ t('about.contactHead') }}</span>
            <span class="tree-tag mono">Email · QQ Group</span>
          </div>
          <div class="p-body about-body">
            <div class="ptb-links-grid selectable">
              <div class="ptb-link-card about-contact-card">
                <div class="ptb-link-top">
                  <strong class="about-contact-head">
                    <IconSvg name="mail" :size="14" />
                    <span>{{ t('about.authorEmailTitle') }}</span>
                  </strong>
                  <button
                    type="button"
                    class="btn xs"
                    @click="copyContactText(APP_CONTACT_EMAIL, t('home.emailLabel'))"
                  >
                    <IconSvg name="copy" :size="11" />
                    <span>{{ t('about.copyEmailBtn') }}</span>
                  </button>
                </div>
                <a :href="`mailto:${APP_CONTACT_EMAIL}`" class="mono ptb-link-url">{{ APP_CONTACT_EMAIL }}</a>
                <span class="muted ptb-link-desc">{{ t('about.authorEmailDesc') }}</span>
              </div>

              <div class="ptb-link-card about-contact-card">
                <div class="ptb-link-top">
                  <strong class="about-contact-head">
                    <IconSvg name="users" :size="14" />
                    <span>{{ t('about.qqGroupTitle', { name: APP_QQ_GROUP_NAME }) }}</span>
                  </strong>
                  <button
                    type="button"
                    class="btn xs"
                    @click="copyContactText(APP_QQ_GROUP_NUMBER, t('home.qqGroupNumberLabel'))"
                  >
                    <IconSvg name="copy" :size="11" />
                    <span>{{ t('about.copyQqBtn') }}</span>
                  </button>
                </div>
                <span class="mono ptb-link-url">{{ t('about.qqGroupNumberLine', { num: APP_QQ_GROUP_NUMBER }) }}</span>
                <span class="muted ptb-link-desc">{{ t('about.qqGroupDesc') }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.about-nav-caption {
  font-size: 0.875rem;
  font-weight: 700;
  color: var(--muted);
  padding: 4px 8px 2px;
  letter-spacing: 0.02em;
}

.nav-sub-btn {
  justify-content: flex-start;
  text-align: left;
  gap: 7px;
  min-height: 31px;
}

.set-nav .nav-sub-btn:not(.active) {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

.about-nav-footer {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--panel-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.about-pane {
  max-width: 1360px;
  margin: 0 auto;
  padding-bottom: 28px;
}

.about-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.about-hero-card {
  border-left: 3px solid var(--accent);
  box-shadow: none;
  gap: 8px;
}

.about-hero-top,
.about-cluster-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.about-meta-chips,
.about-portal-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.about-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 1.12rem;
}

.about-cluster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 10px;
}

.about-cluster-card,
.about-pillar-card {
  box-shadow: none;
  gap: 8px;
}

.about-mod-item {
  padding-top: 6px;
  border-top: 1px dashed var(--panel-border);
  font-size: 0.9rem;
  line-height: 1.56;
}

.about-mod-item p {
  margin: 2px 0 0;
}

.about-p {
  margin: 0;
  font-size: 0.935rem;
  line-height: 1.66;
}

.ptb-feature-card {
  border-left: 3px solid var(--accent);
  box-shadow: none;
  gap: 10px;
}

.ptb-tool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 8px;
}

.ptb-tool-box {
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--panel-border);
  background: color-mix(in srgb, var(--app) 55%, var(--panel));
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.88rem;
  line-height: 1.5;
}

.ptb-links-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 10px;
  margin-top: 2px;
}

.ptb-link-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: var(--r-panel);
  border: 1px solid var(--panel-border);
  background: var(--ctrl-bg);
  text-decoration: none;
  color: var(--text);
  transition: border-color 150ms ease, background-color 150ms ease, transform 150ms ease;
}

.ptb-link-card:hover {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--selected) 45%, var(--ctrl-bg));
  transform: translateY(-1px);
}

.ptb-link-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 0.96rem;
}

.ptb-link-url {
  font-size: 0.82rem;
  color: var(--accent);
  word-break: break-all;
}

.ptb-link-desc {
  font-size: 0.85rem;
  line-height: 1.5;
}

.about-contact-card:hover {
  transform: none;
}

.about-contact-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.about-tbl th,
.about-tbl td {
  padding: 6px 9px;
  font-size: 0.9rem;
}

.about-ol {
  margin: 4px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.91rem;
  line-height: 1.6;
  color: var(--muted);
}
</style>
