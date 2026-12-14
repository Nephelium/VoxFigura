import type { ComputedRef, Ref } from 'vue';

export interface CardSignaturePlatformOption {
  value: string;
  label: string;
}

export interface CardOptions {
  titlePrefix?: string;
  filePrefix?: string;
  signature?: {
    heading: string;
    prefix: ComputedRef<string>;
    enabled: Ref<boolean>;
    platformPreset: Ref<string>;
    customPlatform: Ref<string>;
    customPlatformValue: string;
    platformOptions: readonly CardSignaturePlatformOption[];
    nickname: Ref<string>;
    formatted: ComputedRef<string>;
  };
  recordings?: { suan: string; swan: string; modal: string; breathy: string };
}
