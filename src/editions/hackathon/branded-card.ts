import type { CardOptions } from '@/components/phonetic-card/card-options';
import {
  AUTHOR_PLATFORM_CUSTOM,
  AUTHOR_PLATFORM_OPTIONS,
  authorCustomPlatform,
  authorNickname,
  authorPlatformPreset,
  authorSignaturePrefix,
  formattedAuthorSignature,
  showAuthorSignature,
} from './card/author-profile';

const recordingModules = import.meta.glob('./recordings/*.mp3', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const optionalRecordings =
  recordingModules['./recordings/suan.mp3'] &&
  recordingModules['./recordings/swan.mp3'] &&
  recordingModules['./recordings/modal.mp3'] &&
  recordingModules['./recordings/breathy.mp3']
    ? {
        suan: recordingModules['./recordings/suan.mp3'],
        swan: recordingModules['./recordings/swan.mp3'],
        modal: recordingModules['./recordings/modal.mp3'],
        breathy: recordingModules['./recordings/breathy.mp3'],
      }
    : undefined;

export const brandedCard: CardOptions = {
  titlePrefix: '',
  filePrefix: '',
  signature: {
    heading: '作者署名',
    prefix: authorSignaturePrefix,
    enabled: showAuthorSignature,
    platformPreset: authorPlatformPreset,
    customPlatform: authorCustomPlatform,
    customPlatformValue: AUTHOR_PLATFORM_CUSTOM,
    platformOptions: AUTHOR_PLATFORM_OPTIONS,
    nickname: authorNickname,
    formatted: formattedAuthorSignature,
  },
  ...(optionalRecordings ? { recordings: optionalRecordings } : {}),
};
