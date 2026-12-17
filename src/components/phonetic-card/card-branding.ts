import type { CardOptions } from '@/components/phonetic-card/card-options';
import { t } from '@/i18n';
import {
  AUTHOR_PLATFORM_CUSTOM,
  AUTHOR_PLATFORM_OPTIONS,
  getAuthorPlatformOptions,
  authorCustomPlatform,
  authorNickname,
  authorPlatformPreset,
  authorSignaturePrefix,
  formattedAuthorSignature,
  showAuthorSignature,
} from './author-profile';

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
    get heading() {
      return t('card.signature.heading');
    },
    prefix: authorSignaturePrefix,
    enabled: showAuthorSignature,
    platformPreset: authorPlatformPreset,
    customPlatform: authorCustomPlatform,
    customPlatformValue: AUTHOR_PLATFORM_CUSTOM,
    get platformOptions() {
      return getAuthorPlatformOptions();
    },
    nickname: authorNickname,
    formatted: formattedAuthorSignature,
  },
  ...(optionalRecordings ? { recordings: optionalRecordings } : {}),
};
