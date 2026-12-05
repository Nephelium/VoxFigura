import { computed } from 'vue';
import type { AnnotationIpaPoseSource } from '@/components/research/annotation-audio';

const preferenceKey = 'vocalcut.synthesis-ipa-pose.v2';
try {
  localStorage.removeItem(preferenceKey);
} catch {
  /* Ignore storage cleanup failure in restricted contexts. */
}

export const textPoseSource = computed<AnnotationIpaPoseSource>({
  get(): AnnotationIpaPoseSource {
    return 'model';
  },
  set(_value: AnnotationIpaPoseSource) {
    // Global pose source is locked to the in-manifold M33 model-default trajectory.
  },
});

export const textPoseOptions = [
  { value: 'model', label: '模型默认构型' },
];
