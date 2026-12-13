import { createTutorAvatar } from './tutor-avatar.js';
import { normalizeTutorAvatarId, normalizeTutorAvatarMotion } from './tutor-avatar-model.js';
let tutorAvatarController = null;
import { createReadingPage } from './reading.js';
import { readingLookupTarget } from './reading-model.js';
import { englishLookupQuery, englishDictionaryChoices } from './dictionary-query.js';
import { createTextSizeControls } from './text-size.js';

let readingPageController = null;
let textSizeControls = null;
import {
  isLikelyTutorPlaybackEcho,
  normalizeTutorAudioClips,
  normalizeTutorLessonPlan,
  normalizeTutorProfile,
  normalizeTutorRealtimeEvents,
  normalizeTutorSessionSummary,
  normalizeTutorSessions,
  normalizeTutorFeedback,
  normalizeTutorSpeechRate,
  normalizeTutorTranscriptDelta,
  normalizeTutorTranscriptText,
  normalizeTutorTranscriptionLanguage,
  normalizeTutorVoice,
  normalizeTutorVocabularyLevel,
  pruneTutorStorage,
  resolveTutorAssistantTurnId,
  TUTOR_SPEECH_RATE_LIMITS,
  TUTOR_STORAGE_LIMITS,
  TUTOR_TRANSCRIPTION_LANGUAGES,
  TUTOR_VOICES,
  TUTOR_VOCABULARY_LEVELS
} from './tutor-utils.js';
import {
  getCurrentActivity as getTutorV2CurrentActivity,
  normalizeActivityState as normalizeTutorV2ActivityState,
  normalizeLessonBlueprint as normalizeTutorV2LessonBlueprint,
  normalizeMission as normalizeTutorV2Mission,
  normalizeSpeakingProfile,
  normalizeTurnAssessment as normalizeTutorV2TurnAssessment,
  TUTOR_SKILL_GRAPH,
  TUTOR_SPEAKING_DIMENSIONS
} from './tutor-v2.js';
import {
  assessTutorV2Turn,
  createTutorV2Session,
  controlTutorV2Session,
  reassessTutorBaseline,
  retryTutorLearningPlan,
  deleteTutorV2Data,
  deleteTutorV2Session,
  endTutorV2Session,
  getTutorV2Progress,
  getTutorV2Session,
  getTutorV2Today,
  importTutorV2LegacyHistory,
  listTutorV2Sessions,
  updateTutorV2Preferences,
  uploadTutorV2Audio
} from './tutor-v2-api.js';
import { connectTutorV2WebRtc } from './tutor-v2-transport.js';
import { createTutorLiveHandoff, createTutorLiveTranscript, isTutorLiveModel, TUTOR_LIVE_MODEL, tutorLiveAppends,
  tutorLivePaceInstruction, waitForTutorLiveClose } from './tutor-live.js';
import { analyzeTutorAudioBlob } from './tutor-audio-metrics.js';
import { diagnosticReport } from './tutor-diagnostic.js';
import { groupLogicalTutorTurns } from './tutor-probes.js';

const PROXY_DICT_ENDPOINT = '/api/lookup?keyword=';
const VOCAB_API_ENDPOINT = '/api/vocab';
const VOCAB_RESOLVE_ENDPOINT = '/api/vocab-resolve';
const SHARE_USER_API_ENDPOINT = '/api/share-user';
const WORKFLOW_TRANSITION_API_ENDPOINT = '/api/workflow-transition';
const AUTH_SESSION_ENDPOINT = '/api/auth/session';
const AUTH_GOOGLE_START_ENDPOINT = '/api/auth/google/start';
const AUTH_LOGOUT_ENDPOINT = '/api/auth/logout';
const WORKSPACE_ENDPOINT = '/api/workspace';
const WORKSPACE_DOCUMENT_ENDPOINT = '/api/workspace/document';
const SYNTHETIC_DOCUMENT_ENDPOINT = '/api/synthetic-document';
const TUTOR_REALTIME_TOKEN_ENDPOINT = '/api/tutor/realtime-token';
const TUTOR_LESSON_PLAN_ENDPOINT = '/api/tutor/lesson-plan';
const TUTOR_TURN_FEEDBACK_ENDPOINT = '/api/tutor/turn-feedback';
const TUTOR_SESSION_SUMMARY_ENDPOINT = '/api/tutor/session-summary';
const TUTOR_SESSIONS_ENDPOINT = '/api/tutor/sessions';
const vocabApiEnabled = typeof window !== 'undefined'
  && window.location
  && window.location.protocol !== 'file:';
let vocabApiAvailable = vocabApiEnabled;
const STORAGE_KEYS = {
  entry: 'jc_entry',
  vocab: 'jc_vocab_list',
  questions: 'jc_questions',
  documents: 'jc_documents',
  activeDocument: 'jc_active_document',
  deletedDocuments: 'jc_deleted_documents',
  tutorSessions: 'jc_tutor_sessions',
  tutorProfile: 'jc_tutor_profile',
  tutorSpeechRate: 'jc_tutor_speech_rate',
  tutorTranscriptionLanguage: 'jc_tutor_transcription_language',
  tutorVoice: 'jc_tutor_voice',
  tutorVocabularyLevel: 'jc_tutor_vocabulary_level',
  tutorV2Mode: 'jc_tutor_v2_mode',
  tutorAvatarId: 'jc_tutor_avatar',
  tutorAvatarMotion: 'jc_tutor_avatar_motion',
  tutorV2Duration: 'jc_tutor_v2_duration',
  tutorV2Consent: 'jc_tutor_v2_external_speech_consent',
  tutorV2LegacyImported: 'jc_tutor_v2_legacy_imported',
  sidebarWidth: 'jc_sidebar_width',
  theme: 'jc_theme'
};
const MAX_IMAGES_PER_DOCUMENT = 8;
const MAX_DOCUMENT_IMAGE_SOURCE_LENGTH = 500000;
const TUTOR_INDEXED_DB_NAME = 'jc_tutor_audio';
const TUTOR_INDEXED_DB_VERSION = 1;
const TUTOR_AUDIO_STORE = 'clips';
const TUTOR_AUDIO_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm'];
const TUTOR_RESPONSE_WATCHDOG_MS = 7000;
const TUTOR_V2_POLL_INTERVAL_MS = 750;
const TUTOR_INITIAL_RESPONSE_MAX_OUTPUT_TOKENS = 700;
const TUTOR_RESPONSE_MAX_OUTPUT_TOKENS = 900;
const TUTOR_DEBUG_EVENT_LIMIT = 200;
const LOOKUP_CONCURRENCY_LIMIT = 4;
const LOOKUP_START_INTERVAL_MS = 250;
const LOOKUP_REQUEST_TIMEOUT_MS = 10000;
const LOOKUP_VISIBLE_ROOT_MARGIN = '600px 0px';
const LOOKUP_INTERSECTION_FALLBACK_LIMIT = 12;
const LOOKUP_SYNTHETIC_AUTO_LIMIT = 16;
const LOOKUP_MISS_TTL_MS = 10 * 60 * 1000;
const LOOKUP_ERROR_TTL_MS = 60 * 1000;
const TRANSLATION_CACHE_TTL_MS = 5 * 60 * 1000;
const TRANSLATION_TIMEOUT_MS = 10000;
const COMPOSE_LAYOUT_BREAKPOINT = 1100;
const COMPOSE_DRAWER_WIDTH = 320;
const COMPOSE_DRAWER_COLLAPSED_WIDTH = 84;
const COMPOSE_MAIN_MIN_WIDTH = 460;
const COMPOSE_SIDEBAR_DEFAULT_WIDTH = 400;
const COMPOSE_SIDEBAR_MIN_WIDTH = 340;
const COMPOSE_SIDEBAR_MAX_WIDTH = 620;
const COMPOSE_RESIZER_WIDTH = 14;
const COMPOSE_GRID_GAP = 24;
const IMAGE_PROCESSING_STEPS = [
  { maxEdge: 1400, quality: 0.82 },
  { maxEdge: 1200, quality: 0.76 },
  { maxEdge: 960, quality: 0.72 }
];

const kanjiRegex = /[\u3400-\u9fff]/;
const japaneseCharRange =
  '\u3005\u3006\u3007\u303b\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9d';
const japaneseCharRegex = new RegExp(`[${japaneseCharRange}]`);
const japaneseEdgeRegex = new RegExp(`^[^${japaneseCharRange}]+|[^${japaneseCharRange}]+$`, 'g');
const japaneseRunRegex = new RegExp(`[${japaneseCharRange}]+`, 'g');
const kanaRegex = /[\u3040-\u309f\u30a0-\u30ff\uff66-\uff9d]/;
const japanesePunctuationRegex = /^[\u3001\u3002\u30fb\u300c\u300d]+$/;
const smallKanaRegex = /[ゃゅょぁぃぅぇぉャュョァィゥェォ]/;
const smallTsuRegex = /[っッ]/;
const monthTokenRegex = /^[0-9\uFF10-\uFF19]+月$/;
const tokenizableCharRange = `${japaneseCharRange}0-9\uFF10-\uFF19`;
const tokenizableRunRegex = new RegExp(`[${tokenizableCharRange}]+`, 'g');
const WORKFLOW_ROLES = new Set(['student', 'teacher']);
const WORKFLOW_STATUSES = new Set(['draft', 'submitted', 'reviewed', 'revision_requested', 'final']);
const WORKFLOW_TRANSITION_ACTIONS = new Set(['submit', 'return_review', 'mark_final']);
const WORKFLOW_EVENT_ACTIONS = new Set(['share_start', 'share_update', 'submit', 'return_review', 'mark_final']);
const WORKSPACE_POLL_INTERVAL_MS = 30000;
const WORKSPACE_FOCUS_REFRESH_THROTTLE_MS = 10000;
const WORKSPACE_SYNC_DELAY_MS = 1200;
function getDefaultDocumentTitle() {
  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return `${month}\u6708${day}\u65e5`;
}
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('ja', { granularity: 'word' })
  : null;
const correctionSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('ja', { granularity: 'word' })
  : null;

const tokenReadingOverrides = new Map([
  ['日本', 'にほん'],
  ['大谷', 'おおたに'],
  ['弘和', 'ひろかず']
]);

const compoundReadingOverrides = new Map([
  ['世界大会', 'せかいたいかい'],
  ['大活躍', 'だいかつやく'],
  ['翔平', 'しょうへい']
]);

const i18n = {
  en: {
    appTitle: 'Japanese Composer',
    appSubtitle: 'Journal workspace with furigana and vocab support',
    editorTitle: 'Composer',
  editorSubtitle: 'Write in English or Japanese — switch to Reading Mode for furigana and kanji details.',
    vocabularyTitle: 'Vocabulary',
    vocabularySubtitle: 'Saved words from all your posts.',
    pageCompose: 'Compose',
    pageVocabulary: 'Vocabulary',
    pageReading: 'Reading',
    pageTutor: 'Tutor',
    vocabPostTitle: 'Source post',
    allVocabEmpty: 'No vocabulary found in saved posts.',
    syntheticTitle: 'Synthetic document',
    syntheticDifficultyLabel: 'Reading difficulty',
    syntheticCategoryLabel: 'Text category',
    reviewModeLabel: 'Review mode',
    reviewModeSynthetic: 'Synthetic document',
    reviewModeFlashcard: 'Flashcard review',
    syntheticSelectLabel: 'Select',
    syntheticGenerate: 'Generate',
    syntheticGenerating: 'Generating synthetic document…',
    syntheticNoSelection: 'Select at least one vocab item to generate.',
    syntheticSelectCount: 'Selected',
    flashcardReviewTitle: 'Flashcard review',
    flashcardReviewSubtitle: 'Type the kana or kanji for this meaning.',
    flashcardStart: 'Start review',
    flashcardExitLabel: 'Exit',
    flashcardDeckLabel: 'Deck Review',
    flashcardMeaningLabel: 'Meaning',
    flashcardAnswerLabel: 'Type kana or kanji',
    flashcardSubmit: 'Check',
    flashcardCorrect: 'Correct!',
    flashcardIncorrect: 'Incorrect.',
    flashcardIncorrectRetry: 'Incorrect. This word will appear again once.',
    flashcardProgressLabel: 'Review progress',
    flashcardCompleted: 'Review complete',
    flashcardCompletedTitle: 'Review complete',
    flashcardCorrectLabel: 'Correct',
    flashcardMissedLabel: 'Missed',
    flashcardScoreLabel: 'Score',
    syntheticResultTitle: 'Generated text',
    syntheticResultEmpty: 'Select vocab items and click Generate to create a synthetic document.',
    syntheticRequestError: 'Failed to generate synthetic document.',
    syntheticInvalidResponse: 'AI returned no synthetic text.',
    syntheticCategoryNews: 'News Article',
    syntheticCategoryFiction: 'Fiction Novel',
    syntheticCategoryTechnical: 'Technical Writing',
    syntheticCategoryPoetry: 'Poetry',
    syntheticCategoryEssay: 'Essay',
    syntheticCategoryDiary: 'Diary',
    editorPlaceholder: 'Write your journal entry here...',
    documentTitleLabel: 'Document title',
    documentTitlePlaceholder: 'Give this entry a title...',
    documentDrawerTitle: 'Saved documents',
    documentDrawerSubtitle: 'Open a saved document',
    documentOwnedSectionTitle: 'Your documents',
    documentSharedSectionTitle: 'Shared with you',
    documentListEmpty: 'No documents yet.',
    documentSharedEmpty: 'No shared documents.',
    documentCreatedLabel: 'Created:',
    documentNew: 'New',
    documentSave: 'Save',
    documentSaved: 'Saved',
    documentDelete: 'Delete',
    documentDeleteConfirm: 'Delete this document? This cannot be undone.',
    documentUntitled: 'Untitled entry',
    imageGalleryTitle: 'Pictures',
    imageGallerySubtitle: 'Drop photos into this document and open them at full size when needed.',
    imageGalleryReadOnlySubtitle: 'Pictures attached to this document.',
    imageGalleryBrowse: 'Browse',
    imageGalleryDropHint: 'Drop images here or click to browse.',
    imageGalleryDropActive: 'Release to add these images.',
    imageGalleryEmpty: 'No pictures yet for this document.',
    imageGalleryProcessing: 'Preparing {count} image(s)…',
    imageGalleryAdded: 'Added {count} image(s).',
    imageGallerySkipped: 'Skipped {count} file(s).',
    imageGalleryLimitReached: 'You can add up to {count} images per document.',
    imageGalleryUnsupported: 'Only image files can be added here.',
    imageGalleryProcessError: 'One or more images could not be processed.',
    imageGalleryRemove: 'Remove image',
    imageGalleryZoom: 'Open image',
    imageGalleryUntitled: 'Untitled image',
    imageLightboxClose: 'Close',
    previewEmpty: 'Switch to edit mode to enable editing',
    vocabTitle: 'Vocabulary',
    vocabSubtitle: 'Saved words from your journal entry.',
    vocabEmpty: 'No vocabulary yet. Hover a kanji and add it here.',
    vocabMeaning: 'Meaning',
    vocabKana: 'Kana',
    vocabKanji: 'Kanji',
    vocabAdd: 'Add',
    vocabDelete: 'Delete',
    vocabEdit: 'Edit',
    vocabSave: 'Save',
    selectionTitle: 'Selection',
    selectionTranslate: 'Translate',
    selectionCopy: 'Copy',
    selectionAsk: 'Ask',
    selectionAskLabel: 'Ask about selected text',
    selectionAskPlaceholder: 'Ask a question about this text...',
    selectionAskSubmit: 'Send',
    selectionAddToVocab: 'Add to vocab',
    selectionAddToVocabLoading: 'Adding to vocab…',
    selectionAddToVocabSuccess: 'Added to vocab.',
    selectionAddToVocabDuplicate: 'Already in vocab.',
    selectionAddToVocabMissing: 'No matching kanji entry found.',
    selectionAddToVocabError: 'Failed to add.',
    selectionCopied: 'Copied',
    selectionLoading: 'Translating…',
    selectionError: 'Translation failed.',
    selectionRomaji: 'Romaji',
    furiganaOn: 'Furigana: On',
    furiganaOff: 'Furigana: Off',
    vocabOn: 'Vocab: On',
    vocabOff: 'Vocab: Off',
    sidebarResizeLabel: 'Resize sidebar',
    sidebarResizeTitle: 'Drag to resize the right sidebar. Double-click to reset.',
    languageToggle: '日本語 UI',
    themeToDark: 'Dark mode',
    themeToLight: 'Light mode',
    modeEdit: 'Mode: Edit',
    modeRead: 'Mode: Reading',
    modeCorrections: 'Mode: Corrections',
    addToVocab: 'Add to vocab',
    clear: 'Clear',
    collapse: 'Collapse',
    expand: 'Expand',
    loading: 'Looking up…',
    missingExact: 'No exact dictionary match found.',
    dictionaryFormLabel: 'Dictionary form',
    closestDictionaryMatchLabel: 'Closest dictionary match',
    proofreadTitle: 'AI Proofreader',
    proofreadSubtitle: 'Send the full entry to OpenAI for JLPT feedback and corrections.',
    proofreadButton: 'Proofread',
    proofreadEmpty: 'No feedback yet. Click Proofread to analyze your entry.',
    proofreadLoading: 'Proofreading…',
    proofreadError: 'Proofreading failed.',
    proofreadMissing: 'Enter some text to proofread.',
    proofreadUpdated: 'Last updated',
    selectionAskLoading: 'Asking…',
    selectionAskError: 'Question failed.',
    selectionAskMissing: 'Enter a question to ask.',
    questionsTitle: 'Questions',
    questionsSubtitle: 'Your Q&A about selected text.',
    questionsEmpty: 'No questions yet. Select text and ask a question.',
    questionsSelectedLabel: 'Selected text',
    questionsQuestionLabel: 'Question',
    questionsAnswerLabel: 'Answer',
    shareTitle: 'Share with Google User',
    shareSubtitle: 'Send this entry to another signed-in user by email.',
    shareUserLabel: 'Google account email',
    shareUserPlaceholder: 'friend@gmail.com',
    shareSend: 'Start shared review',
    shareRequiresAuth: 'Sign in to share with another user.',
    shareMissingEmail: 'Enter a recipient email.',
    shareMissingText: 'Enter some text or add pictures to share.',
    shareSuccess: 'Shared review started.',
    shareError: 'Sharing failed.',
    workflowPanelTitle: 'Shared Review Workflow',
    workflowPanelSubtitle: 'Submit and return this entry without creating renamed copies.',
    workflowRoleLabel: 'Your role',
    workflowPartnerLabel: 'Partner',
    workflowStatusLabel: 'Status',
    workflowUpdatedLabel: 'Last transition',
    workflowHistoryTitle: 'History',
    workflowRoleStudent: 'Student',
    workflowRoleTeacher: 'Teacher',
    workflowStatusDraft: 'Draft',
    workflowStatusSubmitted: 'Submitted',
    workflowStatusReviewed: 'Reviewed',
    workflowStatusRevisionRequested: 'Revision requested',
    workflowStatusFinal: 'Final',
    workflowActionSubmit: 'Submit for review',
    workflowActionUpdateSubmission: 'Update submission',
    workflowActionReturnReview: 'Return to student',
    workflowActionMarkFinal: 'Mark final',
    workflowNoHistory: 'No transitions yet.',
    workflowHintSubmittedStudent: 'Waiting for the teacher to return feedback. You can still update the submission.',
    workflowHintSubmittedTeacher: 'Review in Corrections mode, then return to student.',
    workflowHintRevisionStudent: 'Teacher requested another revision.',
    workflowHintReviewedStudent: 'Teacher returned edits. Revise and submit again or mark final.',
    workflowHintReviewedTeacher: 'Returned to student.',
    workflowHintFinal: 'Review workflow complete.',
    workflowStartError: 'Start shared review first.',
    workflowTransitionError: 'Workflow update failed.',
    workflowTransitionSuccess: 'Workflow updated.',
    workflowEventShared: 'Shared and submitted',
    workflowEventUpdateSubmission: 'Updated submission',
    workflowEventSubmit: 'Submitted for review',
    workflowEventReturnReview: 'Returned review',
    workflowEventMarkFinal: 'Marked final',
    workflowEventTo: 'to',
    workflowActorUnknown: 'User',
    shareUpdateSuccess: 'Submission updated.',
    shareUpdateError: 'Submission update failed.',
    correctionsTitle: 'Tracked Changes',
    correctionsSubtitle: 'Tracked edits from the original text.',
    correctionsEmpty: 'No tracked edits yet.',
    correctionsResetConfirm: 'Making an edit to your post after corrections have been added will clear all tracked corrections. Do you want to continue?',
    authSignIn: 'Sign in with Google',
    authSignOut: 'Sign out',
    authDisabled: 'Google sign-in unavailable.',
    authUserFallback: 'Signed in',
    authSyncLocal: 'Local-only mode.',
    authSyncReady: 'Account sync ready.',
    authSyncing: 'Account sync: Syncing…',
    authSynced: 'Account sync',
    authSyncError: 'Account sync failed.',
    authGateEyebrow: 'Private workspace',
    authGateTitle: 'Sign in with Google to continue',
    authGateMessage: 'Only approved Google accounts can access this application.',
    authGateLoading: 'Checking your session…',
    authGateSessionUnavailable: 'Unable to verify access. Reload and try again.',
    authGateFailed: 'Sign-in failed. Try again.',
    authGateDenied: 'This Google account is not allowed to access the app.',
    authGateUnavailable: 'Google sign-in is not configured on this server.',
    tutorPageTitle: 'Speaking Coach',
    tutorPageSubtitle: 'Purposeful Japanese speaking practice that adapts as you improve.',
    tutorStatusIdle: 'Idle',
    tutorStatusPlanning: 'Planning lesson...',
    tutorStatusConnecting: 'Connecting...',
    tutorStatusListening: 'Listening',
    tutorStatusThinking: 'Tutor is preparing...',
    tutorStatusSpeaking: 'Tutor speaking',
    tutorStatusStopped: 'Session saved',
    tutorStatusError: 'Tutor unavailable.',
    tutorStart: 'Start',
    tutorStop: 'Stop',
    tutorMute: 'Mute',
    tutorUnmute: 'Unmute',
    tutorHandoff: 'Tutor\'s turn',
    tutorHandoffPending: 'Handing over...',
    tutorHandoffHint: 'Finished speaking? Ask the tutor to respond now.',
    tutorHandoffError: 'Could not confirm the handover. Try Tutor\'s turn again, or restart the session if the connection has closed.',
    tutorVoice: 'Voice',
    tutorSpeechRate: 'Rate of speech',
    tutorTranscriptionLanguage: 'Transcription language',
    tutorTranscriptionJapanese: 'Japanese',
    tutorTranscriptionEnglish: 'English',
    tutorVocabularyLevel: 'Vocabulary baseline',
    tutorPreparing: 'Tutor is preparing...',
    tutorResponseInterrupted: 'Response interrupted.',
    tutorResponseIncomplete: 'Response was cut short.',
    tutorLessonTitle: 'Mission outline',
    tutorLessonSubtitle: 'Current activity sequence',
    tutorTopicLabel: 'Practice topic',
    tutorTopicPlaceholder: 'Optional topic: restaurant ordering, weekend plans, te-form',
    tutorLessonGenerate: 'Update mission',
    tutorLessonGenerating: 'Updating...',
    tutorLessonEmpty: 'Enter a topic or start an open conversation.',
    tutorTranscriptTitle: 'Live transcript',
    tutorTranscriptEmpty: 'Start a tutor session to see speech transcribed here.',
    tutorTranslateEnglish: 'Translate to English',
    tutorHideTranslation: 'Hide English',
    tutorTranslationLoading: 'Translating...',
    tutorTranslationError: 'Translation unavailable.',
    tutorFeedbackTitle: 'One thing to repair',
    tutorFeedbackEmpty: 'Gentle corrections will appear after your speaking turns.',
    tutorProfileTitle: 'Speaking profile',
    tutorProfileLevel: 'Level',
    tutorProfileConfidence: 'Confidence',
    tutorProfileFocus: 'Focus',
    tutorProfileEmpty: 'Your speaking profile will build as you practice.',
    tutorLogTitle: 'Speaking sessions',
    tutorLogSubtitle: 'Review and manage saved conversations.',
    tutorLogEmpty: 'No tutor sessions yet.',
    tutorSessionsLoading: 'Loading speaking sessions...',
    tutorSessionsError: 'Speaking sessions could not be loaded.',
    tutorDeleteSession: 'Delete session',
    tutorDeletingSession: 'Deleting...',
    tutorDeleteSessionConfirm: 'Delete the speaking session "{title}" and its saved audio? This cannot be undone.',
    tutorClearLogs: 'Delete tutor data',
    tutorClearLogsConfirm: 'Delete all tutor sessions, saved audio, speaking progress, and review history? This cannot be undone.',
    tutorAudioUnsupported: 'Audio clip saving is unavailable in this browser.',
    tutorMicMissing: 'Microphone access is required for live tutoring.',
    tutorTokenError: 'Could not start realtime tutor session.',
    tutorLessonError: 'Lesson planning failed.',
    tutorFeedbackError: 'Feedback failed.',
    tutorSummaryError: 'Session summary failed.',
    tutorSessionSummary: 'Session summary',
    tutorReplayAudio: 'Play audio',
    tutorUserLabel: 'You',
    tutorAssistantLabel: 'Tutor'
  },
  ja: {
    appTitle: '日本語コンポーザー',
    appSubtitle: 'ふりがな・語彙リスト付きの作文ワークスペース',
    editorTitle: '作文',
    editorSubtitle: '英語でも日本語でも入力できます。読むモードでふりがなと漢字情報を表示。',
    vocabularyTitle: '語彙',
    vocabularySubtitle: '全投稿の保存済み語彙を表示します。',
    pageCompose: '作文',
    pageVocabulary: '語彙',
    pageReading: '読解',
    pageTutor: '会話練習',
    vocabPostTitle: '投稿元',
    allVocabEmpty: '保存済み投稿に語彙がありません。',
    syntheticTitle: '合成作文',
    syntheticDifficultyLabel: '難易度',
    syntheticCategoryLabel: 'カテゴリ',
    reviewModeLabel: '復習モード',
    reviewModeSynthetic: '合成作文',
    reviewModeFlashcard: 'フラッシュカード復習',
    syntheticSelectLabel: '選択',
    syntheticGenerate: '生成',
    syntheticGenerating: '合成作文を生成中…',
    syntheticNoSelection: '語彙を1つ以上選択してください。',
    syntheticSelectCount: '選択数',
    flashcardReviewTitle: 'フラッシュカード復習',
    flashcardReviewSubtitle: '英語の意味を読んで、かなまたは漢字を入力してください。',
    flashcardStart: '復習開始',
    flashcardExitLabel: '終了',
    flashcardDeckLabel: 'デッキ復習',
    flashcardMeaningLabel: '意味',
    flashcardAnswerLabel: 'かな/漢字を入力',
    flashcardSubmit: 'チェック',
    flashcardCorrect: '正解！',
    flashcardIncorrect: '不正解。',
    flashcardIncorrectRetry: '不正解です。あとで再出題します。',
    flashcardProgressLabel: '進捗',
    flashcardCompleted: '復習完了',
    flashcardCompletedTitle: '復習結果',
    flashcardCorrectLabel: '正解',
    flashcardMissedLabel: '未クリア',
    flashcardScoreLabel: 'スコア',
    syntheticResultTitle: '生成結果',
    syntheticResultEmpty: '語彙を選択して生成を押すと結果が表示されます。',
    syntheticRequestError: '合成作文の生成に失敗しました。',
    syntheticInvalidResponse: 'AIから本文を受け取れませんでした。',
    syntheticCategoryNews: 'ニュース記事',
    syntheticCategoryFiction: '小説',
    syntheticCategoryTechnical: '解説記事',
    syntheticCategoryPoetry: '詩',
    syntheticCategoryEssay: '小論文',
    syntheticCategoryDiary: '日記',
    editorPlaceholder: 'ここに日記を書いてください…',
    documentTitleLabel: 'タイトル',
    documentTitlePlaceholder: 'この作文のタイトルを入力…',
    documentDrawerTitle: '保存した作文',
    documentDrawerSubtitle: '保存した作文を開く',
    documentOwnedSectionTitle: '自分の作文',
    documentSharedSectionTitle: '共有された作文',
    documentListEmpty: 'まだ作文がありません。',
    documentSharedEmpty: '共有された作文はありません。',
    documentCreatedLabel: '作成日:',
    documentNew: '新規',
    documentSave: '保存',
    documentSaved: '保存済み',
    documentDelete: '削除',
    documentDeleteConfirm: 'この作文を削除しますか？元に戻せません。',
    documentUntitled: '無題',
    imageGalleryTitle: '画像',
    imageGallerySubtitle: 'この作文に画像を追加して、必要なときに拡大表示できます。',
    imageGalleryReadOnlySubtitle: 'この作文に添付された画像です。',
    imageGalleryBrowse: '参照',
    imageGalleryDropHint: 'ここに画像をドロップ、またはクリックして追加します。',
    imageGalleryDropActive: 'ドロップして画像を追加します。',
    imageGalleryEmpty: 'この作文にはまだ画像がありません。',
    imageGalleryProcessing: '{count}件の画像を準備中…',
    imageGalleryAdded: '{count}件の画像を追加しました。',
    imageGallerySkipped: '{count}件のファイルをスキップしました。',
    imageGalleryLimitReached: '1つの作文に追加できる画像は{count}件までです。',
    imageGalleryUnsupported: '画像ファイルのみ追加できます。',
    imageGalleryProcessError: '一部の画像を処理できませんでした。',
    imageGalleryRemove: '画像を削除',
    imageGalleryZoom: '画像を開く',
    imageGalleryUntitled: '無題の画像',
    imageLightboxClose: '閉じる',
    previewEmpty: '入力するとここに表示されます。',
    vocabTitle: '語彙リスト',
    vocabSubtitle: '日記から保存した単語を表示します。',
    vocabEmpty: 'まだ語彙がありません。漢字から追加しましょう。',
    vocabMeaning: '意味',
    vocabKana: 'かな',
    vocabKanji: '漢字',
    vocabAdd: '追加',
    vocabDelete: '削除',
    vocabEdit: '編集',
    vocabSave: '保存',
    selectionTitle: '選択',
    selectionTranslate: '翻訳',
    selectionCopy: 'コピー',
    selectionAsk: '質問',
    selectionAskLabel: '選択テキストについて質問',
    selectionAskPlaceholder: '選択したテキストについて質問…',
    selectionAskSubmit: '送信',
    selectionAddToVocab: '語彙に追加',
    selectionAddToVocabLoading: '語彙に追加中…',
    selectionAddToVocabSuccess: '語彙に追加しました。',
    selectionAddToVocabDuplicate: '既に語彙に追加済みです。',
    selectionAddToVocabMissing: '該当する漢字語が見つかりません。',
    selectionAddToVocabError: '追加に失敗しました。',
    selectionCopied: 'コピーしました',
    selectionLoading: '翻訳中…',
    selectionError: '翻訳に失敗しました。',
    selectionRomaji: 'ローマ字',
    furiganaOn: 'ふりがな: あり',
    furiganaOff: 'ふりがな: なし',
    vocabOn: '語彙: 表示',
    vocabOff: '語彙: 非表示',
    sidebarResizeLabel: 'サイドバーの幅を変更',
    sidebarResizeTitle: 'ドラッグして右側のサイドバー幅を変更。ダブルクリックで初期幅に戻します。',
    languageToggle: 'English UI',
    themeToDark: 'ダークモード',
    themeToLight: 'ライトモード',
    modeEdit: 'モード: 編集',
    modeRead: 'モード: 閲覧',
    modeCorrections: 'モード: 添削',
    addToVocab: '語彙に追加',
    clear: 'クリア',
    collapse: '折りたたむ',
    expand: '展開',
    loading: '検索中…',
    missingExact: '一致する辞書項目が見つかりません。',
    dictionaryFormLabel: '辞書形',
    closestDictionaryMatchLabel: '最も近い辞書項目',
    proofreadTitle: '添削フィードバック',
    proofreadSubtitle: '全文をOpenAIに送ってJLPT判定と添削を受けます。',
    proofreadButton: '添削する',
    proofreadEmpty: 'まだフィードバックがありません。添削するをクリックしてください。',
    proofreadLoading: '添削中…',
    proofreadError: '添削に失敗しました。',
    proofreadMissing: 'まずテキストを入力してください。',
    proofreadUpdated: '更新',
    selectionAskLoading: '質問中…',
    selectionAskError: '質問に失敗しました。',
    selectionAskMissing: '質問を入力してください。',
    questionsTitle: '質問',
    questionsSubtitle: '選択テキストに関するQ&A。',
    questionsEmpty: 'まだ質問がありません。テキストを選択して質問してください。',
    questionsSelectedLabel: '選択テキスト',
    questionsQuestionLabel: '質問',
    questionsAnswerLabel: '回答',
    shareTitle: 'Googleユーザー共有',
    shareSubtitle: 'ログイン済みのユーザーにメールでこの作文を共有します。',
    shareUserLabel: 'Googleアカウントのメール',
    shareUserPlaceholder: 'friend@gmail.com',
    shareSend: '添削ワークフロー開始',
    shareRequiresAuth: '共有するにはログインしてください。',
    shareMissingEmail: '共有先メールを入力してください。',
    shareMissingText: '共有するテキストを入力するか、画像を追加してください。',
    shareSuccess: 'ワークフローを開始しました。',
    shareError: '共有に失敗しました。',
    workflowPanelTitle: '共有添削ワークフロー',
    workflowPanelSubtitle: '名前を変えたコピーを作らずに提出と返却を行います。',
    workflowRoleLabel: 'あなたの役割',
    workflowPartnerLabel: '相手',
    workflowStatusLabel: 'ステータス',
    workflowUpdatedLabel: '最終遷移',
    workflowHistoryTitle: '履歴',
    workflowRoleStudent: '学習者',
    workflowRoleTeacher: '先生',
    workflowStatusDraft: '下書き',
    workflowStatusSubmitted: '提出済み',
    workflowStatusReviewed: '返却済み',
    workflowStatusRevisionRequested: '再提出依頼',
    workflowStatusFinal: '完了',
    workflowActionSubmit: '添削を依頼',
    workflowActionUpdateSubmission: '提出内容を更新',
    workflowActionReturnReview: '学習者へ返却',
    workflowActionMarkFinal: '完了にする',
    workflowNoHistory: 'まだ遷移履歴がありません。',
    workflowHintSubmittedStudent: '先生の返却を待っています。返却前でも提出内容を更新できます。',
    workflowHintSubmittedTeacher: '添削モードで編集して返却してください。',
    workflowHintRevisionStudent: '先生から再提出依頼があります。',
    workflowHintReviewedStudent: '先生が返却しました。修正して再提出するか完了にしてください。',
    workflowHintReviewedTeacher: '学習者へ返却済みです。',
    workflowHintFinal: 'ワークフローは完了しました。',
    workflowStartError: '先に共有ワークフローを開始してください。',
    workflowTransitionError: 'ワークフロー更新に失敗しました。',
    workflowTransitionSuccess: 'ワークフローを更新しました。',
    workflowEventShared: '共有して提出',
    workflowEventUpdateSubmission: '提出内容を更新',
    workflowEventSubmit: '添削依頼',
    workflowEventReturnReview: '返却',
    workflowEventMarkFinal: '完了',
    workflowEventTo: 'へ',
    workflowActorUnknown: 'ユーザー',
    shareUpdateSuccess: '提出内容を更新しました。',
    shareUpdateError: '提出内容の更新に失敗しました。',
    correctionsTitle: '添削履歴',
    correctionsSubtitle: '元の文章からの変更点を表示します。',
    correctionsEmpty: 'まだ変更はありません。',
    correctionsResetConfirm: '添削履歴がある状態で投稿を編集すると、履歴はすべて消去されます。続けますか？',
    authSignIn: 'Googleでログイン',
    authSignOut: 'ログアウト',
    authDisabled: 'Googleログインは利用できません。',
    authUserFallback: 'ログイン中',
    authSyncLocal: 'ローカル保存モードです。',
    authSyncReady: 'アカウント同期の準備完了。',
    authSyncing: 'アカウント同期中…',
    authSynced: 'アカウント同期',
    authSyncError: 'アカウント同期に失敗しました。',
    authGateEyebrow: '限定ワークスペース',
    authGateTitle: '続行するにはGoogleでログインしてください',
    authGateMessage: '許可されたGoogleアカウントのみこのアプリを利用できます。',
    authGateLoading: 'セッションを確認中…',
    authGateSessionUnavailable: 'アクセス確認に失敗しました。再読み込みしてもう一度お試しください。',
    authGateFailed: 'ログインに失敗しました。もう一度お試しください。',
    authGateDenied: 'このGoogleアカウントにはアクセス権がありません。',
    authGateUnavailable: 'このサーバーではGoogleログインが設定されていません。',
    tutorPageTitle: '会話コーチ',
    tutorPageSubtitle: '上達に合わせて変化する、目的のある日本語会話練習。',
    tutorStatusIdle: '待機中',
    tutorStatusPlanning: 'レッスン作成中…',
    tutorStatusConnecting: '接続中…',
    tutorStatusListening: '聞き取り中',
    tutorStatusThinking: 'チューターが考えています…',
    tutorStatusSpeaking: 'チューターが話しています',
    tutorStatusStopped: 'セッションを保存しました',
    tutorStatusError: 'チューターを利用できません。',
    tutorStart: '開始',
    tutorStop: '停止',
    tutorMute: 'ミュート',
    tutorUnmute: 'ミュート解除',
    tutorHandoff: 'チューターの番',
    tutorHandoffPending: '交代中…',
    tutorHandoffHint: '話し終わったら、チューターに返事をしてもらいます。',
    tutorHandoffError: '交代を確認できませんでした。もう一度「チューターの番」を押すか、接続が切れている場合はセッションを再開してください。',
    tutorVoice: '声',
    tutorSpeechRate: '話す速さ',
    tutorTranscriptionLanguage: '文字起こし言語',
    tutorTranscriptionJapanese: '日本語',
    tutorTranscriptionEnglish: '英語',
    tutorVocabularyLevel: '語彙レベル',
    tutorPreparing: 'チューターが考えています…',
    tutorResponseInterrupted: '応答が中断されました。',
    tutorResponseIncomplete: '応答が途中で止まりました。',
    tutorLessonTitle: 'ミッション内容',
    tutorLessonSubtitle: '現在の練習ステップ',
    tutorTopicLabel: '練習トピック',
    tutorTopicPlaceholder: '任意: レストラン注文、週末の予定、て形',
    tutorLessonGenerate: '更新',
    tutorLessonGenerating: '更新中…',
    tutorLessonEmpty: 'トピックを入力するか、自由会話を開始してください。',
    tutorTranscriptTitle: 'ライブ文字起こし',
    tutorTranscriptEmpty: '音声チューターを開始すると、ここに文字起こしが表示されます。',
    tutorTranslateEnglish: '英語に翻訳',
    tutorHideTranslation: '英訳を隠す',
    tutorTranslationLoading: '翻訳中…',
    tutorTranslationError: '翻訳できませんでした。',
    tutorFeedbackTitle: '直して再挑戦',
    tutorFeedbackEmpty: '発話のあとにやさしい添削が表示されます。',
    tutorProfileTitle: '会話プロフィール',
    tutorProfileLevel: 'レベル',
    tutorProfileConfidence: '信頼度',
    tutorProfileFocus: '重点',
    tutorProfileEmpty: '練習を重ねると会話プロフィールが作られます。',
    tutorLogTitle: '会話セッション',
    tutorLogSubtitle: '保存された会話を確認・管理できます。',
    tutorLogEmpty: 'チューターセッションはまだありません。',
    tutorSessionsLoading: '会話セッションを読み込んでいます…',
    tutorSessionsError: '会話セッションを読み込めませんでした。',
    tutorDeleteSession: 'セッションを削除',
    tutorDeletingSession: '削除中…',
    tutorDeleteSessionConfirm: '会話セッション「{title}」と保存音声を削除しますか？この操作は取り消せません。',
    tutorClearLogs: 'チューターデータ削除',
    tutorClearLogsConfirm: '会話履歴、保存音声、会話レベル、復習履歴をすべて削除しますか？この操作は取り消せません。',
    tutorAudioUnsupported: 'このブラウザでは音声クリップを保存できません。',
    tutorMicMissing: '音声チューターにはマイクアクセスが必要です。',
    tutorTokenError: 'リアルタイムチューターを開始できませんでした。',
    tutorLessonError: 'レッスンプラン作成に失敗しました。',
    tutorFeedbackError: 'フィードバックに失敗しました。',
    tutorSummaryError: 'セッション要約に失敗しました。',
    tutorSessionSummary: 'セッション要約',
    tutorReplayAudio: '音声再生',
    tutorUserLabel: 'あなた',
    tutorAssistantLabel: 'チューター'
  }
};

const THEMES = new Set(['light', 'dark']);

function normalizeTheme(value) {
  return THEMES.has(value) ? value : '';
}

function getSystemThemePreference() {
  if (typeof matchMedia !== 'function') {
    return 'light';
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function resolveInitialTheme() {
  return normalizeTheme(safeStorageGet(STORAGE_KEYS.theme)) || getSystemThemePreference();
}

const state = {
  documentId: '',
  title: '',
  documents: [],
  text: '',
  images: [],
  showFurigana: true,
  showVocab: true,
  activePage: 'compose',
  language: 'en',
  theme: resolveInitialTheme(),
  mode: 'edit',
  sidebarWidth: COMPOSE_SIDEBAR_DEFAULT_WIDTH,
  vocab: [],
  questions: [],
  correctionsBaseText: '',
  workflow: null
};

const SYNTHETIC_DIFFICULTIES = ['N5', 'N4', 'N3', 'N2', 'N1'];
const SYNTHETIC_CATEGORIES = [
  { value: 'News Article', copyKey: 'syntheticCategoryNews' },
  { value: 'Fiction Novel', copyKey: 'syntheticCategoryFiction' },
  { value: 'Technical Writing', copyKey: 'syntheticCategoryTechnical' },
  { value: 'Poetry', copyKey: 'syntheticCategoryPoetry' },
  { value: 'Essay', copyKey: 'syntheticCategoryEssay' },
  { value: 'Diary', copyKey: 'syntheticCategoryDiary' }
];
const FLASHCARD_MODES = {
  synthetic: 'synthetic',
  flashcard: 'flashcard'
};

const syntheticDocumentState = {
  difficulty: SYNTHETIC_DIFFICULTIES[0],
  category: SYNTHETIC_CATEGORIES[0].value,
  selectedVocabularyIds: new Set(),
  status: 'idle',
  text: '',
  error: ''
};

const flashcardReviewState = {
  mode: FLASHCARD_MODES.synthetic,
  phase: 'idle',
  selectedCount: 0,
  deck: [],
  currentCard: null,
  correct: [],
  missed: [],
  feedbackMessage: '',
  feedbackType: '',
  inputLocked: false
};

const proofreadState = {
  status: 'idle',
  content: '',
  error: '',
  updatedAt: null
};

const shareState = {
  sending: false,
  message: '',
  error: '',
  lastSharedAt: null
};

const imageGalleryState = {
  dragActive: false,
  status: 'idle',
  message: '',
  activeImageId: ''
};

const authState = {
  enabled: false,
  required: false,
  loading: true,
  authenticated: false,
  user: null,
  syncing: false,
  syncError: '',
  lastSyncedAt: null,
  notice: ''
};

const tutorState = {
  voiceModel: TUTOR_LIVE_MODEL,
  liveTranscript: null,
  liveStarted: false,
  liveClosing: false,
  liveLastAudioAt: 0,
  status: 'idle',
  error: '',
  topic: '',
  lessonPlan: null,
  sessions: [],
  profile: normalizeTutorProfile({}),
  audioClips: [],
  currentSession: null,
  peerConnection: null,
  dataChannel: null,
  micStream: null,
  remoteStream: null,
  muted: false,
  audioSupported: typeof MediaRecorder !== 'undefined',
  activeRecorders: new Map(),
  remoteAnalyser: null,
  remoteAudioLevel: 0,
  renderAudioFrame: null,
  assistantTurnIdsByResponseId: new Map(),
  assistantTurnIdsByItemId: new Map(),
  recoveredToolOnlyResponseIds: new Set(),
  activeAssistantTurnId: '',
  activeAssistantResponseId: '',
  activeUserTurnId: '',
  responseWatchdogTimer: null,
  waitingForTutorResponse: false,
  ignoredUserTranscriptionItemIds: new Set(),
  tutorAudioOutputActive: false,
  userSpeechWindows: new Map(),
  transcriptShouldAutoScroll: true,
  speechRate: TUTOR_SPEECH_RATE_LIMITS.default,
  pendingSpeechRate: null,
  voice: 'marin',
  voicePreferenceExplicit: false,
  avatarId: 'pikachu',
  avatarMotion: 'auto',
  transcriptionLanguage: 'auto',
  vocabularyLevel: 'N5',
  mission: null,
  speakingProfile: normalizeSpeakingProfile({}),
  progress: null,
  dueReviews: [],
  blueprint: null,
  activityState: null,
  latestAssessment: null,
  outcome: null,
  mode: 'guided',
  durationMinutes: 12,
  externalSpeechConsent: false,
  diagnosticRecommended: true,
  directorStatus: 'idle',
  sidebandConnected: false,
  v2Sessions: [],
  sessionHistoryLoading: false,
  sessionHistoryError: '',
  deletingSessionIds: new Set(),
  transcriptTranslations: new Map(),
  v2SessionId: '',
  v2PollTimer: null,
  v2PollInFlight: false,
  activeView: 'practice',
  transport: null,
  syncing: false,
  syncError: ''
};

const lookupCache = new Map();
const lookupCooldownCache = new Map();
const pendingLookups = new Map();
const lookupQueue = [];
const queuedLookups = new Set();
const translationCache = new Map();
let activeLookupCount = 0;
let lookupQueueTimer = null;
let lastLookupStartAt = 0;
let previewLookupObserver = null;
let previewLookupFallbackBudget = 0;
let selectionTranslationController = null;
let tutorFuriganaInitPending = false;
let tutorFuriganaUnavailable = false;
let lastWorkspaceRefreshRequestAt = 0;
function logDictionaryDebug(stage, details = {}) {
  if (typeof console === 'undefined' || typeof console.debug !== 'function') {
    return;
  }
  const payload = typeof details === 'object' && details !== null
    ? details
    : { value: details };
  console.debug(`[dictionary] ${stage}`, payload);
}
let pendingRender = false;
let pendingCorrectionsRender = false;
let pendingCorrectionResetOnInput = false;
let vocabSaveQueue = Promise.resolve();
let editingVocabIndex = null;
let workspaceSyncTimer = null;
let workspaceSyncPending = null;
let workspaceSyncInFlight = false;
let workspaceRefreshTimer = null;
let workspaceRefreshInFlight = false;
let workspaceHydrating = false;
let localStateLoaded = false;
let workspaceDeletedDocumentIds = new Set();
let flashcardAdvanceTimer = null;
const composeSidebarResizeState = {
  active: false,
  pointerId: null,
  startX: 0,
  startWidth: COMPOSE_SIDEBAR_DEFAULT_WIDTH
};

function enqueueVocabApiTask(task) {
  vocabSaveQueue = vocabSaveQueue
    .then(() => task())
    .catch(() => {});
}
let kuromojiTokenizer = null;
let kuromojiInitPromise = null;
let kuromojiScriptPromise = null;

const app = document.querySelector('#app');
const themeRoot = document.querySelector('.radix-themes');
const composerInput = document.querySelector('#composer-input');
const documentTitleInput = document.querySelector('#document-title');
const documentTitleLabel = document.querySelector('#document-title-label');
const documentsDrawer = document.querySelector('#documents-drawer');
const documentsDrawerBody = document.querySelector('#documents-drawer-body');
const documentsDrawerTitle = document.querySelector('#documents-drawer-title');
const documentsDrawerSubtitle = document.querySelector('#documents-drawer-subtitle');
const documentsDrawerToggle = document.querySelector('#documents-drawer-toggle');
const documentsList = document.querySelector('#document-list');
const documentSave = document.querySelector('#document-save');
const documentNew = document.querySelector('#document-new');
const preview = document.querySelector('#preview');
const imageGalleryTitle = document.querySelector('#image-gallery-title');
const imageGallerySubtitle = document.querySelector('#image-gallery-subtitle');
const imageGalleryBrowse = document.querySelector('#image-gallery-browse');
const imageGalleryInput = document.querySelector('#image-gallery-input');
const imageDropzone = document.querySelector('#image-dropzone');
const imageDropzoneCopy = document.querySelector('#image-dropzone-copy');
const imageDropzoneStatus = document.querySelector('#image-dropzone-status');
const imageGalleryGrid = document.querySelector('#image-gallery-grid');
const correctionsPanel = document.querySelector('#corrections-panel');
const correctionsTitle = document.querySelector('#corrections-title');
const correctionsSubtitle = document.querySelector('#corrections-subtitle');
const correctionsList = document.querySelector('#corrections-list');
const vocabPanel = document.querySelector('#vocab-panel');
const vocabBody = document.querySelector('#vocab-body');
const vocabCollapse = document.querySelector('#vocab-collapse');
const vocabList = document.querySelector('#vocab-list');
const questionsPanel = document.querySelector('#questions-panel');
const questionsBody = document.querySelector('#questions-body');
const questionsCollapse = document.querySelector('#questions-collapse');
const questionsTitle = document.querySelector('#questions-title');
const questionsSubtitle = document.querySelector('#questions-subtitle');
const questionsList = document.querySelector('#questions-list');
const sharePanel = document.querySelector('#share-panel');
const shareBody = document.querySelector('#share-body');
const shareCollapse = document.querySelector('#share-collapse');
const shareTitle = document.querySelector('#share-title');
const shareSubtitle = document.querySelector('#share-subtitle');
const shareForm = document.querySelector('#share-form');
const shareUserLabel = document.querySelector('#share-user-label');
const shareUserEmailInput = document.querySelector('#share-user-email');
const shareSend = document.querySelector('#share-send');
const workflowCard = document.querySelector('#workflow-card');
const workflowRoleLabel = document.querySelector('#workflow-role-label');
const workflowRoleValue = document.querySelector('#workflow-role-value');
const workflowPartnerLabel = document.querySelector('#workflow-partner-label');
const workflowPartnerValue = document.querySelector('#workflow-partner-value');
const workflowStatusLabel = document.querySelector('#workflow-status-label');
const workflowStatusValue = document.querySelector('#workflow-status-value');
const workflowUpdatedLabel = document.querySelector('#workflow-updated-label');
const workflowUpdatedValue = document.querySelector('#workflow-updated-value');
const workflowActions = document.querySelector('#workflow-actions');
const workflowHistoryTitle = document.querySelector('#workflow-history-title');
const workflowHistoryList = document.querySelector('#workflow-history-list');
const shareStatus = document.querySelector('#share-status');
const languageToggle = document.querySelector('#language-toggle');
const themeToggle = document.querySelector('#theme-toggle');
const modeToggle = document.querySelector('#mode-toggle');
const furiganaToggle = document.querySelector('#furigana-toggle');
const vocabToggle = document.querySelector('#vocab-toggle');
const clearVocab = document.querySelector('#clear-vocab');
const authGoogle = document.querySelector('#auth-google');
const authLogout = document.querySelector('#auth-logout');
const authUser = document.querySelector('#auth-user');
const authAvatar = document.querySelector('#auth-avatar');
const authName = document.querySelector('#auth-name');
const authSyncStatus = document.querySelector('#auth-sync-status');
const authGate = document.querySelector('#auth-gate');
const authGateEyebrow = document.querySelector('#auth-gate-eyebrow');
const authGateTitle = document.querySelector('#auth-gate-title');
const authGateMessage = document.querySelector('#auth-gate-message');
const authGateGoogle = document.querySelector('#auth-gate-google');
const authGateStatus = document.querySelector('#auth-gate-status');
const proofreadTitle = document.querySelector('#proofread-title');
const proofreadSubtitle = document.querySelector('#proofread-subtitle');
const proofreadButton = document.querySelector('#proofread-button');
const proofreadMeta = document.querySelector('#proofread-meta');
const proofreadResult = document.querySelector('#proofread-result');
const composePage = document.querySelector('#compose-page');
const composeResizer = document.querySelector('#compose-resizer');
const vocabularyPage = document.querySelector('#vocabulary-page');
const tutorPage = document.querySelector('#tutor-page');
const pageNavCompose = document.querySelector('#page-nav-compose');
const pageNavVocabulary = document.querySelector('#page-nav-vocabulary');
const pageNavTutor = document.querySelector('#page-nav-tutor');
const allVocabList = document.querySelector('#all-vocab-list');
const allVocabTitle = document.querySelector('#vocabulary-page-title');
const allVocabSubtitle = document.querySelector('#vocabulary-page-subtitle');
const syntheticDifficultySelect = document.querySelector('#synthetic-difficulty');
const syntheticCategorySelect = document.querySelector('#synthetic-category');
const vocabReviewModeSelect = document.querySelector('#vocab-review-mode');
const vocabReviewModeLabel = document.querySelector('#vocab-review-mode-label');
const syntheticDifficultyField = document.querySelector('#synthetic-difficulty-field');
const syntheticCategoryField = document.querySelector('#synthetic-category-field');
const syntheticDifficultyLabel = document.querySelector('#synthetic-difficulty-label');
const syntheticCategoryLabel = document.querySelector('#synthetic-category-label');
const syntheticGenerateButton = document.querySelector('#synthetic-generate');
const syntheticStatus = document.querySelector('#synthetic-status');
const syntheticResultTitle = document.querySelector('#synthetic-result-title');
const syntheticResult = document.querySelector('#synthetic-result');
const tutorPageTitle = document.querySelector('#tutor-page-title');
const tutorPageSubtitle = document.querySelector('#tutor-page-subtitle');
const tutorStatus = document.querySelector('#tutor-status');
const tutorAvatar = document.querySelector('#tutor-avatar');
const tutorStage = document.querySelector('#tutor-stage');
const tutorStageActivity = document.querySelector('#tutor-stage-activity');
const tutorStageActivityLabel = document.querySelector('#tutor-stage-activity-label');
const tutorStart = document.querySelector('#tutor-start');
const tutorStop = document.querySelector('#tutor-stop');
const tutorMute = document.querySelector('#tutor-mute');
const tutorHandoff = document.querySelector('#tutor-handoff');
const tutorVoiceSelect = document.querySelector('#tutor-voice');
const tutorVoiceLabel = document.querySelector('#tutor-voice-label');
const tutorSpeechRateInput = document.querySelector('#tutor-speech-rate');
const tutorSpeechRateLabel = document.querySelector('#tutor-rate-label');
const tutorSpeechRateValue = document.querySelector('#tutor-rate-value');
const tutorTranscriptionLanguageSelect = document.querySelector('#tutor-transcription-language');
const tutorTranscriptionLanguageLabel = document.querySelector('#tutor-transcription-language-label');
const tutorVocabularyLevelSelect = document.querySelector('#tutor-vocab-level');
const tutorVocabularyLevelLabel = document.querySelector('#tutor-vocab-level-label');
const tutorRemoteAudio = document.querySelector('#tutor-remote-audio');
const tutorAudioStatus = document.querySelector('#tutor-audio-status');
const tutorLessonTitle = document.querySelector('#tutor-lesson-title');
const tutorLessonSubtitle = document.querySelector('#tutor-lesson-subtitle');
const tutorTopicLabel = document.querySelector('#tutor-topic-label');
const tutorTopicInput = document.querySelector('#tutor-topic-input');
const tutorTopicChips = document.querySelector('#tutor-topic-chips');
const tutorLessonGenerate = document.querySelector('#tutor-lesson-generate');
const tutorLessonPlan = document.querySelector('#tutor-lesson-plan');
const tutorTranscriptTitle = document.querySelector('#tutor-transcript-title');
const tutorTranscript = document.querySelector('#tutor-transcript');
const tutorFeedbackTitle = document.querySelector('#tutor-feedback-title');
const tutorFeedbackList = document.querySelector('#tutor-feedback-list');
const tutorProfileTitle = document.querySelector('#tutor-profile-title');
const tutorProfile = document.querySelector('#tutor-profile');
const tutorLogTitle = document.querySelector('#tutor-log-title');
const tutorLogSubtitle = document.querySelector('#tutor-log-subtitle');
const tutorLogList = document.querySelector('#tutor-log-list');
const tutorClearLogs = document.querySelector('#tutor-clear-logs');
const tutorMissionTitle = document.querySelector('#tutor-mission-title');
const tutorMissionObjective = document.querySelector('#tutor-mission-objective');
const tutorMissionMeta = document.querySelector('#tutor-mission-meta');
const tutorModeSelector = document.querySelector('#tutor-mode-selector');
const tutorDiagnostic = document.querySelector('#tutor-diagnostic');
const tutorBenchmark = document.querySelector('#tutor-benchmark');
const tutorPracticeView = document.querySelector('#tutor-practice-view');
const tutorProgressView = document.querySelector('#tutor-progress-view');
const tutorViewPractice = document.querySelector('#tutor-view-practice');
const tutorViewProgress = document.querySelector('#tutor-view-progress');
const tutorViewSessions = document.querySelector('#tutor-view-sessions');
const tutorSessionsView = document.querySelector('#tutor-sessions-view');
const tutorCurrentPhase = document.querySelector('#tutor-current-phase');
const tutorCurrentGoal = document.querySelector('#tutor-current-goal');
const tutorActivityProgress = document.querySelector('#tutor-activity-progress');
const tutorRepeat = document.querySelector('#tutor-repeat');
const tutorSlower = document.querySelector('#tutor-slower');
const tutorHint = document.querySelector('#tutor-hint');
const tutorExplain = document.querySelector('#tutor-explain');
const tutorTryAgain = document.querySelector('#tutor-try-again');
const tutorActiveCorrection = document.querySelector('#tutor-active-correction');
const tutorDurationSelect = document.querySelector('#tutor-duration');
const tutorExternalSpeechConsent = document.querySelector('#tutor-external-speech-consent');
const tutorDueReviews = document.querySelector('#tutor-due-reviews');
const tutorSessionReview = document.querySelector('#tutor-session-review');
const tutorProgressLevels = document.querySelector('#tutor-progress-levels');
const tutorProgressDimensions = document.querySelector('#tutor-progress-dimensions');
const tutorProgressSkills = document.querySelector('#tutor-progress-skills');
const tutorProgressSessions = document.querySelector('#tutor-progress-sessions');
const tutorTurnCount = document.querySelector('#tutor-turn-count');
const flashcardReview = document.querySelector('#flashcard-review');
const flashcardReviewTitle = document.querySelector('#flashcard-review-title');
const flashcardReviewSubtitle = document.querySelector('#flashcard-review-subtitle');
const flashcardExit = document.querySelector('#flashcard-exit');
const flashcardStart = document.querySelector('#flashcard-start');
const flashcardCard = document.querySelector('#flashcard-card');
const flashcardProgress = document.querySelector('#flashcard-progress');
const flashcardDeckChip = document.querySelector('#flashcard-chip');
const flashcardPromptLabel = document.querySelector('#flashcard-prompt-label');
const flashcardPrompt = document.querySelector('#flashcard-prompt');
const flashcardAnswerForm = document.querySelector('#flashcard-answer-form');
const flashcardAnswerLabel = document.querySelector('#flashcard-answer-label');
const flashcardAnswer = document.querySelector('#flashcard-answer');
const flashcardCheck = document.querySelector('#flashcard-check');
const flashcardFeedback = document.querySelector('#flashcard-feedback');
const flashcardSummary = document.querySelector('#flashcard-summary');
const imageLightbox = document.querySelector('#image-lightbox');
const imageLightboxBackdrop = document.querySelector('#image-lightbox-backdrop');
const imageLightboxClose = document.querySelector('#image-lightbox-close');
const imageLightboxImage = document.querySelector('#image-lightbox-image');
const imageLightboxCaption = document.querySelector('#image-lightbox-caption');

function normalizeFlashcardInput(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
}

function clearFlashcardAdvanceTimer() {
  if (flashcardAdvanceTimer) {
    clearTimeout(flashcardAdvanceTimer);
    flashcardAdvanceTimer = null;
  }
}

function shuffleDeck(items) {
  const deck = Array.isArray(items) ? items.slice() : [];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = deck[i];
    deck[i] = deck[j];
    deck[j] = temp;
  }
  return deck;
}

function buildFlashcardDeck(entries) {
  return shuffleDeck(entries.map((entry, index) => ({
    ...entry,
    reviewId: entry.syntheticId || `${entry.word}|${entry.reading}|${entry.meaning}|${index}`,
    attempts: 0
  })));
}

function resetFlashcardReviewState() {
  clearFlashcardAdvanceTimer();
  flashcardReviewState.phase = 'idle';
  flashcardReviewState.deck = [];
  flashcardReviewState.currentCard = null;
  flashcardReviewState.correct = [];
  flashcardReviewState.missed = [];
  flashcardReviewState.feedbackMessage = '';
  flashcardReviewState.feedbackType = '';
  flashcardReviewState.inputLocked = false;
}

function markRemainingCardsAsMissed() {
  const missed = [];
  if (flashcardReviewState.currentCard) {
    missed.push(flashcardReviewState.currentCard);
  }
  if (Array.isArray(flashcardReviewState.deck) && flashcardReviewState.deck.length) {
    missed.push(...flashcardReviewState.deck);
  }
  if (!missed.length) {
    return;
  }

  const existingMissed = new Set(flashcardReviewState.missed.map((card) => card.reviewId));
  missed.forEach((card) => {
    const reviewId = card.reviewId || `${card.word}|${card.reading || ''}|${card.meaning || ''}`;
    if (existingMissed.has(reviewId)) {
      return;
    }
    flashcardReviewState.missed.push(card);
    existingMissed.add(reviewId);
  });
}

function finalizeFlashcardReview() {
  if (flashcardReviewState.phase !== 'running') {
    return;
  }

  clearFlashcardAdvanceTimer();
  markRemainingCardsAsMissed();
  flashcardReviewState.currentCard = null;
  flashcardReviewState.deck = [];
  flashcardReviewState.feedbackMessage = '';
  flashcardReviewState.feedbackType = '';
  flashcardReviewState.inputLocked = false;
  flashcardReviewState.phase = 'complete';
  if (flashcardAnswer) {
    flashcardAnswer.value = '';
    flashcardAnswer.disabled = true;
  }
  if (flashcardCheck) {
    flashcardCheck.disabled = true;
  }
  if (flashcardCard) {
    flashcardCard.classList.remove('flashcard-card-correct', 'flashcard-card-incorrect');
  }
  renderSyntheticGeneratorPanel();
}

function setFlashcardMode(nextMode) {
  const safeMode = nextMode === FLASHCARD_MODES.flashcard ? FLASHCARD_MODES.flashcard : FLASHCARD_MODES.synthetic;
  flashcardReviewState.mode = safeMode;
  flashcardReviewState.selectedCount = 0;
  resetFlashcardReviewState();
  renderSyntheticGeneratorPanel();
}

function getFlashcardDisplayCards(entries) {
  return entries.map((entry) => ({
    ...entry,
    attempts: 0,
    reviewId: entry.syntheticId || `${entry.word}|${entry.reading}|${entry.meaning}`
  }));
}

function isFlashcardAnswerCorrect(card, answer) {
  const normalizedAnswer = normalizeFlashcardInput(answer);
  if (!normalizedAnswer) {
    return false;
  }
  const accepted = [];
  if (card.word) {
    accepted.push(card.word);
  }
  if (card.reading && card.reading !== card.word) {
    accepted.push(card.reading);
  }
  if (!accepted.length) {
    return false;
  }
  return accepted
    .map((value) => normalizeFlashcardInput(value))
    .some((value) => value === normalizedAnswer);
}

function requeueFlashcardForRetry(card) {
  const deck = flashcardReviewState.deck;
  if (!Array.isArray(deck) || !deck.length) {
    deck.push(card);
    return;
  }
  const nextIndex = deck.length === 1 ? 1 : Math.floor(Math.random() * (deck.length - 1)) + 1;
  deck.splice(nextIndex, 0, card);
}

function renderFlashcardSummaryList(title, cards, copy) {
  const block = document.createElement('div');
  block.className = 'flashcard-summary-block';

  const heading = document.createElement('h4');
  heading.className = 'flashcard-summary-title';
  heading.textContent = title;
  block.appendChild(heading);

  if (!cards.length) {
    const empty = document.createElement('p');
    empty.className = 'flashcard-summary-empty';
    empty.textContent = copy.vocabEmpty;
    block.appendChild(empty);
    return block;
  }

  const list = document.createElement('ul');
  list.className = 'flashcard-summary-list';
  cards.forEach((card) => {
    const item = document.createElement('li');
    const wordText = card.word ? `${card.word}` : '';
    const readingText = card.reading ? ` (${card.reading})` : '';
    const meaningText = card.meaning ? ` — ${card.meaning}` : '';
    item.textContent = `${wordText}${readingText}${meaningText}` || copy.vocabEmpty;
    list.appendChild(item);
  });
  block.appendChild(list);
  return block;
}

function moveToNextFlashcard() {
  if (flashcardReviewState.phase !== 'running') {
    return;
  }
  clearFlashcardAdvanceTimer();

  if (!flashcardReviewState.deck.length) {
    finalizeFlashcardReview();
    return;
  }

  flashcardReviewState.currentCard = flashcardReviewState.deck.shift();
  flashcardReviewState.feedbackMessage = '';
  flashcardReviewState.feedbackType = '';
  flashcardReviewState.inputLocked = false;
  if (flashcardAnswer) {
    flashcardAnswer.value = '';
    flashcardAnswer.disabled = false;
    requestAnimationFrame(() => {
      flashcardAnswer.focus();
    });
  }
  renderSyntheticGeneratorPanel();
}

function startFlashcardReview() {
  const copy = i18n[state.language];
  const selectedEntries = getSelectedSyntheticEntries();
  if (!selectedEntries.length) {
    flashcardReviewState.feedbackMessage = copy.syntheticNoSelection;
    flashcardReviewState.feedbackType = 'error';
    flashcardReviewState.phase = 'idle';
    flashcardReviewState.currentCard = null;
    renderSyntheticGeneratorPanel();
    return;
  }

  flashcardReviewState.mode = FLASHCARD_MODES.flashcard;
  flashcardReviewState.selectedCount = selectedEntries.length;
  flashcardReviewState.deck = buildFlashcardDeck(getFlashcardDisplayCards(selectedEntries));
  flashcardReviewState.correct = [];
  flashcardReviewState.missed = [];
  flashcardReviewState.feedbackMessage = '';
  flashcardReviewState.feedbackType = '';
  flashcardReviewState.phase = 'running';
  if (flashcardSummary) {
    flashcardSummary.hidden = true;
  }
  moveToNextFlashcard();
}

function handleFlashcardAnswerSubmission(rawAnswer) {
  if (flashcardReviewState.phase !== 'running' || flashcardReviewState.inputLocked) {
    return;
  }
  const card = flashcardReviewState.currentCard;
  if (!card) {
    return;
  }
  const copy = i18n[state.language];
  const isCorrect = isFlashcardAnswerCorrect(card, rawAnswer);
  flashcardReviewState.inputLocked = true;
  if (flashcardAnswer) {
    flashcardAnswer.disabled = true;
  }
  if (flashcardCheck) {
    flashcardCheck.disabled = true;
  }

  if (isCorrect) {
    flashcardReviewState.correct.push(card);
    flashcardReviewState.feedbackMessage = copy.flashcardCorrect;
    flashcardReviewState.feedbackType = 'correct';
    if (flashcardCard) {
      flashcardCard.classList.remove('flashcard-card-incorrect');
      flashcardCard.classList.add('flashcard-card-correct');
    }
  } else {
    card.attempts += 1;
    if (card.attempts >= 2) {
      flashcardReviewState.missed.push(card);
      flashcardReviewState.feedbackMessage = copy.flashcardIncorrect;
      flashcardReviewState.feedbackType = 'incorrect';
      if (flashcardCard) {
        flashcardCard.classList.remove('flashcard-card-correct');
        flashcardCard.classList.add('flashcard-card-incorrect');
      }
    } else {
      requeueFlashcardForRetry(card);
      flashcardReviewState.feedbackMessage = copy.flashcardIncorrectRetry;
      flashcardReviewState.feedbackType = 'incorrect';
      if (flashcardCard) {
        flashcardCard.classList.remove('flashcard-card-correct');
        flashcardCard.classList.add('flashcard-card-incorrect');
      }
    }
  }

  flashcardReviewState.currentCard = null;
  clearFlashcardAdvanceTimer();
  flashcardAdvanceTimer = setTimeout(() => {
    flashcardAdvanceTimer = null;
    if (flashcardReviewState.phase !== 'running') {
      return;
    }
    if (flashcardCard) {
      flashcardCard.classList.remove('flashcard-card-correct', 'flashcard-card-incorrect');
    }
    moveToNextFlashcard();
  }, 700);
  renderSyntheticGeneratorPanel();
}

function renderFlashcardReview() {
  if (!flashcardReview) {
    return;
  }
  const copy = i18n[state.language];
  const selectedCount = getSelectedSyntheticEntries().length;
  const isFlashcardMode = flashcardReviewState.mode === FLASHCARD_MODES.flashcard;
  const isRunning = flashcardReviewState.phase === 'running';
  const isCompleted = flashcardReviewState.phase === 'complete';
  const total = isCompleted ? flashcardReviewState.selectedCount : flashcardReviewState.selectedCount || selectedCount;
  const remaining = flashcardReviewState.deck.length + (isRunning && flashcardReviewState.currentCard ? 1 : 0);
  const progressCount = Math.max(0, total - remaining);

  flashcardReview.hidden = !isFlashcardMode;

  if (!isFlashcardMode) {
    if (flashcardSummary) {
      flashcardSummary.hidden = true;
    }
    if (flashcardCard) {
      flashcardCard.hidden = true;
    }
    return;
  }

  if (flashcardReviewTitle) {
    flashcardReviewTitle.textContent = copy.flashcardReviewTitle;
  }
  if (flashcardReviewSubtitle) {
    flashcardReviewSubtitle.textContent = copy.flashcardReviewSubtitle;
  }
  if (flashcardExit) {
    flashcardExit.hidden = !isFlashcardMode;
    flashcardExit.setAttribute('aria-label', copy.flashcardExitLabel || 'Exit');
    flashcardExit.title = copy.flashcardExitLabel || 'Exit';
  }
  if (flashcardStart) {
    setElementText(flashcardStart, copy.flashcardStart);
    flashcardStart.hidden = isRunning;
    flashcardStart.disabled = isRunning || !selectedCount;
  }
  if (flashcardDeckChip) {
    flashcardDeckChip.textContent = copy.flashcardDeckLabel || 'Deck';
  }
  if (flashcardProgress) {
    flashcardProgress.textContent = `${copy.flashcardProgressLabel}: ${progressCount}/${total || 0}`;
  }
  if (flashcardPromptLabel) {
    flashcardPromptLabel.textContent = copy.flashcardMeaningLabel;
  }
  if (flashcardPrompt) {
    flashcardPrompt.textContent = flashcardReviewState.currentCard?.meaning || '';
  }
  if (flashcardAnswerLabel) {
    flashcardAnswerLabel.textContent = copy.flashcardAnswerLabel;
  }
  if (flashcardAnswer) {
    flashcardAnswer.disabled = !isRunning || !flashcardReviewState.currentCard;
    flashcardAnswer.setAttribute('aria-label', copy.flashcardAnswerLabel);
  }
  if (flashcardCheck) {
    flashcardCheck.disabled = !isRunning || !flashcardReviewState.currentCard;
  }
  if (flashcardCard) {
    flashcardCard.hidden = !isRunning || !flashcardReviewState.currentCard;
  }
  if (flashcardAnswerForm) {
    flashcardAnswerForm.hidden = isRunning ? false : true;
  }

  if (flashcardFeedback) {
    flashcardFeedback.textContent = flashcardReviewState.feedbackMessage || '';
    flashcardFeedback.classList.remove('flashcard-feedback-correct', 'flashcard-feedback-incorrect');
    if (flashcardReviewState.feedbackType === 'correct') {
      flashcardFeedback.classList.add('flashcard-feedback-correct');
    } else if (flashcardReviewState.feedbackType === 'incorrect') {
      flashcardFeedback.classList.add('flashcard-feedback-incorrect');
    }
  }

  if (flashcardSummary) {
    flashcardSummary.hidden = !isCompleted;
    if (!isCompleted) {
      flashcardSummary.replaceChildren();
      return;
    }
    flashcardSummary.replaceChildren();
    const score = document.createElement('div');
    score.className = 'flashcard-summary-score';
    score.textContent = `${copy.flashcardScoreLabel}: ${flashcardReviewState.correct.length}/${total || 0}`;
    const title = document.createElement('div');
    title.className = 'flashcard-summary-title';
    title.textContent = copy.flashcardCompletedTitle;

    flashcardSummary.appendChild(title);
    flashcardSummary.appendChild(score);
    flashcardSummary.appendChild(
      renderFlashcardSummaryList(copy.flashcardCorrectLabel, flashcardReviewState.correct, copy)
    );
    flashcardSummary.appendChild(
      renderFlashcardSummaryList(copy.flashcardMissedLabel, flashcardReviewState.missed, copy)
    );
    flashcardStart.hidden = false;
    flashcardStart.disabled = false;
  }
}

const tooltip = document.querySelector('#tooltip');
const tooltipWord = document.querySelector('#tooltip-word');
const tooltipReading = document.querySelector('#tooltip-reading');
const tooltipMeaning = document.querySelector('#tooltip-meaning');
const tooltipAdd = document.querySelector('#tooltip-add');
const selectionTooltip = document.querySelector('#selection-tooltip');
const selectionTitle = document.querySelector('#selection-title');
const selectionTranslate = document.querySelector('#selection-translate');
const selectionAddToVocab = document.querySelector('#selection-add-vocab');
const selectionCopy = document.querySelector('#selection-copy');
const selectionAsk = document.querySelector('#selection-ask');
const selectionAskForm = document.querySelector('#selection-ask-form');
const selectionAskLabel = document.querySelector('#selection-ask-label');
const selectionAskInput = document.querySelector('#selection-ask-input');
const selectionAskSubmit = document.querySelector('#selection-ask-submit');
const selectionResult = document.querySelector('#selection-result');

function getLabeledTextTarget(element) {
  if (!(element instanceof Element)) {
    return null;
  }
  return element.querySelector('[data-label]');
}

function setElementText(element, text) {
  if (!element) {
    return;
  }
  const labelTarget = getLabeledTextTarget(element);
  if (labelTarget) {
    labelTarget.textContent = text;
    return;
  }
  element.textContent = text;
}

function getElementText(element) {
  if (!element) {
    return '';
  }
  const labelTarget = getLabeledTextTarget(element);
  return labelTarget?.textContent || element.textContent || '';
}
let activeHoverBase = null;
let lastSelectionPoint = null;

const defaultText = `今日はカフェで日本語の日記を書きました。\n天気は少し寒かったですが、コーヒーがとてもおいしかったです。\nI want to practice writing more natural sentences.`;

function hasKanji(text) {
  return kanjiRegex.test(text);
}

function isKanji(char) {
  return kanjiRegex.test(char);
}

function hasJapaneseChars(text) {
  return japaneseCharRegex.test(text);
}

function hasKana(text) {
  return kanaRegex.test(text);
}

function normalizeLookupWord(token) {
  if (!token) {
    return '';
  }
  const trimmed = token.replace(japaneseEdgeRegex, '');
  if (trimmed) {
    return trimmed;
  }
  const runs = token.match(japaneseRunRegex);
  if (!runs || !runs.length) {
    return token;
  }
  const runWithKanji = runs.find((run) => hasKanji(run));
  return runWithKanji || runs[0];
}

function getPreferredLookupWord(surfaceText, basicForm = '') {
  const normalizedBasicForm = normalizeLookupWord(basicForm);
  if (normalizedBasicForm && hasJapaneseChars(normalizedBasicForm)) {
    return normalizedBasicForm;
  }
  return normalizeLookupWord(surfaceText);
}

function splitTokenForFurigana(token, reading) {
  if (!reading) {
    return [{ type: 'plain', text: token }];
  }

  const parts = token.match(/[\u3040-\u309f\u30a0-\u30ff\uff66-\uff9d]+|[^\u3040-\u309f\u30a0-\u30ff\uff66-\uff9d]+/g) || [];
  const hiraReading = toHiragana(reading);
  let rIdx = 0;
  const segments = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (hasKana(part)) {
      segments.push({ type: 'kana', text: part });
      const partHira = toHiragana(part);
      const foundIdx = hiraReading.indexOf(partHira, rIdx);
      if (foundIdx >= 0) {
        rIdx = foundIdx + partHira.length;
      }
      continue;
    }

    if (hasKanji(part)) {
      const nextKana = parts.slice(i + 1).find((item) => hasKana(item));
      const immediateKana = hasKana(parts[i + 1]) ? parts[i + 1] : '';
      const hoverKey = part + okuriganaPrefix(immediateKana);
      let readingPart = '';
      if (nextKana) {
        const nextKanaHira = toHiragana(nextKana);
        const foundIdx = hiraReading.indexOf(nextKanaHira, rIdx);
        if (foundIdx >= 0) {
          readingPart = hiraReading.slice(rIdx, foundIdx);
          rIdx = foundIdx;
        } else {
          readingPart = hiraReading.slice(rIdx);
          rIdx = hiraReading.length;
        }
      } else {
        readingPart = hiraReading.slice(rIdx);
        rIdx = hiraReading.length;
      }
      segments.push({
        type: 'kanji',
        text: part,
        reading: readingPart,
        hoverKey
      });
      continue;
    }

    segments.push({ type: 'plain', text: part });
  }

  return segments;
}

function decodeHtml(text) {
  if (!text) {
    return '';
  }
  const textarea = document.createElement('textarea');
  textarea.innerHTML = text;
  return textarea.value;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(text) {
  const escaped = escapeHtml(text);
  const codeSegments = [];
  let output = escaped.replace(/`([^`]+)`/g, (_match, code) => {
    const idx = codeSegments.length;
    codeSegments.push(code);
    return `{{CODE_${idx}}}`;
  });

  output = output.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  output = output.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  output = output.replace(/\{\{CODE_(\d+)\}\}/g, (_match, idx) => {
    const code = codeSegments[Number(idx)] ?? '';
    return `<code>${code}</code>`;
  });

  return output;
}

function renderMarkdown(container, text) {
  container.replaceChildren();
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) {
      return;
    }
    const p = document.createElement('p');
    p.innerHTML = renderInlineMarkdown(paragraph.join(' ').trim());
    container.appendChild(p);
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    if (line.trim().startsWith('```')) {
      flushParagraph();
      const codeLines = [];
      for (i += 1; i < lines.length; i += 1) {
        if (lines[i].trim().startsWith('```')) {
          break;
        }
        codeLines.push(lines[i]);
      }
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      flushParagraph();
      const level = headingMatch[1].length;
      const tag = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5';
      const heading = document.createElement(tag);
      heading.innerHTML = renderInlineMarkdown(headingMatch[2].trim());
      container.appendChild(heading);
      continue;
    }

    const unorderedMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    const orderedMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (unorderedMatch || orderedMatch) {
      flushParagraph();
      const list = document.createElement(orderedMatch ? 'ol' : 'ul');
      for (; i < lines.length; i += 1) {
        const current = lines[i];
        const currentUnordered = current.match(/^\s*[-*•]\s+(.+)$/);
        const currentOrdered = current.match(/^\s*\d+\.\s+(.+)$/);
        if (orderedMatch && !currentOrdered) {
          break;
        }
        if (unorderedMatch && !currentUnordered) {
          break;
        }
        const itemText = (orderedMatch ? currentOrdered[1] : currentUnordered[1]).trim();
        const li = document.createElement('li');
        li.innerHTML = renderInlineMarkdown(itemText);
        list.appendChild(li);
      }
      i -= 1;
      container.appendChild(list);
      continue;
    }

    paragraph.push(line.trim());
  }

  flushParagraph();
}

function initKuromoji() {
  if (kuromojiInitPromise) {
    return kuromojiInitPromise;
  }
  const basePath = new URL('./', window.location.href).pathname;
  const loadApi = () => {
    const existingApi = typeof window !== 'undefined' ? window.kuromoji : null;
    if (existingApi) {
      return Promise.resolve(existingApi);
    }
    if (kuromojiScriptPromise) {
      return kuromojiScriptPromise;
    }
    kuromojiScriptPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = `${basePath}assets/kuromoji.js`;
      script.async = true;
      script.onload = () => resolve(window.kuromoji || null);
      script.onerror = () => {
        console.warn('Kuromoji script failed to load', script.src);
        resolve(null);
      };
      document.head.appendChild(script);
    });
    return kuromojiScriptPromise;
  };

  kuromojiInitPromise = loadApi().then((api) => new Promise((resolve) => {
    if (!api) {
      resolve(null);
      return;
    }
    const dicPath = `${basePath}assets/kuromoji-dict/`;
    api.builder({ dicPath }).build((error, tokenizer) => {
      if (error) {
        console.warn('Kuromoji init failed', error, dicPath);
        resolve(null);
        return;
      }
      kuromojiTokenizer = tokenizer;
      if (state.mode === 'read' && state.showFurigana) {
        schedulePreviewRender();
      }
      resolve(tokenizer);
    });
  }));
  return kuromojiInitPromise;
}

async function resolveReadingForToken(token) {
  const lookupKey = normalizeLookupWord(token);
  if (!lookupKey || !hasKanji(lookupKey)) {
    return '';
  }
  if (lookupCache.has(lookupKey)) {
    const cached = lookupCache.get(lookupKey);
    return cached?.reading || '';
  }
  if (isLookupCoolingDown(lookupKey)) {
    return '';
  }
  const outcome = await lookupDictionaryEntry(lookupKey);
  const result = outcome?.entry || null;
  if (result) {
    lookupCache.set(lookupKey, result);
  } else {
    cacheLookupCooldown(lookupKey, outcome?.status || 'miss');
  }
  return result?.reading || '';
}

async function buildRomajiForText(text) {
  if (!kuromojiTokenizer && hasJapaneseChars(text)) {
    await initKuromoji();
  }
  const lines = text.split('\n');
  const outputLines = [];

  for (const line of lines) {
    const segments = getLineTokens(line);
    let output = '';
    let lastWasJapaneseWord = false;

    for (const segment of segments) {
      const raw = segment?.text ?? '';
      if (!raw) {
        continue;
      }
      if (/^\s+$/.test(raw)) {
        output += raw;
        lastWasJapaneseWord = false;
        continue;
      }

      const isPunctuation = japanesePunctuationRegex.test(raw);
      const isJapanese = hasJapaneseChars(raw);
      let converted = raw;

      if (segment.reading) {
        converted = kanaToRomaji(segment.reading);
      } else if (hasKanji(raw)) {
        const reading = await resolveReadingForToken(raw);
        converted = reading ? kanaToRomaji(reading) : raw;
      } else if (hasKana(raw)) {
        converted = kanaToRomaji(raw);
      }

      if (lastWasJapaneseWord && isJapanese && !isPunctuation) {
        output += ' ';
      }

      output += converted;
      lastWasJapaneseWord = isJapanese && !isPunctuation;
    }

    outputLines.push(output.trim());
  }

  return outputLines.join('\n');
}

function toHiragana(text) {
  return text.replace(/[\u30a1-\u30f6]/g, (char) => {
    return String.fromCharCode(char.charCodeAt(0) - 0x60);
  });
}

function okuriganaPrefix(text) {
  if (!text) {
    return '';
  }
  const chars = Array.from(text);
  if (chars.length >= 2 && smallTsuRegex.test(chars[0])) {
    return chars[0] + chars[1];
  }
  if (chars.length >= 2 && smallKanaRegex.test(chars[1])) {
    return chars[0] + chars[1];
  }
  return chars[0];
}

const kanaDigraphMap = {
  きゃ: 'kya',
  きゅ: 'kyu',
  きょ: 'kyo',
  ぎゃ: 'gya',
  ぎゅ: 'gyu',
  ぎょ: 'gyo',
  しゃ: 'sha',
  しゅ: 'shu',
  しょ: 'sho',
  じゃ: 'ja',
  じゅ: 'ju',
  じょ: 'jo',
  ちゃ: 'cha',
  ちゅ: 'chu',
  ちょ: 'cho',
  にゃ: 'nya',
  にゅ: 'nyu',
  にょ: 'nyo',
  ひゃ: 'hya',
  ひゅ: 'hyu',
  ひょ: 'hyo',
  びゃ: 'bya',
  びゅ: 'byu',
  びょ: 'byo',
  ぴゃ: 'pya',
  ぴゅ: 'pyu',
  ぴょ: 'pyo',
  みゃ: 'mya',
  みゅ: 'myu',
  みょ: 'myo',
  りゃ: 'rya',
  りゅ: 'ryu',
  りょ: 'ryo',
  ふぁ: 'fa',
  ふぃ: 'fi',
  ふぇ: 'fe',
  ふぉ: 'fo',
  てぃ: 'ti',
  でぃ: 'di',
  つぁ: 'tsa',
  つぃ: 'tsi',
  つぇ: 'tse',
  つぉ: 'tso',
  うぁ: 'wa',
  うぃ: 'wi',
  うぇ: 'we',
  うぉ: 'wo',
  しぇ: 'she',
  ちぇ: 'che',
  じぇ: 'je'
};

const kanaMap = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', を: 'o', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
  ゔ: 'vu',
  ー: '-',
  '、': ',',
  '。': '.'
};

function kanaToRomaji(text) {
  if (!text) {
    return '';
  }
  const hira = toHiragana(text);
  let result = '';
  for (let i = 0; i < hira.length; i += 1) {
    const char = hira[i];
    const pair = hira.slice(i, i + 2);

    if (char === 'っ') {
      const nextPair = hira.slice(i + 1, i + 3);
      const nextChar = hira[i + 1];
      const nextRomaji = kanaDigraphMap[nextPair] || kanaMap[nextChar] || '';
      if (nextRomaji) {
        result += nextRomaji[0];
      }
      continue;
    }

    if (char === 'ー') {
      const lastVowel = result.match(/[aeiou]$/)?.[0];
      if (lastVowel) {
        result += lastVowel;
      }
      continue;
    }

    if (kanaDigraphMap[pair]) {
      result += kanaDigraphMap[pair];
      i += 1;
      continue;
    }

    if (char === 'ん') {
      const nextChar = hira[i + 1];
      const nextPair = hira.slice(i + 1, i + 3);
      const nextRomaji = kanaDigraphMap[nextPair] || kanaMap[nextChar] || '';
      if (nextRomaji && /^[aeiouy]/.test(nextRomaji)) {
        result += "n'";
      } else {
        result += 'n';
      }
      continue;
    }

    result += kanaMap[char] || char;
  }
  return result;
}

function segmentLine(line) {
  if (!segmenter) {
    return line.split(/(\s+)/);
  }
  const segments = [];
  for (const { segment } of segmenter.segment(line)) {
    segments.push(segment);
  }
  return segments;
}

function splitTokenizableRuns(text) {
  if (!text) {
    return [{ type: 'plain', text: '' }];
  }
  tokenizableRunRegex.lastIndex = 0;
  const segments = [];
  let lastIndex = 0;
  for (const match of text.matchAll(tokenizableRunRegex)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ type: 'plain', text: text.slice(lastIndex, start) });
    }
    const runText = match[0];
    if (runText) {
      segments.push({ type: 'tokenize', text: runText });
    }
    lastIndex = start + runText.length;
  }
  if (lastIndex < text.length) {
    segments.push({ type: 'plain', text: text.slice(lastIndex) });
  }
  if (!segments.length) {
    segments.push({ type: 'plain', text });
  }
  return segments;
}

function tokenizeLineWithKuromoji(line) {
  if (!kuromojiTokenizer) {
    return null;
  }
  const tokens = [];
  const segments = splitTokenizableRuns(line);
  segments.forEach((segment) => {
    if (segment.type === 'plain') {
      tokens.push({
        text: segment.text,
        reading: '',
        lookup: normalizeLookupWord(segment.text)
      });
      return;
    }
    const kuromojiTokens = kuromojiTokenizer.tokenize(segment.text);
    kuromojiTokens.forEach((token) => {
      const surfaceText = token.surface_form || '';
      const reading = token.reading && token.reading !== '*' ? token.reading : '';
      const basicForm = token.basic_form && token.basic_form !== '*' ? token.basic_form : '';
      tokens.push({
        text: surfaceText,
        reading,
        lookup: getPreferredLookupWord(surfaceText, basicForm)
      });
    });
  });
  return tokens;
}

function applyReadingOverrides(tokens) {
  if (!Array.isArray(tokens)) {
    return tokens;
  }

  const merged = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const current = tokens[i];
    if (!current || !current.text) {
      merged.push(current);
      continue;
    }

    const next = tokens[i + 1];
    if (next && next.text && !/^\s+$/.test(current.text) && !/^\s+$/.test(next.text)) {
      const combinedText = current.text + next.text;
      const combinedReading = compoundReadingOverrides.get(combinedText);
      if (combinedReading) {
        merged.push({
          text: combinedText,
          reading: combinedReading,
          lookup: normalizeLookupWord(combinedText)
        });
        i += 1;
        continue;
      }
    }

    merged.push(current);
  }

  return merged.map((token) => {
    if (!token || !token.text) {
      return token;
    }
    const override = tokenReadingOverrides.get(token.text);
    if (override) {
      return { ...token, reading: override };
    }
    if (monthTokenRegex.test(token.text)) {
      return { ...token, reading: 'がつ' };
    }
    return token;
  });
}

function getLineTokens(line) {
  const kuromojiTokens = tokenizeLineWithKuromoji(line);
  if (kuromojiTokens) {
    return applyReadingOverrides(kuromojiTokens);
  }
  const segments = segmentLine(line).map((segment) => ({
    text: segment,
    reading: '',
    lookup: normalizeLookupWord(segment)
  }));
  return applyReadingOverrides(segments);
}

const ACCOUNT_SCOPED_STORAGE_KEYS = new Set([
  STORAGE_KEYS.entry,
  STORAGE_KEYS.vocab,
  STORAGE_KEYS.questions,
  STORAGE_KEYS.documents,
  STORAGE_KEYS.activeDocument,
  STORAGE_KEYS.deletedDocuments,
  STORAGE_KEYS.tutorSessions,
  STORAGE_KEYS.tutorProfile
]);

function getActiveStorageScope() {
  return authState.authenticated && authState.user?.id
    ? String(authState.user.id).trim()
    : 'guest';
}

function getScopedStorageKey(key) {
  if (!ACCOUNT_SCOPED_STORAGE_KEYS.has(key)) {
    return key;
  }
  const scope = getActiveStorageScope();
  return scope === 'guest' ? key : `${key}:${scope}`;
}

function safeStorageGet(key) {
  try {
    return localStorage.getItem(getScopedStorageKey(key));
  } catch (error) {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(getScopedStorageKey(key), value);
  } catch (error) {
    // Ignore storage errors.
  }
}

function clearAccountScopedStorageForActiveUser() {
  const scope = getActiveStorageScope();
  if (scope === 'guest') {
    return;
  }
  try {
    ACCOUNT_SCOPED_STORAGE_KEYS.forEach((baseKey) => {
      localStorage.removeItem(`${baseKey}:${scope}`);
    });
  } catch (error) {
    // Ignore storage errors.
  }
}

function applyTheme() {
  const theme = normalizeTheme(state.theme) || 'light';
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.body.dataset.theme = theme;
  document.body.style.colorScheme = theme;
  if (themeRoot) {
    themeRoot.dataset.theme = theme;
    themeRoot.classList.toggle('light', theme === 'light');
    themeRoot.classList.toggle('dark', theme === 'dark');
    themeRoot.style.colorScheme = theme;
  }
}

function saveThemePreference() {
  safeStorageSet(STORAGE_KEYS.theme, state.theme);
}

function generateDocumentId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateAssetId(prefix = 'asset') {
  const safePrefix = typeof prefix === 'string' && prefix.trim() ? prefix.trim() : 'asset';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}_${crypto.randomUUID()}`;
  }
  return `${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatCopy(template, replacements = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (_match, key) => {
    const value = replacements[key];
    return value == null ? '' : String(value);
  });
}

function isSupportedImageSource(value) {
  const source = String(value || '').trim();
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(source)) {
    return true;
  }
  if (!source.startsWith('/api/workspace-image/') || source.includes('?') || source.includes('#') || source.includes('\0')) {
    return false;
  }
  const segments = source.slice('/api/workspace-image/'.length).split('/');
  return segments.length === 2
    && segments.every((segment) => segment && segment !== '.' && segment !== '..' && !segment.includes('%2f') && !segment.includes('%2F') && !segment.includes('%5c') && !segment.includes('%5C'));
}

function normalizeDocumentImages(images) {
  if (!Array.isArray(images)) {
    return [];
  }
  const now = Date.now();
  const seenIds = new Set();
  return images
    .slice(0, MAX_IMAGES_PER_DOCUMENT)
    .map((image) => {
      if (!image || typeof image !== 'object') {
        return null;
      }
      let id = typeof image.id === 'string' && image.id.trim()
        ? image.id.trim().slice(0, 160)
        : generateAssetId('img');
      if (seenIds.has(id)) {
        id = generateAssetId('img');
      }
      seenIds.add(id);
      const src = typeof image.src === 'string'
        ? image.src.trim()
        : (typeof image.dataUrl === 'string' ? image.dataUrl.trim() : '');
      const isStoredImageSource = src.startsWith('/api/workspace-image/');
      if (
        !isSupportedImageSource(src)
        || (!isStoredImageSource && src.length > MAX_DOCUMENT_IMAGE_SOURCE_LENGTH)
      ) {
        return null;
      }
      const name = typeof image.name === 'string' ? image.name.trim().slice(0, 180) : '';
      const width = Number.isFinite(image.width) ? Math.max(1, Math.trunc(image.width)) : null;
      const height = Number.isFinite(image.height) ? Math.max(1, Math.trunc(image.height)) : null;
      const addedAt = Number.isFinite(image.addedAt) ? Math.trunc(image.addedAt) : now;
      return {
        id,
        name,
        src,
        width,
        height,
        addedAt
      };
    })
    .filter(Boolean);
}

function hasDocumentContent(text = state.text, images = state.images) {
  return Boolean(
    (typeof text === 'string' && text.trim())
      || (Array.isArray(images) && images.length)
  );
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageFromSource(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Failed to load image.'));
    image.src = src;
  });
}

function getScaledDimensions(width, height, maxEdge) {
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const safeMaxEdge = Math.max(1, Number(maxEdge) || 1);
  const longestSide = Math.max(safeWidth, safeHeight);
  if (longestSide <= safeMaxEdge) {
    return { width: safeWidth, height: safeHeight };
  }
  const scale = safeMaxEdge / longestSide;
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale))
  };
}

function canvasToCompressedDataUrl(canvas, quality) {
  let output = canvas.toDataURL('image/webp', quality);
  if (!output.startsWith('data:image/webp')) {
    output = canvas.toDataURL('image/jpeg', quality);
  }
  return output;
}

async function processDocumentImageFile(file) {
  const sourceDataUrl = await readFileAsDataUrl(file);
  if (!isSupportedImageSource(sourceDataUrl)) {
    throw new Error('Unsupported image file.');
  }
  const image = await loadImageFromSource(sourceDataUrl);
  const naturalWidth = image.naturalWidth || image.width || 1;
  const naturalHeight = image.naturalHeight || image.height || 1;
  let processedSource = '';
  let processedWidth = naturalWidth;
  let processedHeight = naturalHeight;

  for (const step of IMAGE_PROCESSING_STEPS) {
    const dimensions = getScaledDimensions(naturalWidth, naturalHeight, step.maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext('2d');
    if (!context) {
      continue;
    }
    context.drawImage(image, 0, 0, dimensions.width, dimensions.height);
    const candidateSource = canvasToCompressedDataUrl(canvas, step.quality);
    if (!isSupportedImageSource(candidateSource)) {
      continue;
    }
    processedSource = candidateSource;
    processedWidth = dimensions.width;
    processedHeight = dimensions.height;
    if (candidateSource.length <= MAX_DOCUMENT_IMAGE_SOURCE_LENGTH) {
      break;
    }
  }

  if (!processedSource || processedSource.length > MAX_DOCUMENT_IMAGE_SOURCE_LENGTH) {
    throw new Error('Image is too large to store.');
  }

  const normalized = normalizeDocumentImages([{
    id: generateAssetId('img'),
    name: file?.name || '',
    src: processedSource,
    width: processedWidth,
    height: processedHeight,
    addedAt: Date.now()
  }]);

  if (!normalized[0]) {
    throw new Error('Processed image is invalid.');
  }

  return normalized[0];
}

function normalizeVocabEntries(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  const now = Date.now();
  return entries
    .map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const word = typeof entry.word === 'string' ? entry.word : '';
      const reading = typeof entry.reading === 'string' ? entry.reading : '';
      const meaning = typeof entry.meaning === 'string' ? entry.meaning : '';
      const addedAt = Number.isFinite(entry.addedAt) ? Math.trunc(entry.addedAt) : now;
      if (!word && !reading && !meaning) {
        return null;
      }
      return {
        word,
        reading,
        meaning,
        addedAt
      };
    })
    .filter(Boolean);
}

function normalizeQuestionEntries(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  const now = Date.now();
  return entries
    .map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const selectedText = typeof entry.selectedText === 'string' ? entry.selectedText : '';
      const question = typeof entry.question === 'string' ? entry.question : '';
      const answer = typeof entry.answer === 'string' ? entry.answer : '';
      const createdAt = Number.isFinite(entry.createdAt) ? Math.trunc(entry.createdAt) : now;
      if (!selectedText && !question && !answer) {
        return null;
      }
      return {
        selectedText,
        question,
        answer,
        createdAt
      };
    })
    .filter(Boolean);
}

function normalizeEmailValue(email) {
  return typeof email === 'string'
    ? email.trim().toLowerCase()
    : '';
}

function normalizeWorkflowRole(role, fallback = '') {
  if (typeof role !== 'string') {
    return fallback;
  }
  const normalized = role.trim();
  if (WORKFLOW_ROLES.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowStatus(status, fallback = 'draft') {
  if (typeof status !== 'string') {
    return fallback;
  }
  const normalized = status.trim();
  if (WORKFLOW_STATUSES.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowEventAction(action, fallback = '') {
  if (typeof action !== 'string') {
    return fallback;
  }
  const normalized = action.trim();
  if (WORKFLOW_EVENT_ACTIONS.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowEvents(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  const now = Date.now();
  return entries
    .slice(-80)
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const action = normalizeWorkflowEventAction(entry.action);
      if (!action) {
        return null;
      }
      const createdAt = Number.isFinite(entry.createdAt)
        ? Math.trunc(entry.createdAt)
        : now;
      return {
        id: typeof entry.id === 'string' && entry.id.trim()
          ? entry.id.trim().slice(0, 80)
          : `event_${createdAt}_${index}`,
        action,
        status: normalizeWorkflowStatus(entry.status, 'draft'),
        actorUserId: typeof entry.actorUserId === 'string'
          ? entry.actorUserId.trim().slice(0, 200)
          : '',
        actorEmail: normalizeEmailValue(entry.actorEmail).slice(0, 320),
        actorName: typeof entry.actorName === 'string'
          ? entry.actorName.trim().slice(0, 160)
          : '',
        actorRole: normalizeWorkflowRole(entry.actorRole, ''),
        createdAt
      };
    })
    .filter(Boolean);
}

function normalizeDocumentWorkflow(workflow) {
  if (!workflow || typeof workflow !== 'object') {
    return null;
  }
  const id = typeof workflow.id === 'string'
    ? workflow.id.trim().slice(0, 120)
    : '';
  if (!id) {
    return null;
  }
  const lastTransitionAt = Number.isFinite(workflow.lastTransitionAt)
    ? Math.trunc(workflow.lastTransitionAt)
    : null;
  const version = Number.isFinite(workflow.version)
    ? Math.max(1, Math.trunc(workflow.version))
    : 1;
  return {
    id,
    role: normalizeWorkflowRole(workflow.role, ''),
    status: normalizeWorkflowStatus(workflow.status, 'draft'),
    ownerUserId: typeof workflow.ownerUserId === 'string'
      ? workflow.ownerUserId.trim().slice(0, 200)
      : '',
    ownerEmail: normalizeEmailValue(workflow.ownerEmail).slice(0, 320),
    ownerName: typeof workflow.ownerName === 'string'
      ? workflow.ownerName.trim().slice(0, 160)
      : '',
    partnerUserId: typeof workflow.partnerUserId === 'string'
      ? workflow.partnerUserId.trim().slice(0, 200)
      : '',
    partnerEmail: normalizeEmailValue(workflow.partnerEmail).slice(0, 320),
    partnerName: typeof workflow.partnerName === 'string'
      ? workflow.partnerName.trim().slice(0, 160)
      : '',
    lastTransitionAt,
    lastActorUserId: typeof workflow.lastActorUserId === 'string'
      ? workflow.lastActorUserId.trim().slice(0, 200)
      : '',
    lastActorEmail: normalizeEmailValue(workflow.lastActorEmail).slice(0, 320),
    lastActorName: typeof workflow.lastActorName === 'string'
      ? workflow.lastActorName.trim().slice(0, 160)
      : '',
    lastActorRole: normalizeWorkflowRole(workflow.lastActorRole, ''),
    version,
    events: normalizeWorkflowEvents(workflow.events)
  };
}

function normalizeCorrectionsBaseText(value, fallback = '') {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof fallback === 'string') {
    return fallback;
  }
  return '';
}

function normalizeDocumentEntries(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  const now = Date.now();
  const seenIds = new Set();
  return entries
    .map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      let id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : generateDocumentId();
      if (seenIds.has(id)) {
        id = generateDocumentId();
      }
      seenIds.add(id);
      const title = typeof entry.title === 'string' ? entry.title : '';
      const text = typeof entry.text === 'string' ? entry.text : '';
      const images = normalizeDocumentImages(entry.images);
      const vocab = normalizeVocabEntries(entry.vocab);
      const questions = normalizeQuestionEntries(entry.questions);
      const correctionsBaseText = normalizeCorrectionsBaseText(entry.correctionsBaseText, text);
      const proofreadContent = typeof entry.proofreadContent === 'string' ? entry.proofreadContent : '';
      const proofreadUpdatedAt = Number.isFinite(entry.proofreadUpdatedAt)
        ? Math.trunc(entry.proofreadUpdatedAt)
        : null;
      const workflow = normalizeDocumentWorkflow(entry.workflow);
      const createdAt = Number.isFinite(entry.createdAt) ? Math.trunc(entry.createdAt) : now;
      const updatedAt = Number.isFinite(entry.updatedAt) ? Math.trunc(entry.updatedAt) : createdAt;
      const isSaved = entry.isSaved !== false;
      return {
        id,
        title,
        text,
        images,
        vocab,
        questions,
        correctionsBaseText,
        proofreadContent,
        proofreadUpdatedAt,
        workflow,
        isSaved,
        createdAt,
        updatedAt
      };
    })
    .filter(Boolean);
}

function loadVocabFromStorage() {
  const storedVocab = safeStorageGet(STORAGE_KEYS.vocab);
  if (!storedVocab) {
    return [];
  }
  try {
    const parsed = JSON.parse(storedVocab);
    return normalizeVocabEntries(parsed);
  } catch (error) {
    return [];
  }
}

function loadQuestionsFromStorage() {
  const storedQuestions = safeStorageGet(STORAGE_KEYS.questions);
  if (!storedQuestions) {
    return [];
  }
  try {
    const parsed = JSON.parse(storedQuestions);
    return normalizeQuestionEntries(parsed);
  } catch (error) {
    return [];
  }
}

function loadDocumentsFromStorage() {
  const storedDocuments = safeStorageGet(STORAGE_KEYS.documents);
  if (!storedDocuments) {
    return [];
  }
  try {
    const parsed = JSON.parse(storedDocuments);
    return normalizeDocumentEntries(parsed);
  } catch (error) {
    return [];
  }
}

function normalizeDeletedDocumentIds(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((id) => (typeof id === 'string' ? id.trim() : ''))
    .filter(Boolean);
}

function loadWorkspaceDeletedDocumentIds() {
  const storedDeleted = safeStorageGet(STORAGE_KEYS.deletedDocuments);
  if (!storedDeleted) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(storedDeleted);
    const normalized = normalizeDeletedDocumentIds(parsed);
    return new Set(normalized);
  } catch (error) {
    return new Set();
  }
}

function saveWorkspaceDeletedDocumentIds() {
  if (!workspaceDeletedDocumentIds.size) {
    safeStorageSet(STORAGE_KEYS.deletedDocuments, JSON.stringify([]));
    return;
  }
  safeStorageSet(
    STORAGE_KEYS.deletedDocuments,
    JSON.stringify(Array.from(workspaceDeletedDocumentIds))
  );
}

function markWorkspaceDocumentDeleted(documentId) {
  if (typeof documentId !== 'string') {
    return;
  }
  const normalized = documentId.trim();
  if (!normalized) {
    return;
  }
  workspaceDeletedDocumentIds.add(normalized);
  saveWorkspaceDeletedDocumentIds();
}

function getWorkspaceFilteredDocuments(documents) {
  const normalized = normalizeDocumentEntries(documents);
  if (!workspaceDeletedDocumentIds.size) {
    return normalized.sort((a, b) => {
      const left = Number.isFinite(a?.createdAt) ? a.createdAt : 0;
      const right = Number.isFinite(b?.createdAt) ? b.createdAt : 0;
      return right - left;
    });
  }
  return normalized
    .filter((doc) => !workspaceDeletedDocumentIds.has(doc.id))
    .sort((a, b) => {
      const left = Number.isFinite(a?.createdAt) ? a.createdAt : 0;
      const right = Number.isFinite(b?.createdAt) ? b.createdAt : 0;
      return right - left;
    });
}

function clearWorkspaceDocumentDeletionMarkers(syncWorkspace) {
  if (!workspaceDeletedDocumentIds.size) {
    return;
  }
  if (!syncWorkspace || !Array.isArray(syncWorkspace.documents)) {
    workspaceDeletedDocumentIds.clear();
    saveWorkspaceDeletedDocumentIds();
    return;
  }
  const syncedDocumentIds = new Set(
    normalizeDocumentEntries(syncWorkspace?.documents).map((doc) => doc.id)
  );
  const nextDeletedIds = Array.from(workspaceDeletedDocumentIds).filter(
    (id) => syncedDocumentIds.has(id)
  );
  if (nextDeletedIds.length === workspaceDeletedDocumentIds.size) {
    return;
  }
  workspaceDeletedDocumentIds = new Set(nextDeletedIds);
  saveWorkspaceDeletedDocumentIds();
}

function saveDocumentsToStorage({ syncServer = true } = {}) {
  safeStorageSet(STORAGE_KEYS.documents, JSON.stringify(state.documents));
  if (syncServer) {
    scheduleWorkspaceSync();
  }
}

function normalizeAuthUser(user) {
  if (!user || typeof user !== 'object') {
    return null;
  }
  const id = typeof user.id === 'string' ? user.id : '';
  const email = typeof user.email === 'string' ? user.email : '';
  const name = typeof user.name === 'string' ? user.name : '';
  const picture = typeof user.picture === 'string' ? user.picture : '';
  if (!id) {
    return null;
  }
  return {
    id,
    email,
    name,
    picture
  };
}

function buildWorkspacePayload() {
  return {
    documents: normalizeDocumentEntries(state.documents),
    activeDocumentId: state.documentId || '',
    updatedAt: Date.now()
  };
}

function buildWorkspaceDocumentPayload() {
  const documents = normalizeDocumentEntries(state.documents);
  const document = documents.find((doc) => doc.id === state.documentId) || documents[0] || null;
  if (!document) {
    return null;
  }
  return {
    document,
    activeDocumentId: state.documentId || document.id,
    updatedAt: Date.now()
  };
}

function buildWorkspaceSnapshot(workspace) {
  if (!workspace || typeof workspace !== 'object') {
    return '';
  }
  const documents = normalizeDocumentEntries(workspace.documents);
  const activeDocumentId = typeof workspace.activeDocumentId === 'string'
    ? workspace.activeDocumentId
    : '';
  return JSON.stringify({ documents, activeDocumentId });
}

function mergeWorkspaceDocuments(localDocuments, remoteDocuments) {
  const merged = new Map();
  normalizeDocumentEntries(remoteDocuments).forEach((doc) => {
    merged.set(doc.id, doc);
  });
  normalizeDocumentEntries(localDocuments).forEach((doc) => {
    const existing = merged.get(doc.id);
    if (!existing) {
      merged.set(doc.id, doc);
      return;
    }
    const localIsSaved = doc.isSaved !== false;
    const remoteIsSaved = existing.isSaved !== false;
    if (!localIsSaved && remoteIsSaved) {
      merged.set(doc.id, doc);
      return;
    }

    const localUpdatedAt = Number.isFinite(doc.updatedAt) ? doc.updatedAt : 0;
    const remoteUpdatedAt = Number.isFinite(existing.updatedAt) ? existing.updatedAt : 0;
    if (localUpdatedAt >= remoteUpdatedAt) {
      merged.set(doc.id, doc);
    }
  });
  return Array.from(merged.values()).sort((a, b) => {
    const left = Number.isFinite(a?.createdAt) ? a.createdAt : 0;
    const right = Number.isFinite(b?.createdAt) ? b.createdAt : 0;
    return right - left;
  });
}

function isBootstrapDocument(doc) {
  if (!doc || typeof doc !== 'object') {
    return false;
  }
  const title = typeof doc.title === 'string' ? doc.title.trim() : '';
  const text = typeof doc.text === 'string' ? doc.text : '';
  const images = Array.isArray(doc.images) ? doc.images : [];
  const vocab = Array.isArray(doc.vocab) ? doc.vocab : [];
  const questions = Array.isArray(doc.questions) ? doc.questions : [];
  const proofreadContent = typeof doc.proofreadContent === 'string' ? doc.proofreadContent.trim() : '';
  const workflowId = typeof doc.workflow?.id === 'string' ? doc.workflow.id.trim() : '';
  return !title
    && text === defaultText
    && !images.length
    && !vocab.length
    && !questions.length
    && !proofreadContent
    && !workflowId;
}

function shouldIgnoreLocalBootstrapWorkspace(localDocuments, remoteDocuments) {
  const normalizedLocal = normalizeDocumentEntries(localDocuments);
  const normalizedRemote = normalizeDocumentEntries(remoteDocuments);
  return normalizedRemote.length > 0
    && normalizedLocal.length === 1
    && isBootstrapDocument(normalizedLocal[0]);
}

function resolveWorkspaceActiveDocumentId({ preferredActiveId, fallbackActiveId, documents }) {
  if (!Array.isArray(documents) || !documents.length) {
    return '';
  }
  const currentActiveId = state?.documentId;
  if (currentActiveId && documents.some((doc) => doc.id === currentActiveId)) {
    return currentActiveId;
  }
  if (preferredActiveId && documents.some((doc) => doc.id === preferredActiveId)) {
    return preferredActiveId;
  }
  if (fallbackActiveId && documents.some((doc) => doc.id === fallbackActiveId)) {
    return fallbackActiveId;
  }
  return documents[0].id;
}

function applyWorkspaceState(workspace) {
  const nextDocuments = getWorkspaceFilteredDocuments(workspace?.documents);
  workspaceHydrating = true;
  try {
    state.documents = nextDocuments.length
      ? nextDocuments
      : [createDocument({ text: defaultText })];
    saveDocumentsToStorage({ syncServer: false });

    const nextActiveId = resolveWorkspaceActiveDocumentId({
      preferredActiveId: typeof workspace?.activeDocumentId === 'string' ? workspace.activeDocumentId : '',
      fallbackActiveId: state.documentId,
      documents: state.documents
    });
    const nextActiveDocument = state.documents.find((doc) => doc.id === nextActiveId) || state.documents[0];
    setActiveDocument(nextActiveDocument, { resetProofread: false });
  } finally {
    workspaceHydrating = false;
  }
}

function getMergedWorkspaceStateFromRemote(remoteWorkspace) {
  const remoteDocuments = getWorkspaceFilteredDocuments(remoteWorkspace?.documents);
  const localWorkspace = buildWorkspacePayload();
  const localDocumentsForMerge = shouldIgnoreLocalBootstrapWorkspace(localWorkspace.documents, remoteDocuments)
    ? []
    : localWorkspace.documents;
  const mergedDocuments = mergeWorkspaceDocuments(localDocumentsForMerge, remoteDocuments);
  const mergedWorkspace = {
    documents: mergedDocuments,
    activeDocumentId: resolveWorkspaceActiveDocumentId({
      preferredActiveId: localWorkspace.activeDocumentId
        || (typeof remoteWorkspace?.activeDocumentId === 'string' ? remoteWorkspace.activeDocumentId : ''),
      fallbackActiveId: localWorkspace.activeDocumentId,
      documents: mergedDocuments
    })
  };
  return {
    localWorkspace,
    mergedWorkspace,
    remoteDocuments,
    localSnapshot: buildWorkspaceSnapshot(localWorkspace),
    mergedSnapshot: buildWorkspaceSnapshot(mergedWorkspace),
    remoteSnapshot: buildWorkspaceSnapshot({
      documents: remoteDocuments,
      activeDocumentId: typeof remoteWorkspace?.activeDocumentId === 'string'
        ? remoteWorkspace.activeDocumentId
        : ''
    })
  };
}

async function refreshWorkspaceFromServer() {
  if (!authState.authenticated || workspaceHydrating) {
    return null;
  }
  const remoteWorkspace = await requestWorkspace();
  const merged = getMergedWorkspaceStateFromRemote(remoteWorkspace || {});
  if (merged.mergedSnapshot && merged.mergedSnapshot !== merged.localSnapshot) {
    applyWorkspaceState(merged.mergedWorkspace);
  }
  if (Number.isFinite(remoteWorkspace?.updatedAt)) {
    authState.lastSyncedAt = new Date(Math.trunc(remoteWorkspace.updatedAt));
  }
  return merged;
}

function stopWorkspaceRefreshLoop() {
  if (workspaceRefreshTimer) {
    clearTimeout(workspaceRefreshTimer);
    workspaceRefreshTimer = null;
  }
  workspaceRefreshInFlight = false;
}

function requestWorkspaceRefreshFromActivity() {
  if (
    !authState.authenticated
    || workspaceHydrating
    || workspaceRefreshInFlight
    || workspaceSyncInFlight
    || workspaceSyncPending
  ) {
    return;
  }
  const now = Date.now();
  if (now - lastWorkspaceRefreshRequestAt < WORKSPACE_FOCUS_REFRESH_THROTTLE_MS) {
    return;
  }
  lastWorkspaceRefreshRequestAt = now;
  runWorkspaceRefreshLoop();
  void refreshWorkspaceFromServer().catch(() => {});
}

function runWorkspaceRefreshLoop() {
  if (!authState.authenticated) {
    return;
  }
  stopWorkspaceRefreshLoop();
  workspaceRefreshTimer = setTimeout(() => {
    workspaceRefreshTimer = null;
    void (async () => {
      if (
        workspaceHydrating
        || workspaceRefreshInFlight
        || workspaceSyncInFlight
        || workspaceSyncPending
        || !authState.authenticated
      ) {
        if (authState.authenticated) {
          runWorkspaceRefreshLoop();
        }
        return;
      }
      workspaceRefreshInFlight = true;
      try {
        await refreshWorkspaceFromServer();
      } catch (error) {
        // Polling failures should not interrupt editing or display state.
      } finally {
        workspaceRefreshInFlight = false;
        if (authState.authenticated) {
          runWorkspaceRefreshLoop();
        }
      }
    })();
  }, WORKSPACE_POLL_INTERVAL_MS);
}

function clearWorkspaceSyncQueue() {
  if (workspaceSyncTimer) {
    clearTimeout(workspaceSyncTimer);
    workspaceSyncTimer = null;
  }
  workspaceSyncPending = null;
  workspaceSyncInFlight = false;
}

function consumeAuthResultFromUrl() {
  if (typeof window === 'undefined' || !window.location) {
    return '';
  }
  let url;
  try {
    url = new URL(window.location.href);
  } catch (error) {
    return '';
  }
  const auth = url.searchParams.get('auth') || '';
  const reason = url.searchParams.get('reason') || '';
  if (!auth && !reason) {
    return '';
  }
  url.searchParams.delete('auth');
  url.searchParams.delete('reason');
  if (window.history && typeof window.history.replaceState === 'function') {
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    window.history.replaceState({}, document.title, nextUrl);
  }
  if (auth === 'success') {
    return '';
  }
  if (auth === 'failed') {
    return reason || 'failed';
  }
  return auth || reason;
}

function getAuthGateStatus(copy) {
  if (authState.loading) {
    return copy.authGateLoading;
  }
  if (authState.notice === 'session_unavailable') {
    return copy.authGateSessionUnavailable;
  }
  if (authState.notice === 'not_allowed') {
    return copy.authGateDenied;
  }
  if (
    authState.notice === 'state_mismatch'
    || authState.notice === 'invalid_grant'
    || authState.notice === 'redirect_uri_mismatch'
    || authState.notice === 'token_exchange_failed'
    || authState.notice === 'profile_fetch_failed'
    || authState.notice === 'profile_missing'
    || authState.notice === 'failed'
  ) {
    return copy.authGateFailed;
  }
  if (authState.notice === 'db_unavailable' || authState.notice === 'db_error') {
    return copy.authSyncError;
  }
  if (authState.notice === 'disabled' || !authState.enabled) {
    return copy.authGateUnavailable;
  }
  if (authState.syncError && authState.required && !authState.authenticated) {
    return authState.syncError;
  }
  return '';
}

function renderAuthGate() {
  const copy = i18n[state.language];
  const isVisible = authState.required && !authState.authenticated;
  const isLoading = authState.loading;
  if (app) {
    app.classList.toggle('auth-loading', isLoading);
    app.classList.toggle('auth-gated', isVisible);
  }
  if (!authGate) {
    return;
  }
  authGate.hidden = !(isLoading || isVisible);
  if (!isLoading && !isVisible) {
    return;
  }
  if (authGateEyebrow) {
    authGateEyebrow.textContent = copy.authGateEyebrow;
  }
  if (authGateTitle) {
    authGateTitle.textContent = copy.authGateTitle;
  }
  if (authGateMessage) {
    authGateMessage.textContent = copy.authGateMessage;
  }
  if (authGateGoogle) {
    setElementText(authGateGoogle, copy.authSignIn);
    authGateGoogle.disabled = authState.loading || !authState.enabled;
  }
  if (authGateStatus) {
    authGateStatus.textContent = getAuthGateStatus(copy);
  }
}

function syncAppAccessLock() {
  const isLocked = authState.required && !authState.authenticated;
  const isTeacherWorkflow = isTeacherWorkflowWorkflow(state.workflow);
  if (composePage) {
    composePage.toggleAttribute('inert', isLocked);
    composePage.setAttribute('aria-hidden', String(isLocked));
  }
  if (vocabularyPage) {
    vocabularyPage.toggleAttribute('inert', isLocked);
    vocabularyPage.setAttribute('aria-hidden', String(isLocked));
  }
  if (tutorPage) {
    tutorPage.toggleAttribute('inert', isLocked);
    tutorPage.setAttribute('aria-hidden', String(isLocked));
  }
  const readingPageEl = document.querySelector('#reading-page');
  if (readingPageEl) {
    readingPageEl.toggleAttribute('inert', isLocked);
    readingPageEl.setAttribute('aria-hidden', String(isLocked));
  }
  if (composerInput) {
    composerInput.readOnly = isLocked || state.mode === 'read' || (isTeacherWorkflow && state.mode === 'edit');
  }
}

function renderAuthControls() {
  updateReadingPage();
  const copy = i18n[state.language];
  const gateVisible = authState.required && !authState.authenticated;
  if (authGoogle) {
    setElementText(authGoogle, copy.authSignIn);
    authGoogle.disabled = authState.loading || !authState.enabled || authState.authenticated;
    authGoogle.hidden = gateVisible || Boolean(authState.authenticated) || !authState.enabled;
  }
  if (authLogout) {
    setElementText(authLogout, copy.authSignOut);
    authLogout.hidden = !authState.authenticated;
    authLogout.disabled = authState.loading;
  }
  if (authUser) {
    const isVisible = authState.authenticated && Boolean(authState.user);
    authUser.hidden = !isVisible;
    if (isVisible && authName) {
      const user = authState.user || {};
      authName.textContent = user.name || user.email || copy.authUserFallback;
      authName.title = user.email || user.name || '';
    }
    if (authAvatar) {
      const picture = authState.user?.picture || '';
      if (picture) {
        authAvatar.src = picture;
        authAvatar.alt = authState.user?.name || authState.user?.email || copy.authUserFallback;
        authAvatar.hidden = false;
      } else {
        authAvatar.removeAttribute('src');
        authAvatar.alt = '';
        authAvatar.hidden = true;
      }
    }
  }
  if (authSyncStatus) {
    let statusText = '';
    if (authState.loading) {
      statusText = '';
    } else if (!authState.enabled) {
      statusText = copy.authDisabled;
    } else if (!authState.authenticated) {
      statusText = authState.required ? '' : copy.authSyncLocal;
    } else if (authState.syncing) {
      statusText = copy.authSyncing;
    } else if (authState.syncError) {
      statusText = authState.syncError;
    } else if (authState.lastSyncedAt instanceof Date) {
      const formatted = formatShareTimestamp(authState.lastSyncedAt);
      statusText = formatted ? `${copy.authSynced}: ${formatted}` : copy.authSyncReady;
    } else {
      statusText = copy.authSyncReady;
    }
    authSyncStatus.textContent = statusText;
  }
  renderAuthGate();
  syncAppAccessLock();
}

function scheduleWorkspaceSync({ immediate = false, full = false } = {}) {
  if (!authState.authenticated || workspaceHydrating) {
    return;
  }
  const type = full || workspaceSyncPending?.type === 'workspace' ? 'workspace' : 'document';
  const payload = type === 'workspace' ? buildWorkspacePayload() : buildWorkspaceDocumentPayload();
  if (!payload) {
    return;
  }
  workspaceSyncPending = {
    type,
    payload
  };
  if (immediate) {
    if (workspaceSyncTimer) {
      clearTimeout(workspaceSyncTimer);
      workspaceSyncTimer = null;
    }
    void flushWorkspaceSync();
    return;
  }
  if (workspaceSyncTimer) {
    return;
  }
  workspaceSyncTimer = setTimeout(() => {
    workspaceSyncTimer = null;
    void flushWorkspaceSync();
  }, WORKSPACE_SYNC_DELAY_MS);
}

async function flushWorkspaceSync() {
  if (workspaceSyncInFlight || !workspaceSyncPending || !authState.authenticated) {
    return;
  }
  const pending = workspaceSyncPending;
  workspaceSyncPending = null;
  workspaceSyncInFlight = true;
  authState.syncing = true;
  authState.syncError = '';
  renderAuthControls();
  try {
    const result = pending.type === 'workspace'
      ? await requestWorkspaceUpdate(pending.payload)
      : await requestWorkspaceDocumentUpdate(pending.payload);
    if (pending.type === 'workspace') {
      clearWorkspaceDocumentDeletionMarkers(result?.workspace || null);
    }
    const updatedAt = Number.isFinite(result?.updatedAt) ? Math.trunc(result.updatedAt) : Date.now();
    authState.lastSyncedAt = new Date(updatedAt);
    authState.syncError = '';
  } catch (error) {
    authState.syncError = error?.message || i18n[state.language].authSyncError;
  } finally {
    authState.syncing = false;
    workspaceSyncInFlight = false;
    renderAuthControls();
    if (workspaceSyncPending) {
      if (workspaceSyncTimer) {
        clearTimeout(workspaceSyncTimer);
        workspaceSyncTimer = null;
      }
      void flushWorkspaceSync();
    }
  }
}

async function requestAuthSession() {
  const response = await fetch(AUTH_SESSION_ENDPOINT, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error('Auth session failed');
  }
  const data = await safeParseJson(response);
  return data && typeof data === 'object' ? data : {};
}

async function requestWorkspace() {
  const response = await fetch(WORKSPACE_ENDPOINT, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store'
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].authSyncError);
  }
  if (!data || typeof data.workspace !== 'object' || !data.workspace) {
    return null;
  }
  return data.workspace;
}

async function requestWorkspaceUpdate(workspace) {
  const response = await fetch(WORKSPACE_ENDPOINT, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace })
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].authSyncError);
  }
  return data;
}

async function requestWorkspaceDocumentUpdate(payload) {
  const response = await fetch(WORKSPACE_DOCUMENT_ENDPOINT, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].authSyncError);
  }
  return data;
}

async function requestWorkspaceDocumentDelete(documentId) {
  const normalized = typeof documentId === 'string' ? documentId.trim() : '';
  if (!normalized) {
    return null;
  }
  const response = await fetch(`${WORKSPACE_DOCUMENT_ENDPOINT}/${encodeURIComponent(normalized)}`, {
    method: 'DELETE',
    credentials: 'include'
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].authSyncError);
  }
  return data;
}

async function requestAuthLogout() {
  const response = await fetch(AUTH_LOGOUT_ENDPOINT, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'Logout failed');
  }
  return data;
}

async function hydrateAuthAndWorkspace() {
  authState.loading = true;
  authState.syncError = '';
  authState.lastSyncedAt = null;
  renderAuthControls();

  let session = null;
  try {
    session = await requestAuthSession();
  } catch (error) {
    authState.required = true;
    authState.enabled = false;
    authState.user = null;
    authState.authenticated = false;
    authState.notice = authState.notice || 'session_unavailable';
    authState.loading = false;
    renderAuthControls();
    clearWorkspaceSyncQueue();
    stopWorkspaceRefreshLoop();
    return false;
  }

  authState.required = Boolean(session?.required);
  authState.enabled = Boolean(session?.enabled);
  authState.user = normalizeAuthUser(session?.user);
  authState.authenticated = Boolean(session?.authenticated && authState.user);
  if (authState.authenticated) {
    authState.notice = '';
  }
  authState.loading = false;
  renderAuthControls();

  if (!authState.authenticated) {
    clearWorkspaceSyncQueue();
    stopWorkspaceRefreshLoop();
    if (authState.required) {
      return false;
    }
    ensureLocalStateLoaded();
    return true;
  }

  const hasScopedLocalWorkspace = Boolean(safeStorageGet(STORAGE_KEYS.documents));
  if (hasScopedLocalWorkspace) {
    ensureLocalStateLoaded();
  }

  try {
    const remoteWorkspace = await requestWorkspace();
    const remoteDocuments = normalizeDocumentEntries(remoteWorkspace?.documents);
    if (!hasScopedLocalWorkspace && remoteDocuments.length) {
      applyWorkspaceState(remoteWorkspace);
      localStateLoaded = true;
    } else {
      ensureLocalStateLoaded();
      const merged = getMergedWorkspaceStateFromRemote(remoteWorkspace || {});
      if (merged.mergedSnapshot && merged.mergedSnapshot !== merged.localSnapshot) {
        applyWorkspaceState(merged.mergedWorkspace);
      }
      if (!merged.remoteDocuments.length || (merged.mergedSnapshot && merged.mergedSnapshot !== merged.remoteSnapshot)) {
        scheduleWorkspaceSync({ immediate: true, full: true });
      }
    }

    const remoteUpdatedAt = Number.isFinite(remoteWorkspace?.updatedAt)
      ? Math.trunc(remoteWorkspace.updatedAt)
      : Date.now();
    authState.lastSyncedAt = new Date(remoteUpdatedAt);
    authState.syncError = '';
    renderAuthControls();
    runWorkspaceRefreshLoop();
  } catch (error) {
    ensureLocalStateLoaded();
    authState.syncError = error?.message || i18n[state.language].authSyncError;
    renderAuthControls();
  }
  return true;
}

async function fetchVocabFromApi() {
  if (!vocabApiAvailable) {
    return null;
  }
  try {
    const response = await fetch(VOCAB_API_ENDPOINT, { method: 'GET' });
    if (!response.ok) {
      if (response.status === 404 || response.status === 405) {
        vocabApiAvailable = false;
      }
      return null;
    }
    const data = await response.json();
    if (!Array.isArray(data?.items)) {
      return null;
    }
    return normalizeVocabEntries(data.items);
  } catch (error) {
    vocabApiAvailable = false;
    return null;
  }
}

async function hydrateVocabFromApi() {
  if (authState.authenticated || authState.required) {
    return;
  }
  if (state.documents.length > 1 || state.vocab.length) {
    return;
  }
  const items = await fetchVocabFromApi();
  if (items === null) {
    return;
  }
  state.vocab = items;
  persistActiveDocument();
  renderVocab();
}

async function persistVocabToApi(items) {
  if (authState.authenticated || authState.required) {
    return;
  }
  if (!vocabApiAvailable) {
    return;
  }
  try {
    const response = await fetch(VOCAB_API_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ items })
    });
    if (!response.ok && (response.status === 404 || response.status === 405)) {
      vocabApiAvailable = false;
    }
  } catch (error) {
    vocabApiAvailable = false;
  }
}

async function deleteVocabEntryFromApi(entry) {
  if (authState.authenticated || authState.required) {
    return;
  }
  if (!vocabApiAvailable) {
    return;
  }
  try {
    const response = await fetch(VOCAB_API_ENDPOINT, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ entry })
    });
    if (!response.ok && (response.status === 404 || response.status === 405)) {
      vocabApiAvailable = false;
    }
  } catch (error) {
    vocabApiAvailable = false;
  }
}

function enqueueVocabDelete(entry) {
  const normalized = normalizeVocabEntries([entry])[0];
  if (!normalized) {
    return;
  }
  enqueueVocabApiTask(() => deleteVocabEntryFromApi(normalized));
}

function createDocument({
  title = getDefaultDocumentTitle(),
  text = '',
  images = [],
  vocab = [],
  questions = [],
  correctionsBaseText = text,
  proofreadContent = '',
  proofreadUpdatedAt = null,
  workflow = null,
  isSaved = false,
  createdAt = null,
  updatedAt = null
} = {}) {
  const now = Date.now();
  const normalizedProofreadUpdatedAt = Number.isFinite(proofreadUpdatedAt)
    ? Math.trunc(proofreadUpdatedAt)
    : null;
  const normalizedCreatedAt = Number.isFinite(createdAt) ? Math.trunc(createdAt) : now;
  const normalizedUpdatedAt = Number.isFinite(updatedAt) ? Math.trunc(updatedAt) : normalizedCreatedAt;
  return {
    id: generateDocumentId(),
    title,
    text,
    images: normalizeDocumentImages(images),
    vocab: normalizeVocabEntries(vocab),
    questions: normalizeQuestionEntries(questions),
    correctionsBaseText: normalizeCorrectionsBaseText(correctionsBaseText, text),
    proofreadContent: typeof proofreadContent === 'string' ? proofreadContent : '',
    proofreadUpdatedAt: normalizedProofreadUpdatedAt,
    workflow: normalizeDocumentWorkflow(workflow),
    isSaved,
    createdAt: normalizedCreatedAt,
    updatedAt: normalizedUpdatedAt
  };
}

function applyDocumentToState(doc) {
  state.documentId = doc.id;
  state.title = doc.title || '';
  state.text = doc.text || '';
  state.images = normalizeDocumentImages(doc.images);
  state.vocab = normalizeVocabEntries(doc.vocab);
  state.questions = normalizeQuestionEntries(doc.questions);
  state.correctionsBaseText = normalizeCorrectionsBaseText(doc.correctionsBaseText, state.text);
  state.workflow = normalizeDocumentWorkflow(doc?.workflow);
  enforceWorkflowModeRules();
}

function hydrateProofreadFromDocument(doc, { reset = false } = {}) {
  if (reset) {
    setProofreadState({
      status: 'idle',
      content: '',
      error: '',
      updatedAt: null
    });
    return;
  }
  const content = typeof doc.proofreadContent === 'string' ? doc.proofreadContent : '';
  const updatedAt = Number.isFinite(doc.proofreadUpdatedAt)
    ? new Date(doc.proofreadUpdatedAt)
    : null;
  if (content) {
    setProofreadState({
      status: 'success',
      content,
      error: '',
      updatedAt
    });
  } else {
    setProofreadState({
      status: 'idle',
      content: '',
      error: '',
      updatedAt: null
    });
  }
}

function getActiveDocumentFromState() {
  return state.documents.find((entry) => entry.id === state.documentId) || null;
}

function isActiveDocumentSavedState() {
  return getActiveDocumentFromState()?.isSaved !== false;
}

function setActiveDocumentSavedState(isSaved) {
  const activeDocument = getActiveDocumentFromState();
  if (!activeDocument) {
    return;
  }
  activeDocument.isSaved = Boolean(isSaved);
}

function updateDocumentSaveControls() {
  if (!documentSave) {
    return;
  }
  const isSaved = isActiveDocumentSavedState();
  const copy = i18n[state.language];
  setElementText(documentSave, isSaved ? copy.documentSaved : copy.documentSave);
  documentSave.disabled = isSaved;
  if (documentTitleInput) {
    documentTitleInput.readOnly = isSaved;
    documentTitleInput.classList.toggle('is-read-only', isSaved);
  }
}

function hydrateShareFromDocument(doc) {
  shareState.sending = false;
  shareState.error = '';
  shareState.message = '';
  shareState.lastSharedAt = null;
  if (shareUserEmailInput) {
    shareUserEmailInput.value = '';
  }
  renderSharePanel();
}

function persistActiveDocument({
  updateList = false,
  normalize = false,
  markSaved = false
} = {}) {
  if (!state.documentId) {
    return;
  }
  const now = Date.now();
  const normalizedImages = normalizeDocumentImages(state.images);
  const normalizedVocab = normalize ? normalizeVocabEntries(state.vocab) : state.vocab;
  const normalizedQuestions = normalize ? normalizeQuestionEntries(state.questions) : state.questions;
  const normalizedWorkflow = normalizeDocumentWorkflow(state.workflow);
  state.images = normalizedImages;
  if (normalize) {
    state.vocab = normalizedVocab;
    state.questions = normalizedQuestions;
    state.workflow = normalizedWorkflow;
  }

  const index = state.documents.findIndex((doc) => doc.id === state.documentId);
  const hasProofread = proofreadState.status === 'success' && Boolean(proofreadState.content);
  const proofreadContent = hasProofread ? proofreadState.content : null;
  const proofreadUpdatedAt = hasProofread
    ? (proofreadState.updatedAt instanceof Date ? proofreadState.updatedAt.getTime() : now)
    : null;
  if (index === -1) {
    state.documents.unshift({
      id: state.documentId,
      title: state.title,
      text: state.text,
      images: normalizedImages,
      vocab: normalizedVocab,
      questions: normalizedQuestions,
      correctionsBaseText: normalizeCorrectionsBaseText(state.correctionsBaseText, state.text),
      proofreadContent: proofreadContent || '',
      proofreadUpdatedAt,
      workflow: normalizedWorkflow,
      isSaved: markSaved,
      createdAt: now,
      updatedAt: now
    });
  } else {
    const doc = state.documents[index];
    doc.title = state.title;
    doc.text = state.text;
    doc.images = normalizedImages;
    doc.vocab = normalizedVocab;
    doc.questions = normalizedQuestions;
    doc.correctionsBaseText = normalizeCorrectionsBaseText(state.correctionsBaseText, state.text);
    doc.workflow = normalizedWorkflow;
    if (hasProofread) {
      doc.proofreadContent = proofreadContent || '';
      doc.proofreadUpdatedAt = proofreadUpdatedAt;
    }
    if (markSaved) {
      doc.isSaved = true;
    }
    doc.updatedAt = now;
  }

  saveDocumentsToStorage();
  safeStorageSet(STORAGE_KEYS.activeDocument, state.documentId);

  if (updateList) {
    renderDocumentList();
    updateDocumentSaveControls();
    renderVocabularyPage();
  }
}

function setActiveDocument(doc, { resetProofread = false } = {}) {
  editingVocabIndex = null;
  applyDocumentToState(doc);
  safeStorageSet(STORAGE_KEYS.activeDocument, state.documentId);
  if (documentTitleInput && documentTitleInput.value !== state.title) {
    documentTitleInput.value = state.title;
  }
  composerInput.value = state.text;
  imageGalleryState.dragActive = false;
  imageGalleryState.status = 'idle';
  imageGalleryState.message = '';
  renderPreview();
  renderImageGallery();
  renderCorrections();
  renderVocab();
  renderQuestions();
  hydrateProofreadFromDocument(doc, { reset: resetProofread });
  hydrateShareFromDocument(doc);
  renderUI();
  clearActiveHover();
  hideTooltip();
  hideSelectionTooltip();
}

function buildLegacyDocument() {
  const storedEntry = safeStorageGet(STORAGE_KEYS.entry);
  const legacyVocab = loadVocabFromStorage();
  const legacyQuestions = loadQuestionsFromStorage();
  if (!storedEntry && !legacyVocab.length && !legacyQuestions.length) {
    return null;
  }
  return {
    id: generateDocumentId(),
    title: '',
    text: storedEntry || defaultText,
    images: [],
    correctionsBaseText: storedEntry || defaultText,
    vocab: legacyVocab,
    questions: legacyQuestions,
    proofreadContent: '',
    proofreadUpdatedAt: null,
    isSaved: true,
    workflow: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

function loadState() {
  workspaceDeletedDocumentIds = loadWorkspaceDeletedDocumentIds();
  const storedDocuments = getWorkspaceFilteredDocuments(loadDocumentsFromStorage());
  if (storedDocuments.length) {
    state.documents = storedDocuments;
  } else {
    const legacyDocument = buildLegacyDocument();
    state.documents = legacyDocument ? [legacyDocument] : [createDocument({ text: defaultText })];
    saveDocumentsToStorage();
  }

  const storedActiveId = safeStorageGet(STORAGE_KEYS.activeDocument);
  const activeDocument = storedActiveId
    ? state.documents.find((doc) => doc.id === storedActiveId)
    : null;
  setActiveDocument(activeDocument || state.documents[0], { resetProofread: false });
}

function ensureLocalStateLoaded() {
  if (localStateLoaded) {
    return;
  }
  loadState();
  localStateLoaded = true;
}

function saveEntry() {
  persistActiveDocument();
}

function saveVocab({ persist = true } = {}) {
  const normalized = normalizeVocabEntries(state.vocab);
  state.vocab = normalized;
  setActiveDocumentSavedState(false);
  updateDocumentSaveControls();
  persistActiveDocument();
  renderVocabularyPage();
  if (!persist) {
    return;
  }
  enqueueVocabApiTask(() => persistVocabToApi(normalized));
}

function saveQuestions() {
  const normalized = normalizeQuestionEntries(state.questions);
  state.questions = normalized;
  setActiveDocumentSavedState(false);
  updateDocumentSaveControls();
  persistActiveDocument();
}

function generateTutorId(prefix = 'tutor') {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

function getTutorAudioMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  return TUTOR_AUDIO_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(source) {
  const value = typeof source === 'string' ? source : '';
  const match = value.match(/^data:([^;,]+(?:;\s*codecs=[^;,]+)?);base64,(.+)$/s);
  if (!match) {
    return null;
  }
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: match[1] || 'audio/webm' });
  } catch (error) {
    return null;
  }
}

function openTutorAudioDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const request = indexedDB.open(TUTOR_INDEXED_DB_NAME, TUTOR_INDEXED_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(TUTOR_AUDIO_STORE)) {
        db.createObjectStore(TUTOR_AUDIO_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function putTutorAudioBlob(clip, blob) {
  const db = await openTutorAudioDb();
  if (!db || !clip?.sessionId || !clip?.id || !(blob instanceof Blob)) {
    return false;
  }
  return await new Promise((resolve) => {
    const transaction = db.transaction(TUTOR_AUDIO_STORE, 'readwrite');
    const store = transaction.objectStore(TUTOR_AUDIO_STORE);
    store.put({
      key: `${clip.sessionId}:${clip.id}`,
      sessionId: clip.sessionId,
      clipId: clip.id,
      blob,
      updatedAt: Date.now()
    });
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => resolve(false);
  }).finally(() => db.close());
}

async function getTutorAudioBlob(clip) {
  const db = await openTutorAudioDb();
  if (!db || !clip?.sessionId || !clip?.id) {
    return null;
  }
  return await new Promise((resolve) => {
    const transaction = db.transaction(TUTOR_AUDIO_STORE, 'readonly');
    const store = transaction.objectStore(TUTOR_AUDIO_STORE);
    const request = store.get(`${clip.sessionId}:${clip.id}`);
    request.onsuccess = () => resolve(request.result?.blob instanceof Blob ? request.result.blob : null);
    request.onerror = () => resolve(null);
  }).finally(() => db.close());
}

async function deleteTutorAudioExcept(keepKeys) {
  const db = await openTutorAudioDb();
  if (!db) {
    return;
  }
  await new Promise((resolve) => {
    const transaction = db.transaction(TUTOR_AUDIO_STORE, 'readwrite');
    const store = transaction.objectStore(TUTOR_AUDIO_STORE);
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        return;
      }
      if (!keepKeys.has(cursor.key)) {
        cursor.delete();
      }
      cursor.continue();
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  }).finally(() => db.close());
}

async function clearTutorAudioDb() {
  const db = await openTutorAudioDb();
  if (!db) {
    return;
  }
  await new Promise((resolve) => {
    const transaction = db.transaction(TUTOR_AUDIO_STORE, 'readwrite');
    transaction.objectStore(TUTOR_AUDIO_STORE).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  }).finally(() => db.close());
}

function loadTutorSessionsFromStorage() {
  const stored = safeStorageGet(STORAGE_KEYS.tutorSessions);
  if (!stored) {
    return { sessions: [], audioClips: [] };
  }
  try {
    const parsed = JSON.parse(stored);
    if (Array.isArray(parsed)) {
      return { sessions: normalizeTutorSessions(parsed), audioClips: [] };
    }
    return {
      sessions: normalizeTutorSessions(parsed?.sessions),
      audioClips: normalizeTutorAudioClips(parsed?.audioClips)
    };
  } catch (error) {
    return { sessions: [], audioClips: [] };
  }
}

function loadTutorProfileFromStorage() {
  const stored = safeStorageGet(STORAGE_KEYS.tutorProfile);
  if (!stored) {
    return normalizeTutorProfile({});
  }
  try {
    return normalizeTutorProfile(JSON.parse(stored));
  } catch (error) {
    return normalizeTutorProfile({});
  }
}

function loadTutorSpeechRateFromStorage() {
  return normalizeTutorSpeechRate(safeStorageGet(STORAGE_KEYS.tutorSpeechRate));
}

function saveTutorSpeechRateToStorage() {
  safeStorageSet(STORAGE_KEYS.tutorSpeechRate, String(normalizeTutorSpeechRate(tutorState.speechRate)));
}

function formatTutorSpeechRate(value) {
  return `${normalizeTutorSpeechRate(value).toFixed(2)}x`;
}

function loadTutorVoiceFromStorage() {
  const stored = safeStorageGet(STORAGE_KEYS.tutorVoice);
  tutorState.voicePreferenceExplicit = Boolean(stored);
  return normalizeTutorVoice(stored);
}

function saveTutorVoiceToStorage() {
  const voice = normalizeTutorVoice(tutorState.voice);
  tutorState.voice = voice;
  safeStorageSet(STORAGE_KEYS.tutorVoice, voice);
}

function normalizeTutorV2TranscriptionMode(value) {
  return ['auto', 'ja', 'en'].includes(value) ? value : 'auto';
}

function loadTutorTranscriptionLanguageFromStorage() {
  return normalizeTutorV2TranscriptionMode(safeStorageGet(STORAGE_KEYS.tutorTranscriptionLanguage));
}

function saveTutorTranscriptionLanguageToStorage() {
  const language = normalizeTutorV2TranscriptionMode(tutorState.transcriptionLanguage);
  tutorState.transcriptionLanguage = language;
  safeStorageSet(STORAGE_KEYS.tutorTranscriptionLanguage, language);
}

function normalizeTutorV2Mode(value) {
  return ['guided', 'scenario', 'pronunciation', 'free'].includes(value) ? value : 'guided';
}

function normalizeTutorV2Duration(value) {
  const duration = Math.trunc(Number(value) || 12);
  return Math.max(5, Math.min(30, duration));
}

function loadTutorV2PreferencesFromStorage() {
  tutorState.avatarId = normalizeTutorAvatarId(safeStorageGet(STORAGE_KEYS.tutorAvatarId));
  tutorState.avatarMotion = normalizeTutorAvatarMotion(safeStorageGet(STORAGE_KEYS.tutorAvatarMotion));
  tutorState.mode = normalizeTutorV2Mode(safeStorageGet(STORAGE_KEYS.tutorV2Mode));
  tutorState.durationMinutes = normalizeTutorV2Duration(safeStorageGet(STORAGE_KEYS.tutorV2Duration));
  tutorState.externalSpeechConsent = safeStorageGet(STORAGE_KEYS.tutorV2Consent) === '1';
}

function saveTutorV2PreferencesToStorage() {
  safeStorageSet(STORAGE_KEYS.tutorAvatarId, normalizeTutorAvatarId(tutorState.avatarId));
  safeStorageSet(STORAGE_KEYS.tutorAvatarMotion, normalizeTutorAvatarMotion(tutorState.avatarMotion));
  safeStorageSet(STORAGE_KEYS.tutorV2Mode, normalizeTutorV2Mode(tutorState.mode));
  safeStorageSet(STORAGE_KEYS.tutorV2Duration, String(normalizeTutorV2Duration(tutorState.durationMinutes)));
  safeStorageSet(STORAGE_KEYS.tutorV2Consent, tutorState.externalSpeechConsent ? '1' : '0');
}

function loadTutorVocabularyLevelFromStorage() {
  return normalizeTutorVocabularyLevel(safeStorageGet(STORAGE_KEYS.tutorVocabularyLevel));
}

function saveTutorVocabularyLevelToStorage() {
  const vocabularyLevel = normalizeTutorVocabularyLevel(tutorState.vocabularyLevel);
  tutorState.vocabularyLevel = vocabularyLevel;
  tutorState.profile = normalizeTutorProfile({
    ...tutorState.profile,
    vocabularyLevel,
    updatedAt: Date.now()
  });
  safeStorageSet(STORAGE_KEYS.tutorVocabularyLevel, vocabularyLevel);
  safeStorageSet(STORAGE_KEYS.tutorProfile, JSON.stringify(tutorState.profile));
}

function applyTutorState({ sessions = [], profile = null, audioClips = [] } = {}) {
  const pruned = pruneTutorStorage(sessions, audioClips);
  const sourceProfile = profile && typeof profile === 'object' ? profile : tutorState.profile;
  const vocabularyLevel = sourceProfile?.vocabularyLevel
    ? normalizeTutorVocabularyLevel(sourceProfile.vocabularyLevel)
    : normalizeTutorVocabularyLevel(tutorState.vocabularyLevel);
  tutorState.sessions = pruned.sessions;
  tutorState.audioClips = pruned.audioClips;
  tutorState.vocabularyLevel = vocabularyLevel;
  tutorState.profile = normalizeTutorProfile({
    ...sourceProfile,
    vocabularyLevel
  });
  safeStorageSet(STORAGE_KEYS.tutorVocabularyLevel, vocabularyLevel);
  renderTutor();
}

async function hydrateTutorState() {
  tutorState.speechRate = loadTutorSpeechRateFromStorage();
  tutorState.voice = loadTutorVoiceFromStorage();
  tutorState.transcriptionLanguage = loadTutorTranscriptionLanguageFromStorage();
  tutorState.vocabularyLevel = loadTutorVocabularyLevelFromStorage();
  loadTutorV2PreferencesFromStorage();
  if (authState.authenticated) {
    try {
      const remote = await requestTutorSessions();
      applyTutorState(remote || {});
    } catch (error) {
      tutorState.syncError = error?.message || '';
    }
  } else {
    const local = loadTutorSessionsFromStorage();
    const localProfile = loadTutorProfileFromStorage();
    applyTutorState({
      ...local,
      profile: {
        ...localProfile,
        vocabularyLevel: tutorState.vocabularyLevel
      }
    });
  }
  await hydrateTutorV2State();
}

function applyTutorV2Preferences(preferences = {}) {
  if (!preferences || typeof preferences !== 'object') return;
  tutorState.avatarId = normalizeTutorAvatarId(preferences.avatarId ?? tutorState.avatarId);
  tutorState.avatarMotion = normalizeTutorAvatarMotion(preferences.avatarMotion ?? tutorState.avatarMotion);
  tutorState.mode = normalizeTutorV2Mode(preferences.mode ?? tutorState.mode);
  tutorState.durationMinutes = normalizeTutorV2Duration(preferences.durationMinutes ?? tutorState.durationMinutes);
  tutorState.speechRate = normalizeTutorSpeechRate(preferences.speechRate ?? tutorState.speechRate);
  tutorState.voice = normalizeTutorVoice(preferences.voice ?? tutorState.voice);
  tutorState.transcriptionLanguage = normalizeTutorV2TranscriptionMode(
    preferences.transcriptionMode ?? tutorState.transcriptionLanguage
  );
  tutorState.vocabularyLevel = normalizeTutorVocabularyLevel(
    preferences.contentCeiling ?? tutorState.vocabularyLevel
  );
  tutorState.externalSpeechConsent = Boolean(preferences.externalSpeechConsent);
  if (typeof preferences.topic === 'string' && !tutorState.topic) {
    tutorState.topic = preferences.topic;
  }
  saveTutorSpeechRateToStorage();
  saveTutorVoiceToStorage();
  saveTutorTranscriptionLanguageToStorage();
  saveTutorVocabularyLevelToStorage();
  saveTutorV2PreferencesToStorage();
}

function applyTutorV2Today(payload = {}) {
  tutorState.learningPlan = payload.learningPlan || null;
  tutorState.learningMetrics = payload.learningMetrics || null;
  tutorState.voiceModel = payload.voiceModel || tutorState.voiceModel;
  tutorState.mission = normalizeTutorV2Mission(payload.mission || {});
  tutorState.speakingProfile = normalizeSpeakingProfile(payload.profile || tutorState.speakingProfile, tutorState.profile);
  tutorState.dueReviews = Array.isArray(payload.dueReviews) ? payload.dueReviews : [];
  tutorState.diagnosticRecommended = Boolean(payload.diagnosticRecommended);
  tutorState.resumeBaselineId = payload.resumeBaselineId || '';
  applyTutorV2Preferences(payload.preferences || {});
}

async function hydrateTutorV2State() {
  const actorKey = authState.authenticated && authState.user?.id
    ? `user:${authState.user.id}`
    : 'local';
  try {
    if (safeStorageGet(STORAGE_KEYS.tutorV2LegacyImported) !== actorKey) {
      await importTutorV2LegacyHistory({
        profile: tutorState.profile,
        sessions: tutorState.sessions,
        preferences: getTutorV2PreferencePayload()
      });
      safeStorageSet(STORAGE_KEYS.tutorV2LegacyImported, actorKey);
    }
    const [today, progress, sessionHistory] = await Promise.all([
      getTutorV2Today(),
      getTutorV2Progress(),
      listTutorV2Sessions()
    ]);
    applyTutorV2Today(today || {});
    tutorState.progress = progress || null;
    tutorState.v2Sessions = normalizeTutorV2SessionList(sessionHistory);
    if (progress?.profile) {
      tutorState.speakingProfile = normalizeSpeakingProfile(progress.profile, tutorState.profile);
    }
    tutorState.syncError = '';
  } catch (error) {
    tutorState.syncError = error?.message || '';
    tutorState.mission = tutorState.mission || normalizeTutorV2Mission({
      title: 'Everyday Japanese',
      objective: 'Sustain a short Japanese exchange.',
      mode: tutorState.mode,
      durationMinutes: tutorState.durationMinutes,
      level: 'A1',
      targetSkillIds: ['a1.simple-questions']
    });
  }
  renderTutor();
}

async function prepareLocalTutorAudioClips(audioClips) {
  const nextClips = [];
  for (const clip of normalizeTutorAudioClips(audioClips)) {
    if (clip.src.startsWith('data:audio/')) {
      const blob = dataUrlToBlob(clip.src);
      if (blob && await putTutorAudioBlob(clip, blob)) {
        nextClips.push({
          ...clip,
          src: `idb://${clip.sessionId}/${clip.id}`
        });
        continue;
      }
    }
    nextClips.push(clip);
  }
  return nextClips;
}

async function persistTutorState() {
  const pruned = pruneTutorStorage(tutorState.sessions, tutorState.audioClips);
  tutorState.sessions = pruned.sessions;
  tutorState.audioClips = pruned.audioClips;
  tutorState.vocabularyLevel = normalizeTutorVocabularyLevel(tutorState.vocabularyLevel);
  tutorState.profile = normalizeTutorProfile({
    ...tutorState.profile,
    vocabularyLevel: tutorState.vocabularyLevel
  });
  renderTutor();

  if (authState.authenticated) {
    tutorState.syncing = true;
    renderTutor();
    try {
      const result = await requestTutorSessionsUpdate({
        sessions: tutorState.sessions,
        profile: tutorState.profile,
        audioClips: tutorState.audioClips
      });
      tutorState.sessions = normalizeTutorSessions(result?.sessions || tutorState.sessions);
      tutorState.profile = normalizeTutorProfile({
        ...(result?.profile || tutorState.profile),
        vocabularyLevel: tutorState.vocabularyLevel
      });
      tutorState.audioClips = normalizeTutorAudioClips(result?.audioClips || tutorState.audioClips);
      tutorState.syncError = '';
    } catch (error) {
      tutorState.syncError = error?.message || '';
    } finally {
      tutorState.syncing = false;
      renderTutor();
    }
    return;
  }

  const localClips = await prepareLocalTutorAudioClips(tutorState.audioClips);
  const localPruned = pruneTutorStorage(tutorState.sessions, localClips);
  tutorState.sessions = localPruned.sessions;
  tutorState.audioClips = localPruned.audioClips;
  safeStorageSet(STORAGE_KEYS.tutorSessions, JSON.stringify({
    sessions: tutorState.sessions,
    audioClips: tutorState.audioClips
  }));
  safeStorageSet(STORAGE_KEYS.tutorProfile, JSON.stringify(tutorState.profile));
  const keepKeys = new Set(tutorState.audioClips.map((clip) => `${clip.sessionId}:${clip.id}`));
  await deleteTutorAudioExcept(keepKeys);
  renderTutor();
}

async function clearTutorLogs() {
  tutorState.sessions = [];
  tutorState.v2Sessions = [];
  tutorState.audioClips = [];
  tutorState.transcriptTranslations.clear();
  tutorState.sessionHistoryError = '';
  tutorState.vocabularyLevel = normalizeTutorVocabularyLevel(tutorState.vocabularyLevel);
  tutorState.profile = normalizeTutorProfile({ vocabularyLevel: tutorState.vocabularyLevel });
  tutorState.currentSession = null;
  if (authState.authenticated) {
    try {
      await requestTutorSessionsDelete();
    } catch (error) {
      tutorState.syncError = error?.message || '';
    }
  }
  try {
    await deleteTutorV2Data();
    safeStorageSet(STORAGE_KEYS.tutorV2LegacyImported, '');
    tutorState.mission = null;
    tutorState.speakingProfile = normalizeSpeakingProfile({});
    tutorState.progress = null;
    tutorState.dueReviews = [];
    tutorState.blueprint = null;
    tutorState.activityState = null;
    tutorState.latestAssessment = null;
    tutorState.outcome = null;
  } catch (error) {
    tutorState.syncError = error?.message || '';
  }
  safeStorageSet(STORAGE_KEYS.tutorSessions, JSON.stringify({ sessions: [], audioClips: [] }));
  safeStorageSet(STORAGE_KEYS.tutorProfile, JSON.stringify(tutorState.profile));
  await clearTutorAudioDb();
  renderTutor();
}

function buildImageGalleryStatusMessage(copy, { addedCount = 0, skippedCount = 0, failedCount = 0 } = {}) {
  const parts = [];
  if (addedCount > 0) {
    parts.push(formatCopy(copy.imageGalleryAdded, { count: addedCount }));
  }
  if (skippedCount > 0) {
    parts.push(formatCopy(copy.imageGallerySkipped, { count: skippedCount }));
  }
  if (failedCount > 0) {
    parts.push(copy.imageGalleryProcessError);
  }
  return parts.join(' ').trim();
}

async function addImagesToActiveDocument(fileList) {
  const copy = i18n[state.language];
  const rawFiles = Array.from(fileList || []);
  if (!rawFiles.length) {
    if (imageGalleryInput) {
      imageGalleryInput.value = '';
    }
    return;
  }

  const imageFiles = rawFiles.filter((file) => String(file?.type || '').startsWith('image/'));
  const unsupportedCount = rawFiles.length - imageFiles.length;
  if (!imageFiles.length) {
    if (imageGalleryInput) {
      imageGalleryInput.value = '';
    }
    setImageGalleryStatus('error', copy.imageGalleryUnsupported);
    return;
  }

  const availableSlots = Math.max(0, MAX_IMAGES_PER_DOCUMENT - state.images.length);
  if (!availableSlots) {
    if (imageGalleryInput) {
      imageGalleryInput.value = '';
    }
    setImageGalleryStatus('error', formatCopy(copy.imageGalleryLimitReached, { count: MAX_IMAGES_PER_DOCUMENT }));
    return;
  }

  const queuedFiles = imageFiles.slice(0, availableSlots);
  const limitSkippedCount = Math.max(0, imageFiles.length - queuedFiles.length);
  setImageGalleryStatus('loading', formatCopy(copy.imageGalleryProcessing, { count: queuedFiles.length }));

  const nextImages = [];
  let failedCount = 0;
  for (const file of queuedFiles) {
    try {
      const processedImage = await processDocumentImageFile(file);
      if (processedImage) {
        nextImages.push(processedImage);
      } else {
        failedCount += 1;
      }
    } catch (error) {
      failedCount += 1;
    }
  }

  imageGalleryState.dragActive = false;
  const skippedCount = unsupportedCount + limitSkippedCount;
  if (nextImages.length) {
    state.images = normalizeDocumentImages([...state.images, ...nextImages]);
    setActiveDocumentSavedState(false);
    updateDocumentSaveControls();
    persistActiveDocument();
  }

  const statusMessage = buildImageGalleryStatusMessage(copy, {
    addedCount: nextImages.length,
    skippedCount,
    failedCount
  });
  if (nextImages.length) {
    setImageGalleryStatus('success', statusMessage);
  } else if (failedCount > 0) {
    setImageGalleryStatus('error', statusMessage || copy.imageGalleryProcessError);
  } else if (skippedCount > 0) {
    setImageGalleryStatus('error', statusMessage || formatCopy(copy.imageGalleryLimitReached, { count: MAX_IMAGES_PER_DOCUMENT }));
  } else {
    setImageGalleryStatus('error', copy.imageGalleryUnsupported);
  }

  if (imageGalleryInput) {
    imageGalleryInput.value = '';
  }
}

function removeImageFromActiveDocument(imageId) {
  if (!imageId) {
    return;
  }
  const nextImages = state.images.filter((image) => image.id !== imageId);
  if (nextImages.length === state.images.length) {
    return;
  }
  state.images = nextImages;
  setActiveDocumentSavedState(false);
  updateDocumentSaveControls();
  persistActiveDocument();
  if (imageGalleryState.activeImageId === imageId) {
    closeImageLightbox();
  }
  setImageGalleryStatus('idle', '');
}

function deleteDocumentById(targetDocumentId = state.documentId) {
  if (!targetDocumentId || !state.documents.length) {
    return;
  }
  const index = state.documents.findIndex((doc) => doc.id === targetDocumentId);
  if (index === -1) {
    return;
  }
  const isActive = state.documentId === targetDocumentId;
  markWorkspaceDocumentDeleted(targetDocumentId);
  state.documents.splice(index, 1);
  if (!state.documents.length) {
    state.documents = [createDocument()];
  }
  saveDocumentsToStorage({ syncServer: false });
  if (authState.authenticated) {
    void requestWorkspaceDocumentDelete(targetDocumentId)
      .then((result) => {
        const updatedAt = Number.isFinite(result?.updatedAt) ? Math.trunc(result.updatedAt) : Date.now();
        authState.lastSyncedAt = new Date(updatedAt);
        authState.syncError = '';
        renderAuthControls();
      })
      .catch((error) => {
        authState.syncError = error?.message || i18n[state.language].authSyncError;
        renderAuthControls();
      });
  }
  if (!isActive) {
    renderDocumentList();
    return;
  }
  const nextIndex = Math.min(index, state.documents.length - 1);
  setActiveDocument(state.documents[nextIndex]);
}

function deleteActiveDocument() {
  deleteDocumentById(state.documentId);
}

function buildDictionaryMeaning(entry) {
  return entry.senses?.[0]?.english_definitions?.slice(0, 3).join('; ') || '';
}

async function fetchDictionaryEntries(word) {
  const normalized = normalizeLookupWord(word);
  if (!normalized) {
    return { entries: [], failed: false };
  }
  const proxyUrl = `${PROXY_DICT_ENDPOINT}${encodeURIComponent(normalized)}`;
  logDictionaryDebug('fetch:start', { query: word, normalized, proxyUrl });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LOOKUP_REQUEST_TIMEOUT_MS);
  try {
    const result = await fetchJson(proxyUrl, controller.signal);
    const entries = Array.isArray(result?.data?.data) ? result.data.data : [];
    const failed = !result?.ok || result?.data?.lookupStatus === 'error';
    logDictionaryDebug('fetch:done', {
      query: word,
      normalized,
      count: entries.length,
      failed
    });
    return { entries, failed };
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildLookupOutcome(status, entry = null) {
  return { status, entry };
}

async function lookupWord(word) {
  if (!hasKanji(word)) {
    return buildLookupOutcome('miss');
  }
  const lookupResult = await fetchDictionaryEntries(word);
  const lookupEntries = lookupResult.entries;
  if (!lookupEntries.length) {
    logDictionaryDebug('lookup:kanji:none', { query: word });
    return buildLookupOutcome(lookupResult.failed ? 'error' : 'miss');
  }
  const selection = selectBestEntry(lookupEntries, word);
  if (!selection) {
    logDictionaryDebug('lookup:kanji:no-selection', {
      query: word,
      candidates: lookupEntries.length
    });
    return buildLookupOutcome('miss');
  }
  const { entry, form } = selection;
  if (!entry || !form) {
    logDictionaryDebug('lookup:kanji:invalid-selection', { query: word });
    return buildLookupOutcome('miss');
  }
  const reading = form.reading || '';
  const resolvedWord = form.word || word;
  const result = {
    word: resolvedWord,
    reading,
    meaning: buildDictionaryMeaning(entry),
    exact: selection.exact !== false
  };
  logDictionaryDebug('lookup:kanji:selected', {
    query: word,
    resolvedWord: result.word,
    reading: result.reading,
    exact: result.exact,
    hasMeaning: Boolean(result.meaning)
  });

  return buildLookupOutcome('hit', result);
}

function pickBestFormForKana(entry, query) {
  const kanaQuery = toHiragana(query);
  if (!kanaQuery) {
    return null;
  }
  const forms = Array.isArray(entry?.japanese) ? entry.japanese : [];
  let best = null;
  let bestScore = -1;

  for (let i = 0; i < forms.length; i += 1) {
    const form = forms[i];
    if (!form || typeof form !== 'object') {
      continue;
    }
    const word = typeof form.word === 'string' ? form.word : '';
    const reading = typeof form.reading === 'string' ? form.reading : '';
    const fallbackReading = !hasKanji(word) && hasKana(word) ? word : '';
    const readingKana = toHiragana(reading || fallbackReading);
    let score = -1;
    let exact = false;
    if (word === query) {
      score = hasKanji(word) ? 240 : 220;
      exact = true;
    }
    if (readingKana && readingKana === kanaQuery) {
      score = Math.max(score, hasKanji(word) ? 250 : 225);
      exact = true;
    } else if (readingKana && readingKana.startsWith(kanaQuery)) {
      score = Math.max(score, 120);
    } else if (kanaQuery && readingKana && kanaQuery.startsWith(readingKana)) {
      score = Math.max(score, 110);
    }
    if (score < 0) {
      continue;
    }
    if (reading || fallbackReading) score += 3;
    if (score > bestScore) {
      bestScore = score;
      best = {
        word: word || reading || query,
        reading: reading || fallbackReading,
        score,
        exact
      };
    }
  }
  return best;
}

async function lookupKanaWord(word) {
  const normalized = normalizeLookupWord(word);
  if (!normalized || !hasKana(normalized)) {
    return buildLookupOutcome('miss');
  }
  const lookupResult = await fetchDictionaryEntries(normalized);
  const lookupEntries = lookupResult.entries;
  if (!lookupEntries.length) {
    logDictionaryDebug('lookup:kana:none', { query: word, normalized });
    return buildLookupOutcome(lookupResult.failed ? 'error' : 'miss');
  }
  const kanaQuery = toHiragana(normalized);
  let best = null;
  let bestScore = -1;

  for (let i = 0; i < lookupEntries.length; i += 1) {
    const entry = lookupEntries[i];
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const matched = pickBestFormForKana(entry, normalized);
    if (!matched) {
      continue;
    }
    const meaning = buildDictionaryMeaning(entry);
    const score = matched.score + (meaning ? 3 : 0);
    if (score > bestScore) {
      best = { ...matched, meaning };
      bestScore = score;
      if (toHiragana(matched.reading) === kanaQuery) {
        break;
      }
    }
  }

  logDictionaryDebug('lookup:kana:selected', {
    query: word,
    normalized,
    resolvedWord: best?.word || '',
    reading: best?.reading || '',
    exact: best?.exact !== false,
    hasMeaning: Boolean(best?.meaning)
  });
  return best ? buildLookupOutcome('hit', best) : buildLookupOutcome('miss');
}

function selectBestEntry(entries, query) {
  if (!Array.isArray(entries) || !entries.length) {
    return null;
  }
  let best = null;
  let bestScore = -1;
  const normalizedQuery = normalizeLookupWord(query);
  if (!normalizedQuery) {
    return null;
  }

  entries.forEach((entry) => {
    (entry.japanese || []).forEach((form) => {
      const wordForm = normalizeLookupWord(form.word || '');
      const reading = typeof form.reading === 'string' ? form.reading : '';
      let score = -1;
      let exact = false;

      if (wordForm && wordForm === normalizedQuery) {
        score = 200;
        exact = true;
      } else if (!wordForm && reading === normalizedQuery) {
        score = 150;
        exact = true;
      } else if (wordForm && wordForm.startsWith(normalizedQuery)) {
        score = 120;
      } else if (normalizedQuery.startsWith(wordForm) && wordForm) {
        score = 110;
      } else if (reading && reading.startsWith(normalizedQuery)) {
        score = 90;
      } else if (normalizedQuery.startsWith(reading) && reading) {
        score = 80;
      }
      if (score < 0) {
        return;
      }
      if (reading) score += 5;
      if (buildDictionaryMeaning(entry)) score += 3;

      if (score > bestScore) {
        bestScore = score;
        best = { entry, form, exact };
      }
    });
  });

  if (!best) {
    return null;
  }
  return best;
}

async function fetchJson(url, signal) {
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      logDictionaryDebug('fetch:error-response', {
        url,
        status: response.status
      });
      return { ok: false, data: null };
    }
    return { ok: true, data: await response.json() };
  } catch (error) {
    logDictionaryDebug('fetch:error', {
      url,
      message: error?.message || 'Request failed'
    });
    return { ok: false, data: null };
  }
}

async function lookupDictionaryEntry(word) {
  const normalized = normalizeLookupWord(word);
  if (!normalized) {
    return buildLookupOutcome('miss');
  }
  if (hasKanji(normalized)) {
    return lookupWord(normalized);
  }
  if (hasKana(normalized)) {
    return lookupKanaWord(normalized);
  }
  const english = englishLookupQuery(normalized);
  if (english) {
    const result = await fetchDictionaryEntries(english);
    const choices = englishDictionaryChoices(result.entries, english);
    return choices.length ? buildLookupOutcome('hit', { ...choices[0], choices }) : buildLookupOutcome(result.failed ? 'error' : 'miss');
  }
  return buildLookupOutcome('miss');
}

function isLookupCoolingDown(word) {
  const normalized = normalizeLookupWord(word);
  if (!normalized || !lookupCooldownCache.has(normalized)) {
    return false;
  }
  const entry = lookupCooldownCache.get(normalized);
  if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= Date.now()) {
    lookupCooldownCache.delete(normalized);
    return false;
  }
  return true;
}

function cacheLookupCooldown(normalized, status) {
  normalized = normalizeLookupWord(normalized);
  if (!normalized) {
    return;
  }
  const ttl = status === 'error' ? LOOKUP_ERROR_TTL_MS : LOOKUP_MISS_TTL_MS;
  lookupCooldownCache.set(normalized, {
    status: status === 'error' ? 'error' : 'miss',
    expiresAt: Date.now() + ttl
  });
}

function scheduleLookupQueue(delayMs = 0) {
  if (lookupQueueTimer) {
    return;
  }
  lookupQueueTimer = setTimeout(() => {
    lookupQueueTimer = null;
    processLookupQueue();
  }, Math.max(0, delayMs));
}

function processLookupQueue() {
  if (lookupQueueTimer) {
    return;
  }
  while (activeLookupCount < LOOKUP_CONCURRENCY_LIMIT && lookupQueue.length) {
    const now = Date.now();
    const startDelay = Math.max(0, lastLookupStartAt + LOOKUP_START_INTERVAL_MS - now);
    if (startDelay > 0) {
      scheduleLookupQueue(startDelay);
      return;
    }
    const item = lookupQueue.shift();
    if (!item || !item.normalized) {
      continue;
    }
    const { normalized, resolve } = item;
    queuedLookups.delete(normalized);
    if (lookupCache.has(normalized) || isLookupCoolingDown(normalized)) {
      pendingLookups.delete(normalized);
      resolve(null);
      continue;
    }

    activeLookupCount += 1;
    lastLookupStartAt = Date.now();
    void lookupDictionaryEntry(normalized)
      .then((outcome) => {
        const result = outcome?.entry || null;
        if (result) {
          lookupCache.set(normalized, result);
          lookupCooldownCache.delete(normalized);
        } else {
          cacheLookupCooldown(normalized, outcome?.status || 'miss');
        }
        logDictionaryDebug('queue:resolved', {
          normalized,
          hit: Boolean(result),
          status: outcome?.status || 'miss',
          word: result?.word || '',
          exact: result?.exact !== false
        });
        if (result) {
          schedulePreviewRender();
        }
        resolve(result);
      })
      .catch((error) => {
        cacheLookupCooldown(normalized, 'error');
        logDictionaryDebug('queue:error', {
          normalized,
          message: error?.message || 'Lookup failed'
        });
        resolve(null);
      })
      .finally(() => {
        activeLookupCount = Math.max(0, activeLookupCount - 1);
        pendingLookups.delete(normalized);
        processLookupQueue();
      });
  }
}

function ensureLookup(word) {
  const normalized = normalizeLookupWord(word);
  if (!normalized || (!hasKanji(normalized) && !hasKana(normalized))) {
    return;
  }

  if (
    lookupCache.has(normalized)
    || isLookupCoolingDown(normalized)
    || pendingLookups.has(normalized)
    || queuedLookups.has(normalized)
  ) {
    return;
  }

  logDictionaryDebug('queue', { query: word, normalized });
  const lookupPromise = new Promise((resolve) => {
    lookupQueue.push({ normalized, resolve });
    queuedLookups.add(normalized);
    processLookupQueue();
  });
  pendingLookups.set(normalized, lookupPromise);
}

function resetPreviewLookupObserver() {
  if (previewLookupObserver) {
    previewLookupObserver.disconnect();
    previewLookupObserver = null;
  }
  previewLookupFallbackBudget = LOOKUP_INTERSECTION_FALLBACK_LIMIT;
}

function getPreviewLookupObserver() {
  if (previewLookupObserver || typeof IntersectionObserver !== 'function' || !preview) {
    return previewLookupObserver;
  }
  previewLookupObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) {
        return;
      }
      const target = entry.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      previewLookupObserver?.unobserve(target);
      const lookupWord = target.dataset.lookupWord || '';
      if (lookupWord) {
        ensureLookup(lookupWord);
      }
    });
  }, {
    root: preview,
    rootMargin: LOOKUP_VISIBLE_ROOT_MARGIN,
    threshold: 0
  });
  return previewLookupObserver;
}

function observePreviewLookupElement(element, lookupWord) {
  if (
    state.mode !== 'read'
    || !state.showFurigana
    || !(element instanceof HTMLElement)
  ) {
    return;
  }
  const normalized = normalizeLookupWord(lookupWord);
  if (
    !normalized
    || lookupCache.has(normalized)
    || isLookupCoolingDown(normalized)
    || pendingLookups.has(normalized)
    || queuedLookups.has(normalized)
  ) {
    return;
  }

  element.dataset.lookupWord = normalized;
  const observer = getPreviewLookupObserver();
  if (observer) {
    observer.observe(element);
    return;
  }

  if (previewLookupFallbackBudget <= 0) {
    return;
  }
  previewLookupFallbackBudget -= 1;
  ensureLookup(normalized);
}

function buildTokenElement(token, info, lookupWord) {
  const resolvedLookup = lookupWord || token;
  const base = document.createElement('span');
  base.className = 'token-base';

  const reading = info?.reading ? toHiragana(info.reading) : '';
  const segments = hasKanji(token) && reading
    ? splitTokenForFurigana(token, reading)
    : [{ type: 'plain', text: token }];

  segments.forEach((segment) => {
    if (segment.type === 'kanji' && segment.reading) {
      const ruby = document.createElement('ruby');
      const rb = document.createElement('span');
      rb.className = 'ruby-base';
      for (const char of segment.text) {
        const span = document.createElement('span');
        span.className = isKanji(char) ? 'kanji char' : 'char';
        if (isKanji(char)) {
          span.dataset.word = resolvedLookup;
          span.dataset.surface = token;
          span.dataset.reading = segment.reading;
        }
        span.textContent = char;
        rb.appendChild(span);
      }
      const rt = document.createElement('rt');
      rt.textContent = segment.reading;
      ruby.appendChild(rb);
      ruby.appendChild(rt);
      base.appendChild(ruby);
      return;
    }

    for (const char of segment.text) {
      const span = document.createElement('span');
      span.className = isKanji(char) ? 'kanji char' : 'char';
      if (isKanji(char)) {
        span.dataset.word = resolvedLookup;
        span.dataset.surface = token;
        span.dataset.reading = reading;
      }
      span.textContent = char;
      base.appendChild(span);
    }
  });

  return base;
}

function renderPreview() {
  resetPreviewLookupObserver();
  preview.replaceChildren();

  if (!state.text.trim()) {
    const placeholder = document.createElement('div');
    placeholder.className = 'vocab-empty';
    placeholder.textContent = i18n[state.language].previewEmpty;
    preview.appendChild(placeholder);
    return;
  }

  if (state.mode === 'read' && state.showFurigana && !kuromojiInitPromise && hasJapaneseChars(state.text)) {
    void initKuromoji();
  }

  const lines = state.text.split('\n');
  lines.forEach((line, index) => {
    const segments = getLineTokens(line);
    segments.forEach((segment) => {
      const raw = segment?.text ?? '';
      if (!raw) {
        return;
      }

      if (hasKanji(raw)) {
        const lookupWord = segment.lookup || normalizeLookupWord(raw);
        const info = lookupCache.get(lookupWord);
        const readingInfo = segment.reading ? { ...(info || {}), reading: segment.reading } : info;
        const tokenElement = buildTokenElement(raw, readingInfo, lookupWord);
        preview.appendChild(tokenElement);
        observePreviewLookupElement(tokenElement, lookupWord);
      } else {
        preview.appendChild(document.createTextNode(raw));
      }
    });

    if (index < lines.length - 1) {
      preview.appendChild(document.createElement('br'));
    }
  });
}

function getActiveGalleryImage() {
  const activeImageId = imageGalleryState.activeImageId;
  if (!activeImageId) {
    return null;
  }
  return state.images.find((image) => image.id === activeImageId) || null;
}

function formatImageMeta(image) {
  const parts = [];
  if (Number.isFinite(image?.width) && Number.isFinite(image?.height)) {
    parts.push(`${image.width} × ${image.height}`);
  }
  return parts.join(' · ');
}

function setImageGalleryStatus(status = 'idle', message = '') {
  imageGalleryState.status = status;
  imageGalleryState.message = message;
  renderImageGallery();
}

function openImageLightbox(imageId) {
  if (!imageId || !state.images.some((image) => image.id === imageId)) {
    return;
  }
  imageGalleryState.activeImageId = imageId;
  renderImageLightbox();
  requestAnimationFrame(() => {
    imageLightboxClose?.focus();
  });
}

function closeImageLightbox() {
  if (!imageGalleryState.activeImageId) {
    return;
  }
  imageGalleryState.activeImageId = '';
  renderImageLightbox();
}

function renderImageLightbox() {
  if (!imageLightbox || !imageLightboxImage || !imageLightboxCaption || !imageLightboxClose) {
    return;
  }
  const copy = i18n[state.language];
  const activeImage = getActiveGalleryImage();
  const isOpen = Boolean(activeImage);
  imageLightbox.hidden = !isOpen;
  imageLightbox.setAttribute('aria-hidden', String(!isOpen));
  document.body.classList.toggle('image-lightbox-open', isOpen);
  setElementText(imageLightboxClose, copy.imageLightboxClose);
  imageLightboxClose.setAttribute('aria-label', copy.imageLightboxClose);

  if (!isOpen) {
    imageLightboxImage.src = '';
    imageLightboxImage.alt = '';
    imageLightboxCaption.textContent = '';
    return;
  }

  const imageName = activeImage.name || copy.imageGalleryUntitled;
  const imageMeta = formatImageMeta(activeImage);
  imageLightboxImage.src = activeImage.src;
  imageLightboxImage.alt = imageName;
  imageLightboxCaption.textContent = imageMeta ? `${imageName} · ${imageMeta}` : imageName;
}

function renderImageGallery() {
  if (!imageGalleryGrid || !imageDropzone || !imageDropzoneCopy || !imageDropzoneStatus) {
    renderImageLightbox();
    return;
  }
  const copy = i18n[state.language];
  const isReadingMode = state.mode === 'read';
  const activeImage = getActiveGalleryImage();
  if (!activeImage && imageGalleryState.activeImageId) {
    imageGalleryState.activeImageId = '';
  }

  if (imageGalleryTitle) {
    imageGalleryTitle.textContent = copy.imageGalleryTitle;
  }
  if (imageGallerySubtitle) {
    imageGallerySubtitle.textContent = isReadingMode
      ? copy.imageGalleryReadOnlySubtitle
      : copy.imageGallerySubtitle;
  }
  if (imageGalleryBrowse) {
    setElementText(imageGalleryBrowse, copy.imageGalleryBrowse);
    imageGalleryBrowse.disabled = isReadingMode || imageGalleryState.status === 'loading';
    imageGalleryBrowse.hidden = isReadingMode;
  }
  imageDropzone.hidden = isReadingMode;
  imageDropzone.classList.toggle('is-dragging', imageGalleryState.dragActive);
  imageDropzone.disabled = isReadingMode || imageGalleryState.status === 'loading';
  imageDropzoneCopy.textContent = imageGalleryState.dragActive
    ? copy.imageGalleryDropActive
    : copy.imageGalleryDropHint;

  imageDropzoneStatus.textContent = imageGalleryState.message || '';
  imageDropzoneStatus.className = 'image-dropzone-status';
  if (imageGalleryState.status === 'loading') {
    imageDropzoneStatus.classList.add('is-loading');
  } else if (imageGalleryState.status === 'success') {
    imageDropzoneStatus.classList.add('is-success');
  } else if (imageGalleryState.status === 'error') {
    imageDropzoneStatus.classList.add('is-error');
  }

  imageGalleryGrid.replaceChildren();
  if (!state.images.length) {
    const empty = document.createElement('p');
    empty.className = 'image-gallery-empty';
    empty.textContent = copy.imageGalleryEmpty;
    imageGalleryGrid.appendChild(empty);
    renderImageLightbox();
    return;
  }

  state.images.forEach((image) => {
    const card = document.createElement('article');
    card.className = 'image-card';

    if (!isReadingMode) {
      const removeButton = document.createElement('button');
      removeButton.className = 'image-thumb-remove';
      removeButton.type = 'button';
      removeButton.dataset.imageId = image.id;
      removeButton.setAttribute('aria-label', `${copy.imageGalleryRemove}: ${image.name || copy.imageGalleryUntitled}`);
      removeButton.title = copy.imageGalleryRemove;
      removeButton.textContent = '×';
      card.appendChild(removeButton);
    }

    const thumbButton = document.createElement('button');
    thumbButton.className = 'image-thumb';
    thumbButton.type = 'button';
    thumbButton.dataset.imageId = image.id;
    thumbButton.setAttribute('aria-label', `${copy.imageGalleryZoom}: ${image.name || copy.imageGalleryUntitled}`);

    const previewShell = document.createElement('div');
    previewShell.className = 'image-thumb-preview';
    const previewImage = document.createElement('img');
    previewImage.src = image.src;
    previewImage.alt = image.name || copy.imageGalleryUntitled;
    previewShell.appendChild(previewImage);
    thumbButton.appendChild(previewShell);

    const meta = document.createElement('div');
    meta.className = 'image-thumb-meta';
    const name = document.createElement('div');
    name.className = 'image-thumb-name';
    name.textContent = image.name || copy.imageGalleryUntitled;
    const size = document.createElement('div');
    size.className = 'image-thumb-size';
    size.textContent = formatImageMeta(image);
    meta.appendChild(name);
    meta.appendChild(size);
    thumbButton.appendChild(meta);

    card.appendChild(thumbButton);
    imageGalleryGrid.appendChild(card);
  });

  renderImageLightbox();
}

async function renderSyntheticResultText(text, outputContainer = syntheticResult) {
  if (!outputContainer) {
    return;
  }
  const copy = i18n[state.language];
  const normalizedText = normalizeLineBreaks(sanitizeSyntheticText(text));
  const lines = normalizedText.split('\n');
  const requestedLookups = [];
  const requestedLookupKeys = new Set();

  if (!normalizedText.trim()) {
    const placeholder = document.createElement('div');
    placeholder.className = 'synthetic-result-empty';
    placeholder.textContent = copy.syntheticResultEmpty;
    outputContainer.appendChild(placeholder);
    return;
  }

  lines.forEach((line, lineIndex) => {
    const segments = getLineTokens(line);
    if (!segments.length) {
      if (lineIndex < lines.length - 1) {
        outputContainer.appendChild(document.createElement('br'));
      }
      return;
    }

    segments.forEach((segment) => {
      const raw = segment?.text ?? '';
      if (!raw) {
        return;
      }

      if (hasKanji(raw)) {
        const lookupWord = segment.lookup || normalizeLookupWord(raw);
        const info = segment.reading
          ? { ...((lookupWord ? lookupCache.get(lookupWord) : null) || {}), reading: segment.reading }
          : lookupWord ? lookupCache.get(lookupWord) : null;
        if (
          !segment.reading
          && lookupWord
          && !lookupCache.has(lookupWord)
          && !pendingLookups.has(lookupWord)
          && !isLookupCoolingDown(lookupWord)
          && requestedLookups.length < LOOKUP_SYNTHETIC_AUTO_LIMIT
          && !requestedLookupKeys.has(lookupWord)
        ) {
          requestedLookupKeys.add(lookupWord);
          ensureLookup(lookupWord);
          const pending = pendingLookups.get(lookupWord);
          if (pending) {
            requestedLookups.push(pending);
          }
        }
        outputContainer.appendChild(buildTokenElement(raw, info, lookupWord));
      } else {
        outputContainer.appendChild(document.createTextNode(raw));
      }
    });

    if (lineIndex < lines.length - 1) {
      outputContainer.appendChild(document.createElement('br'));
    }
  });

  if (!requestedLookups.length) {
    return;
  }

  try {
    await Promise.allSettled(requestedLookups);
    if (syntheticDocumentState.text === text) {
      renderSyntheticGeneratorPanel();
    }
  } catch (error) {
    // Ignore lookup errors for synthetic output.
  }
}

function sanitizeSyntheticText(text) {
  if (typeof text !== 'string') {
    return '';
  }

  return text.replace(/([一-龯々]+)\s*[\uff08(][\u3040-\u30FFー・゛゜\u3000\s]+[\uff09)]/g, '$1');
}

function normalizeLineBreaks(text) {
  return String(text || '').replace(/\r\n/g, '\n');
}

function hasTrackedCorrections() {
  return normalizeLineBreaks(state.correctionsBaseText) !== normalizeLineBreaks(state.text);
}

function tokenizeCorrectionText(text) {
  if (!text) {
    return [];
  }
  if (!correctionSegmenter) {
    return Array.from(text);
  }
  const tokens = [];
  for (const part of correctionSegmenter.segment(text)) {
    if (!part || typeof part.segment !== 'string' || !part.segment) {
      continue;
    }
    tokens.push(part.segment);
  }
  return tokens;
}

function buildFallbackTokenDiffOperations(beforeTokens, afterTokens) {
  let prefix = 0;
  while (
    prefix < beforeTokens.length
    && prefix < afterTokens.length
    && beforeTokens[prefix] === afterTokens[prefix]
  ) {
    prefix += 1;
  }

  let beforeSuffix = beforeTokens.length - 1;
  let afterSuffix = afterTokens.length - 1;
  while (
    beforeSuffix >= prefix
    && afterSuffix >= prefix
    && beforeTokens[beforeSuffix] === afterTokens[afterSuffix]
  ) {
    beforeSuffix -= 1;
    afterSuffix -= 1;
  }

  const operations = [];
  for (let i = 0; i < prefix; i += 1) {
    operations.push({ type: 'equal', text: beforeTokens[i] });
  }
  for (let i = prefix; i <= beforeSuffix; i += 1) {
    operations.push({ type: 'delete', text: beforeTokens[i] });
  }
  for (let i = prefix; i <= afterSuffix; i += 1) {
    operations.push({ type: 'insert', text: afterTokens[i] });
  }
  for (let i = beforeSuffix + 1; i < beforeTokens.length; i += 1) {
    operations.push({ type: 'equal', text: beforeTokens[i] });
  }
  return operations;
}

function mergeCorrectionOperations(operations) {
  const merged = [];
  operations.forEach((operation) => {
    if (!operation || !operation.text) {
      return;
    }
    const previous = merged[merged.length - 1];
    if (previous && previous.type === operation.type) {
      previous.text += operation.text;
      return;
    }
    merged.push({ type: operation.type, text: operation.text });
  });
  return merged;
}

function buildTokenDiffOperations(beforeTokens, afterTokens) {
  const n = beforeTokens.length;
  const m = afterTokens.length;
  const maxCells = 300000;
  if (n * m > maxCells) {
    return buildFallbackTokenDiffOperations(beforeTokens, afterTokens);
  }

  const matrix = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (beforeTokens[i] === afterTokens[j]) {
        matrix[i][j] = matrix[i + 1][j + 1] + 1;
      } else {
        matrix[i][j] = Math.max(matrix[i + 1][j], matrix[i][j + 1]);
      }
    }
  }

  const operations = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeTokens[i] === afterTokens[j]) {
      operations.push({ type: 'equal', text: beforeTokens[i] });
      i += 1;
      j += 1;
      continue;
    }
    if (matrix[i + 1][j] >= matrix[i][j + 1]) {
      operations.push({ type: 'delete', text: beforeTokens[i] });
      i += 1;
    } else {
      operations.push({ type: 'insert', text: afterTokens[j] });
      j += 1;
    }
  }
  while (i < n) {
    operations.push({ type: 'delete', text: beforeTokens[i] });
    i += 1;
  }
  while (j < m) {
    operations.push({ type: 'insert', text: afterTokens[j] });
    j += 1;
  }

  return mergeCorrectionOperations(operations);
}

function buildCorrectionOperations(baseText, currentText) {
  const before = normalizeLineBreaks(baseText);
  const after = normalizeLineBreaks(currentText);
  if (before === after) {
    return [];
  }

  const beforeTokens = tokenizeCorrectionText(before);
  const afterTokens = tokenizeCorrectionText(after);
  return buildTokenDiffOperations(beforeTokens, afterTokens);
}

function renderCorrections() {
  if (!correctionsPanel || !correctionsList || !correctionsTitle || !correctionsSubtitle) {
    return;
  }

  const copy = i18n[state.language];
  correctionsTitle.textContent = copy.correctionsTitle;
  correctionsSubtitle.textContent = copy.correctionsSubtitle;

  correctionsList.replaceChildren();
  const operations = buildCorrectionOperations(state.correctionsBaseText, state.text);
  const hasChanges = operations.some((operation) => operation.type !== 'equal');
  if (!hasChanges) {
    const empty = document.createElement('div');
    empty.className = 'corrections-empty';
    empty.textContent = copy.correctionsEmpty;
    correctionsList.appendChild(empty);
    return;
  }

  const trackedText = document.createElement('div');
  trackedText.className = 'corrections-track';

  operations.forEach((operation) => {
    if (operation.type === 'equal') {
      trackedText.appendChild(document.createTextNode(operation.text));
      return;
    }
    const span = document.createElement('span');
    span.className = operation.type === 'insert' ? 'correction-added' : 'correction-removed';
    span.textContent = operation.text;
    trackedText.appendChild(span);
  });

  correctionsList.appendChild(trackedText);
}

function renderVocab() {
  vocabList.replaceChildren();

  if (editingVocabIndex !== null && editingVocabIndex >= state.vocab.length) {
    editingVocabIndex = null;
  }

  if (!state.vocab.length) {
    const empty = document.createElement('div');
    empty.className = 'vocab-empty';
    empty.textContent = i18n[state.language].vocabEmpty;
    vocabList.appendChild(empty);
    return;
  }

  const table = document.createElement('div');
  table.className = 'vocab-table';
  const copy = i18n[state.language];

  const header = document.createElement('div');
  header.className = 'vocab-row vocab-head';
  header.appendChild(buildVocabCell(i18n[state.language].vocabMeaning));
  header.appendChild(buildVocabCell(i18n[state.language].vocabKana));
  header.appendChild(buildVocabCell(i18n[state.language].vocabKanji));
  const headerActionsCell = document.createElement('div');
  headerActionsCell.className = 'vocab-cell vocab-head-actions';
  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'vocab-action vocab-add';
  addButton.setAttribute('aria-label', copy.vocabAdd);
  addButton.setAttribute('title', copy.vocabAdd);
  addButton.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M11 4h2v16h-2V4Zm-8 6h16v2H3v-2Z"/>
    </svg>
  `;
  addButton.addEventListener('click', (event) => {
    event.stopPropagation();
    state.vocab.unshift({
      word: '',
      reading: '',
      meaning: '',
      addedAt: Date.now()
    });
    editingVocabIndex = 0;
    renderVocab();
  });
  headerActionsCell.appendChild(addButton);
  header.appendChild(headerActionsCell);
  table.appendChild(header);

  state.vocab.forEach((entry, index) => {
    const row = document.createElement('div');
    row.className = 'vocab-row';
    const isEditing = editingVocabIndex === index;

    const meaningText = entry.meaning || '-';
    const hasEntryKanji = hasKanji(entry.word || '');
    const kanaText = entry.reading || (hasEntryKanji ? '-' : (entry.word || '-'));
    const kanjiText = hasEntryKanji ? entry.word : '-';

    if (isEditing) {
      const meaningInput = document.createElement('input');
      meaningInput.type = 'text';
      meaningInput.className = 'vocab-input';
      meaningInput.value = entry.meaning || '';
      meaningInput.placeholder = copy.vocabMeaning;
      const meaningCell = document.createElement('div');
      meaningCell.className = 'vocab-cell';
      meaningCell.appendChild(meaningInput);

      const kanaInput = document.createElement('input');
      kanaInput.type = 'text';
      kanaInput.className = 'vocab-input';
      kanaInput.value = entry.reading || (entry.word || '');
      kanaInput.placeholder = copy.vocabKana;
      const kanaCell = document.createElement('div');
      kanaCell.className = 'vocab-cell';
      kanaCell.appendChild(kanaInput);

      const kanjiInput = document.createElement('input');
      kanjiInput.type = 'text';
      kanjiInput.className = 'vocab-input';
      kanjiInput.value = hasEntryKanji ? (entry.word || '') : '';
      kanjiInput.placeholder = copy.vocabKanji;
      const kanjiCell = document.createElement('div');
      kanjiCell.className = 'vocab-cell';
      kanjiCell.appendChild(kanjiInput);

      row.appendChild(meaningCell);
      row.appendChild(kanaCell);
      row.appendChild(kanjiCell);

      const saveButton = document.createElement('button');
      saveButton.type = 'button';
      saveButton.className = 'vocab-action vocab-save';
      saveButton.setAttribute('aria-label', copy.vocabSave);
      saveButton.setAttribute('title', copy.vocabSave);
      saveButton.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m10 17.8-4.7-4.7 1.4-1.4 3.3 3.3 8.3-8.3 1.4 1.4z"/>
        </svg>
      `;
      saveButton.addEventListener('click', (event) => {
        event.stopPropagation();
        if (editingVocabIndex !== index || !state.vocab[index]) {
          return;
        }
        const nextWord = kanjiInput.value.trim();
        const nextReading = kanaInput.value.trim();
        const normalized = normalizeVocabEntries([{
          word: nextWord,
          reading: nextReading,
          meaning: meaningInput.value.trim()
        }])[0];
        if (!normalized) {
          const removed = state.vocab[index];
          state.vocab = state.vocab.filter((_, idx) => idx !== index);
          editingVocabIndex = null;
          saveVocab();
          if (removed) {
            enqueueVocabDelete(removed);
          }
          renderVocab();
          return;
        }

        const current = state.vocab[index];
        state.vocab[index] = {
          word: normalized.word,
          reading: normalized.reading,
          meaning: normalized.meaning,
          addedAt: Number.isFinite(current?.addedAt) ? current.addedAt : Date.now()
        };
        editingVocabIndex = null;
        saveVocab();
        renderVocab();
      });

      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'vocab-action vocab-delete';
      deleteButton.setAttribute('aria-label', copy.vocabDelete);
      deleteButton.setAttribute('title', copy.vocabDelete);
      deleteButton.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9 3h6l1 2h4v2h-1.2l-1.1 13.2a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8L5.2 7H4V5h4l1-2zm-1.6 4 1 12.1c.1.2.2.4.5.4h6.2c.3 0 .4-.2.5-.4L16.6 7H7.4zm3 2h2v8h-2V9zm-3 0h2v8h-2V9zm8 0h2v8h-2V9z"/>
        </svg>
      `;
      deleteButton.addEventListener('click', (event) => {
        event.stopPropagation();
        const removed = state.vocab[index];
        state.vocab = state.vocab.filter((_, idx) => idx !== index);
        saveVocab();
        enqueueVocabDelete(removed);
        editingVocabIndex = null;
        renderVocab();
      });

      const actionsCell = document.createElement('div');
      actionsCell.className = 'vocab-actions';
      actionsCell.appendChild(saveButton);
      actionsCell.appendChild(deleteButton);
      row.appendChild(actionsCell);
    } else {
      row.appendChild(buildVocabCell(meaningText));
      row.appendChild(buildVocabCell(kanaText));
      row.appendChild(buildVocabCell(kanjiText));

      const editButton = document.createElement('button');
      editButton.type = 'button';
      editButton.className = 'vocab-action vocab-edit';
      editButton.setAttribute('aria-label', copy.vocabEdit);
      editButton.setAttribute('title', copy.vocabEdit);
      editButton.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m17.1 3 3.9 3.9-11.3 11.3-4.1.9.9-4.1L17.1 3Zm2.5 2.9-3.9-3.9 1.8-1.8a1.8 1.8 0 0 1 2.5 0l1.4 1.4a1.8 1.8 0 0 1 0 2.5L19.6 5.9Z"/>
        </svg>
      `;
      editButton.addEventListener('click', (event) => {
        event.stopPropagation();
        editingVocabIndex = index;
        renderVocab();
      });

      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'vocab-action vocab-delete';
      deleteButton.setAttribute('aria-label', copy.vocabDelete);
      deleteButton.setAttribute('title', copy.vocabDelete);
      deleteButton.innerHTML = `
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9 3h6l1 2h4v2h-1.2l-1.1 13.2a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8L5.2 7H4V5h4l1-2zm-1.6 4 1 12.1c.1.2.2.4.5.4h6.2c.3 0 .4-.2.5-.4L16.6 7H7.4zm3 2h2v8h-2V9zm-3 0h2v8h-2V9zm8 0h2v8h-2V9z"/>
        </svg>
      `;
      deleteButton.addEventListener('click', (event) => {
        event.stopPropagation();
        const removed = state.vocab[index];
        state.vocab = state.vocab.filter((_, idx) => idx !== index);
        saveVocab();
        enqueueVocabDelete(removed);
        renderVocab();
      });

      const actionsCell = document.createElement('div');
      actionsCell.className = 'vocab-actions';
      actionsCell.appendChild(editButton);
      actionsCell.appendChild(deleteButton);
      row.appendChild(actionsCell);
    }

    table.appendChild(row);
  });

  vocabList.appendChild(table);
}

function getAllSavedVocabularyEntries() {
  const copy = i18n[state.language];
  const entries = (state.documents || [])
    .filter((doc) => doc && Array.isArray(doc.vocab) && doc.vocab.length > 0)
    .flatMap((doc) => {
      const postTitle = buildDocumentLabel(doc, copy);
      const entries = normalizeVocabEntries(Array.isArray(doc.vocab) ? doc.vocab : []);
      return entries.map((entry, index) => ({
        ...entry,
        postTitle,
        documentId: doc.id,
        syntheticId: buildSyntheticVocabId(doc.id, entry, index),
      }));
    });
  syncSyntheticSelectionState(entries);
  return entries;
}

function buildSyntheticVocabId(documentId, entry, index) {
  const docId = typeof documentId === 'string' ? documentId : 'doc';
  const word = typeof entry.word === 'string' ? entry.word : '';
  const reading = typeof entry.reading === 'string' ? entry.reading : '';
  const meaning = typeof entry.meaning === 'string' ? entry.meaning : '';
  const addedAt = Number.isFinite(entry?.addedAt) ? Math.trunc(entry.addedAt) : 0;
  return `${docId}|${index}|${addedAt}|${word}|${reading}|${meaning}`;
}

function syncSyntheticSelectionState(entries) {
  if (!syntheticDocumentState.selectedVocabularyIds.size) {
    return;
  }
  const validIds = new Set(entries.map((entry) => entry.syntheticId));
  const nextIds = new Set(
    Array.from(syntheticDocumentState.selectedVocabularyIds).filter((id) => validIds.has(id))
  );
  syntheticDocumentState.selectedVocabularyIds = nextIds;
}

function getSelectedSyntheticEntries() {
  const entries = getAllSavedVocabularyEntries();
  return entries.filter((entry) => syntheticDocumentState.selectedVocabularyIds.has(entry.syntheticId));
}

function toggleSyntheticSelection(syntheticId, checked) {
  if (!syntheticId) {
    return;
  }
  if (checked) {
    syntheticDocumentState.selectedVocabularyIds.add(syntheticId);
  } else {
    syntheticDocumentState.selectedVocabularyIds.delete(syntheticId);
  }
  renderSyntheticGeneratorPanel();
}

function renderVocabularyPage() {
  if (!allVocabList) {
    return;
  }
  const copy = i18n[state.language];
  allVocabList.replaceChildren();

  const entries = getAllSavedVocabularyEntries();
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'vocab-empty';
    empty.textContent = copy.allVocabEmpty || copy.vocabEmpty;
    allVocabList.appendChild(empty);
    renderSyntheticGeneratorPanel();
    return;
  }

  const table = document.createElement('div');
  table.className = 'vocab-table vocabulary-table';
  const header = document.createElement('div');
  header.className = 'vocab-row vocab-head';
  header.appendChild(buildVocabCell(copy.syntheticSelectLabel || 'Select'));
  header.appendChild(buildVocabCell(copy.vocabMeaning));
  header.appendChild(buildVocabCell(copy.vocabKana));
  header.appendChild(buildVocabCell(copy.vocabKanji));
  header.appendChild(buildVocabCell(copy.vocabPostTitle || 'Post'));
  table.appendChild(header);

  entries.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'vocab-row';
    const meaningText = entry.meaning || '-';
    const hasEntryKanji = hasKanji(entry.word || '');
    const kanaText = entry.reading || (hasEntryKanji ? '-' : (entry.word || '-'));
    const kanjiText = hasEntryKanji ? (entry.word || '') : '-';
    const postText = entry.postTitle || copy.documentUntitled;
    const isChecked = syntheticDocumentState.selectedVocabularyIds.has(entry.syntheticId);

    const checkboxCell = document.createElement('div');
    checkboxCell.className = 'vocab-cell';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'vocab-select';
    checkbox.checked = isChecked;
    checkbox.setAttribute('aria-label', `${entry.word || copy.syntheticSelectLabel || 'Vocab'} (${copy.syntheticSelectLabel || 'Select'})`);
    checkbox.addEventListener('change', () => {
      toggleSyntheticSelection(entry.syntheticId, checkbox.checked);
    });
    checkboxCell.appendChild(checkbox);

    row.appendChild(checkboxCell);
    row.appendChild(buildVocabCell(meaningText));
    row.appendChild(buildVocabCell(kanaText));
    row.appendChild(buildVocabCell(kanjiText));
    row.appendChild(buildVocabCell(postText));
    table.appendChild(row);
  });

  allVocabList.appendChild(table);
  renderSyntheticGeneratorPanel();
}

function renderSyntheticGeneratorPanel() {
  if (!syntheticDifficultySelect || !syntheticCategorySelect || !syntheticGenerateButton) {
    return;
  }
  const copy = i18n[state.language];
  const selectedEntries = getSelectedSyntheticEntries();
  const selectedCount = selectedEntries.length;
  const isLoading = syntheticDocumentState.status === 'loading';
  const hasOutput = Boolean(syntheticDocumentState.text);
  const isFlashcardMode = flashcardReviewState.mode === FLASHCARD_MODES.flashcard;
  const isFlashcardReviewRunning = isFlashcardMode && flashcardReviewState.phase === 'running';

  syntheticDifficultySelect.value = SYNTHETIC_DIFFICULTIES.includes(syntheticDocumentState.difficulty)
    ? syntheticDocumentState.difficulty
    : SYNTHETIC_DIFFICULTIES[0];
  syntheticCategorySelect.value = SYNTHETIC_CATEGORIES.some(({ value }) => value === syntheticDocumentState.category)
    ? syntheticDocumentState.category
    : SYNTHETIC_CATEGORIES[0].value;

  if (syntheticDifficultyField) {
    syntheticDifficultyField.hidden = isFlashcardReviewRunning;
  }
  if (syntheticCategoryField) {
    syntheticCategoryField.hidden = isFlashcardReviewRunning;
  }

  if (syntheticDifficultyLabel) {
    syntheticDifficultyLabel.textContent = copy.syntheticDifficultyLabel;
  }
  if (syntheticCategoryLabel) {
    syntheticCategoryLabel.textContent = copy.syntheticCategoryLabel;
  }
  setElementText(syntheticGenerateButton, isLoading ? copy.syntheticGenerating : copy.syntheticGenerate);
  syntheticGenerateButton.disabled = isLoading || !selectedCount;
  syntheticGenerateButton.setAttribute('aria-busy', String(isLoading));
  syntheticGenerateButton.hidden = isFlashcardReviewRunning;

  if (syntheticStatus) {
    syntheticStatus.classList.remove('is-error');
    if (isLoading) {
      syntheticStatus.textContent = copy.syntheticGenerating;
    } else if (syntheticDocumentState.error) {
      syntheticStatus.textContent = syntheticDocumentState.error;
      syntheticStatus.classList.add('is-error');
    } else if (hasOutput) {
      syntheticStatus.textContent = `${copy.syntheticSelectCount}: ${selectedCount}`;
      syntheticStatus.classList.remove('is-error');
    } else {
      syntheticStatus.textContent = selectedCount
        ? `${copy.syntheticSelectCount}: ${selectedCount}`
        : copy.syntheticNoSelection;
      syntheticStatus.classList.remove('is-error');
    }
  }

  if (syntheticResultTitle) {
    syntheticResultTitle.textContent = copy.syntheticResultTitle;
    syntheticResultTitle.hidden = isFlashcardReviewRunning;
  }
  if (syntheticResult) {
    syntheticResult.hidden = isFlashcardReviewRunning;
    syntheticResult.replaceChildren();
    if (!isFlashcardReviewRunning && syntheticDocumentState.text) {
      const resultText = document.createElement('div');
      resultText.className = 'synthetic-result-text';
      resultText.setAttribute('aria-live', 'polite');
      syntheticResult.appendChild(resultText);
      renderSyntheticResultText(syntheticDocumentState.text, resultText);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'synthetic-result-empty';
      placeholder.textContent = copy.syntheticResultEmpty;
      syntheticResult.appendChild(placeholder);
    }
  }

  renderFlashcardReview();
}

function buildSyntheticDocumentPayload(entries) {
  return {
    readingDifficulty: syntheticDocumentState.difficulty,
    textCategory: syntheticDocumentState.category,
    vocabulary: entries.map((entry) => ({
      word: entry.word || '',
      reading: entry.reading || '',
      meaning: entry.meaning || '',
      source: entry.postTitle || '',
      sourceDocumentId: entry.documentId || ''
    }))
  };
}

function renderPageView() {
  const activePage = ['vocabulary', 'reading', 'tutor'].includes(state.activePage) ? state.activePage : 'compose';
  const isCompose = activePage === 'compose';
  const isVocabulary = activePage === 'vocabulary';
  const isTutor = activePage === 'tutor';

  if (composePage) {
    composePage.classList.toggle('is-active', isCompose);
  }
  if (vocabularyPage) {
    vocabularyPage.classList.toggle('is-active', isVocabulary);
  }
  if (tutorPage) {
    tutorPage.classList.toggle('is-active', isTutor);
  }
  document.querySelector('#reading-page')?.classList.toggle('is-active', activePage === 'reading');
  const readingNav = document.querySelector('#page-nav-reading');
  if (readingNav) {
    setElementText(readingNav, i18n[state.language].pageReading);
    readingNav.setAttribute('aria-pressed', String(activePage === 'reading'));
    readingNav.setAttribute('aria-current', activePage === 'reading' ? 'page' : 'false');
  }
  updateReadingPage();

  if (pageNavCompose) {
    setElementText(pageNavCompose, copySafe(i18n[state.language].pageCompose, 'Compose'));
    pageNavCompose.setAttribute('aria-pressed', String(isCompose));
    pageNavCompose.setAttribute('aria-current', isCompose ? 'page' : 'false');
  }
  if (pageNavVocabulary) {
    setElementText(pageNavVocabulary, copySafe(i18n[state.language].pageVocabulary, 'Vocabulary'));
    pageNavVocabulary.setAttribute('aria-pressed', String(isVocabulary));
    pageNavVocabulary.setAttribute('aria-current', isVocabulary ? 'page' : 'false');
  }
  if (pageNavTutor) {
    setElementText(pageNavTutor, copySafe(i18n[state.language].pageTutor, 'Tutor'));
    pageNavTutor.setAttribute('aria-pressed', String(isTutor));
    pageNavTutor.setAttribute('aria-current', isTutor ? 'page' : 'false');
  }

  if (allVocabTitle) {
    allVocabTitle.textContent = copySafe(i18n[state.language].vocabularyTitle, copySafe(i18n[state.language].vocabTitle, 'Vocabulary'));
  }
  if (allVocabSubtitle) {
    allVocabSubtitle.textContent = copySafe(i18n[state.language].vocabularySubtitle, copySafe(i18n[state.language].vocabSubtitle, 'Saved words from your journal entry.'));
  }
  if (syntheticResultTitle) {
    syntheticResultTitle.textContent = copySafe(i18n[state.language].syntheticResultTitle, 'Generated text');
  }
  if (syntheticDifficultySelect) {
    syntheticDifficultySelect.setAttribute('aria-label', copySafe(i18n[state.language].syntheticDifficultyLabel, 'Reading difficulty'));
  }
  if (syntheticCategorySelect) {
    syntheticCategorySelect.setAttribute('aria-label', copySafe(i18n[state.language].syntheticCategoryLabel, 'Text category'));
  }
  if (vocabReviewModeSelect) {
    vocabReviewModeSelect.setAttribute('aria-label', copySafe(i18n[state.language].reviewModeLabel, 'Review mode'));
    const options = Array.from(vocabReviewModeSelect.options);
    if (!options.length) {
      const syntheticOption = document.createElement('option');
      syntheticOption.value = FLASHCARD_MODES.synthetic;
      syntheticOption.textContent = copySafe(i18n[state.language].reviewModeSynthetic, 'Synthetic document');
      vocabReviewModeSelect.appendChild(syntheticOption);

      const flashcardOption = document.createElement('option');
      flashcardOption.value = FLASHCARD_MODES.flashcard;
      flashcardOption.textContent = copySafe(i18n[state.language].reviewModeFlashcard, 'Flashcard review');
      vocabReviewModeSelect.appendChild(flashcardOption);
    }
    Array.from(vocabReviewModeSelect.options).forEach((option) => {
      if (option.value === FLASHCARD_MODES.synthetic) {
        option.textContent = copySafe(i18n[state.language].reviewModeSynthetic, 'Synthetic document');
      }
      if (option.value === FLASHCARD_MODES.flashcard) {
        option.textContent = copySafe(i18n[state.language].reviewModeFlashcard, 'Flashcard review');
      }
    });
    vocabReviewModeSelect.value = flashcardReviewState.mode === FLASHCARD_MODES.flashcard
      ? FLASHCARD_MODES.flashcard
      : FLASHCARD_MODES.synthetic;
  }
  if (vocabReviewModeLabel) {
    vocabReviewModeLabel.textContent = copySafe(i18n[state.language].reviewModeLabel, 'Review mode');
  }

  if (syntheticDifficultySelect) {
    const difficultyOptions = syntheticDifficultySelect.querySelectorAll('option');
    if (!difficultyOptions.length) {
      SYNTHETIC_DIFFICULTIES.forEach((difficulty) => {
        const option = document.createElement('option');
        option.value = difficulty;
        option.textContent = difficulty;
        syntheticDifficultySelect.appendChild(option);
      });
    }
  }

  if (syntheticCategorySelect) {
    const hasCategoryOptions = syntheticCategorySelect.querySelectorAll('option').length > 0;
    if (!hasCategoryOptions) {
      SYNTHETIC_CATEGORIES.forEach(({ value, copyKey }) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = copySafe(i18n[state.language][copyKey], value);
        syntheticCategorySelect.appendChild(option);
      });
    }
    Array.from(syntheticCategorySelect.options).forEach((option) => {
      const item = SYNTHETIC_CATEGORIES.find((item) => item.value === option.value);
      option.textContent = item ? copySafe(i18n[state.language][item.copyKey], option.value) : option.value;
    });
  }
}

function copySafe(value, fallback) {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return typeof fallback === 'string' ? fallback : '';
}

function setActivePage(nextPage = 'compose') {
  const next = ['vocabulary', 'reading', 'tutor'].includes(nextPage) ? nextPage : 'compose';
  if (state.activePage === next) {
    return;
  }
  state.activePage = next;
  renderUI();
}

function renderQuestions() {
  const copy = i18n[state.language];
  questionsList.replaceChildren();

  if (!state.questions.length) {
    const empty = document.createElement('div');
    empty.className = 'questions-empty';
    empty.textContent = copy.questionsEmpty;
    questionsList.appendChild(empty);
    return;
  }

  state.questions.forEach((entry) => {
    const card = document.createElement('div');
    card.className = 'question-card';

    const selectedLabel = document.createElement('div');
    selectedLabel.className = 'question-label';
    selectedLabel.textContent = copy.questionsSelectedLabel;

    const selectedText = document.createElement('div');
    selectedText.className = 'question-text';
    selectedText.textContent = entry.selectedText || '';

    const questionLabel = document.createElement('div');
    questionLabel.className = 'question-label';
    questionLabel.textContent = copy.questionsQuestionLabel;

    const questionText = document.createElement('div');
    questionText.className = 'question-text';
    questionText.textContent = entry.question || '';

    const answerLabel = document.createElement('div');
    answerLabel.className = 'question-label';
    answerLabel.textContent = copy.questionsAnswerLabel;

    const answerText = document.createElement('div');
    answerText.className = 'question-answer';
    answerText.textContent = entry.answer || '';

    card.appendChild(selectedLabel);
    card.appendChild(selectedText);
    card.appendChild(questionLabel);
    card.appendChild(questionText);
    card.appendChild(answerLabel);
    card.appendChild(answerText);

    questionsList.appendChild(card);
  });
}

function getTutorDisplaySession() {
  return tutorState.currentSession || tutorState.sessions[0] || null;
}

function formatTutorTimestamp(value) {
  const timestamp = Number.isFinite(value) ? Math.trunc(value) : 0;
  if (!timestamp) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat(state.language === 'ja' ? 'ja-JP' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(timestamp));
  } catch (error) {
    return new Date(timestamp).toLocaleString();
  }
}

function renderTutorLesson(copy) {
  if (!tutorLessonPlan) {
    return;
  }
  tutorLessonPlan.replaceChildren();
  if (tutorState.activityState?.diagnostic) {
    appendDiagnosticFindings(tutorLessonPlan, diagnosticReport(tutorState.activityState.diagnostic));
    return;
  }
  const blueprint = normalizeTutorV2LessonBlueprint(tutorState.blueprint || {});
  if (blueprint) {
    blueprint.activities.forEach((activity, index) => {
      const row = document.createElement('div');
      row.className = 'tutor-outline-activity';
      if (tutorState.activityState?.completedActivityIds?.includes(activity.id)) {
        row.classList.add('is-complete');
      }
      if (index === tutorState.activityState?.activityIndex) {
        row.classList.add('is-current');
      }
      const marker = document.createElement('span');
      marker.textContent = tutorState.activityState?.completedActivityIds?.includes(activity.id)
        ? '\u2713'
        : String(index + 1);
      const text = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = activity.goal;
      const detail = document.createElement('small');
      detail.textContent = activity.phase.replaceAll('_', ' ');
      text.appendChild(title);
      text.appendChild(detail);
      row.appendChild(marker);
      row.appendChild(text);
      tutorLessonPlan.appendChild(row);
    });
    return;
  }
  const plan = normalizeTutorLessonPlan(tutorState.lessonPlan);
  if (!plan) {
    const empty = document.createElement('div');
    empty.className = 'tutor-empty';
    empty.textContent = copy.tutorLessonEmpty;
    tutorLessonPlan.appendChild(empty);
    return;
  }

  const title = document.createElement('div');
  title.className = 'tutor-plan-title';
  title.textContent = plan.title || plan.topic || copy.tutorLessonTitle;
  tutorLessonPlan.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'tutor-plan-meta';
  meta.textContent = [plan.estimatedLevel, plan.topic].filter(Boolean).join(' - ');
  if (meta.textContent) {
    tutorLessonPlan.appendChild(meta);
  }

  const sections = [
    ['Objectives', plan.objectives],
    ['Target grammar', plan.targetGrammar],
    ['Target vocabulary', plan.targetVocabulary],
    ['Drills', plan.drills],
    ['Success', plan.successCriteria]
  ];
  sections.forEach(([label, items]) => {
    if (!items.length) {
      return;
    }
    const group = document.createElement('div');
    group.className = 'tutor-plan-group';
    const groupLabel = document.createElement('div');
    groupLabel.className = 'tutor-plan-label';
    groupLabel.textContent = label;
    group.appendChild(groupLabel);
    const list = document.createElement('ul');
    items.forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      list.appendChild(li);
    });
    group.appendChild(list);
    tutorLessonPlan.appendChild(group);
  });
}

function isTutorTranscriptNearBottom(threshold = 48) {
  if (!tutorTranscript) {
    return true;
  }
  return tutorTranscript.scrollHeight - tutorTranscript.scrollTop - tutorTranscript.clientHeight <= threshold;
}

function scrollTutorTranscriptToBottom() {
  if (!tutorTranscript) {
    return;
  }
  requestAnimationFrame(() => {
    if (tutorState.transcriptShouldAutoScroll && tutorTranscript) {
      tutorTranscript.scrollTop = tutorTranscript.scrollHeight;
    }
  });
}

function maybeInitializeTutorFurigana(transcript) {
  if (
    kuromojiTokenizer
    || tutorFuriganaInitPending
    || tutorFuriganaUnavailable
    || !hasKanji(transcript)
  ) {
    return;
  }
  tutorFuriganaInitPending = true;
  void initKuromoji()
    .then((tokenizer) => {
      if (!tokenizer) {
        tutorFuriganaUnavailable = true;
        return;
      }
      renderTutorTranscript(i18n[state.language]);
    })
    .finally(() => {
      tutorFuriganaInitPending = false;
    });
}

function appendTutorTranscriptText(container, transcript) {
  const value = String(transcript || '');
  maybeInitializeTutorFurigana(value);
  if (!kuromojiTokenizer || !hasKanji(value)) {
    container.textContent = value;
    return;
  }
  value.split('\n').forEach((line, lineIndex, lines) => {
    getLineTokens(line).forEach((segment) => {
      const raw = segment?.text || '';
      if (!raw) return;
      if (hasKanji(raw) && segment.reading) {
        container.appendChild(buildTokenElement(
          raw,
          { reading: segment.reading },
          segment.lookup || normalizeLookupWord(raw)
        ));
      } else {
        container.appendChild(document.createTextNode(raw));
      }
    });
    if (lineIndex < lines.length - 1) container.appendChild(document.createElement('br'));
  });
}

function getTutorTranscriptTranslationKey(sessionId, turnId) {
  return `${sessionId || 'session'}:${turnId || 'turn'}`;
}

function setTutorTranscriptTranslation(key, value) {
  if (tutorState.transcriptTranslations.has(key)) {
    tutorState.transcriptTranslations.delete(key);
  }
  tutorState.transcriptTranslations.set(key, value);
  while (tutorState.transcriptTranslations.size > 100) {
    const oldestKey = tutorState.transcriptTranslations.keys().next().value;
    tutorState.transcriptTranslations.delete(oldestKey);
  }
}

async function translateTutorTranscriptTurn(sessionId, turnId) {
  const session = getTutorDisplaySession();
  if (!session || session.id !== sessionId) return;
  const turn = groupLogicalTutorTurns(session.turns, tutorState.activityState?.diagnostic?.exchanges).find((entry) => entry.id === turnId);
  const source = String(turn?.transcript || turn?.partialTranscript || '').trim();
  if (!turn || !source) return;
  const key = getTutorTranscriptTranslationKey(sessionId, turnId);
  const existing = tutorState.transcriptTranslations.get(key);
  if (existing?.source === source && existing.status === 'success') {
    setTutorTranscriptTranslation(key, { ...existing, visible: !existing.visible });
    renderTutorTranscript(i18n[state.language]);
    return;
  }
  setTutorTranscriptTranslation(key, {
    source,
    status: 'loading',
    text: '',
    visible: true
  });
  renderTutorTranscript(i18n[state.language]);
  try {
    const result = await requestTranslation(source, { targetLanguage: 'en' });
    const translation = decodeHtml(result?.translation || '').trim();
    if (!translation) throw new Error('Translation failed');
    setTutorTranscriptTranslation(key, {
      source,
      status: 'success',
      text: translation,
      visible: true
    });
  } catch (error) {
    setTutorTranscriptTranslation(key, {
      source,
      status: 'error',
      text: '',
      visible: true
    });
  }
  renderTutorTranscript(i18n[state.language]);
}

function renderTutorTranscript(copy) {
  if (!tutorTranscript) {
    return;
  }
  const shouldAutoScroll = tutorState.transcriptShouldAutoScroll || isTutorTranscriptNearBottom();
  tutorTranscript.replaceChildren();
  const session = getTutorDisplaySession();
  const turns = groupLogicalTutorTurns(normalizeTutorSessions(session ? [session] : [])[0]?.turns || [],
    tutorState.activityState?.diagnostic?.exchanges);
  const isThinking = tutorState.status === 'thinking'
    || tutorState.directorStatus === 'assessing'
    || tutorState.directorStatus === 'responding';
  if (tutorTurnCount) {
    const answers = turns.filter(turn => turn.role === 'user').length;
    tutorTurnCount.textContent = `${answers} learner ${answers === 1 ? 'answer' : 'answers'}`;
  }
  if (!turns.length && !isThinking) {
    const empty = document.createElement('div');
    empty.className = 'tutor-empty tutor-studio-welcome';

    const header = document.createElement('div');
    header.className = 'tutor-welcome-hero';
    const jaGreeting = document.createElement('div');
    jaGreeting.className = 'tutor-welcome-ja';
    jaGreeting.lang = 'ja';
    jaGreeting.innerHTML = 'いっしょに<ruby>話<rt>はな</rt></ruby>しましょう！';
    const sub = document.createElement('p');
    sub.className = 'tutor-welcome-copy';
    sub.textContent = copy.tutorTranscriptEmpty;
    header.append(jaGreeting, sub);

    const phrasesWrap = document.createElement('div');
    phrasesWrap.className = 'tutor-welcome-phrases';
    const phrasesTitle = document.createElement('span');
    phrasesTitle.className = 'tutor-welcome-kicker';
    phrasesTitle.textContent = state.language === 'ja' ? '使えるフレーズ' : 'Handy starter phrases';
    const phraseGrid = document.createElement('div');
    phraseGrid.className = 'tutor-phrase-grid';
    const starters = [
      { ja: 'はじめまして', en: 'Nice to meet you' },
      { ja: 'もう<ruby>一度<rt>いちど</rt></ruby>お<ruby>願<rt>ねが</rt></ruby>いします', en: 'One more time, please' },
      { ja: 'ゆっくり<ruby>話<rt>はな</rt></ruby>してください', en: 'Please speak slowly' }
    ];
    for (const item of starters) {
      const card = document.createElement('div');
      card.className = 'tutor-phrase-card';
      const jp = document.createElement('strong');
      jp.lang = 'ja';
      jp.innerHTML = item.ja;
      const en = document.createElement('span');
      en.textContent = item.en;
      card.append(jp, en);
      phraseGrid.appendChild(card);
    }
    phrasesWrap.append(phrasesTitle, phraseGrid);

    const steps = document.createElement('div');
    steps.className = 'tutor-welcome-steps';
    const stepLabels = state.language === 'ja'
      ? ['1. ピカチュウのあいさつを試す', '2. モードや話題を選ぶ', '3. ミッションを開始して話す']
      : ['1. Tap Meet Pikachu for a greeting', '2. Pick a mode or quick topic above', '3. Press Start mission to speak live'];
    for (const labelText of stepLabels) {
      const pill = document.createElement('span');
      pill.textContent = labelText;
      steps.appendChild(pill);
    }

    empty.append(header, phrasesWrap, steps);
    tutorTranscript.appendChild(empty);
    if (shouldAutoScroll) {
      tutorState.transcriptShouldAutoScroll = true;
      scrollTutorTranscriptToBottom();
    }
    return;
  }
  turns.forEach((turn) => {
    const row = document.createElement('div');
    row.className = `tutor-turn tutor-turn-${turn.role}`;
    const speaker = document.createElement('div');
    speaker.className = 'tutor-turn-speaker';
    speaker.textContent = turn.role === 'user' ? copy.tutorUserLabel : copy.tutorAssistantLabel;
    const text = document.createElement('div');
    text.className = 'tutor-turn-text';
    const transcript = turn.transcript || turn.partialTranscript || '...';
    appendTutorTranscriptText(text, transcript);
    row.appendChild(speaker);
    row.appendChild(text);
    if (transcript !== '...') {
      const translationKey = getTutorTranscriptTranslationKey(session?.id, turn.id);
      const translation = tutorState.transcriptTranslations.get(translationKey);
      const matchesSource = translation?.source === transcript.trim();
      const actions = document.createElement('div');
      actions.className = 'tutor-turn-actions';
      const translateButton = document.createElement('button');
      translateButton.type = 'button';
      translateButton.className = 'tutor-turn-translate';
      translateButton.dataset.sessionId = session?.id || '';
      translateButton.dataset.turnId = turn.id;
      translateButton.disabled = matchesSource && translation.status === 'loading';
      translateButton.textContent = matchesSource && translation.status === 'loading'
        ? copy.tutorTranslationLoading
        : (matchesSource && translation.status === 'success' && translation.visible
          ? copy.tutorHideTranslation
          : copy.tutorTranslateEnglish);
      translateButton.setAttribute(
        'aria-expanded',
        String(Boolean(matchesSource && translation.status === 'success' && translation.visible))
      );
      actions.appendChild(translateButton);
      row.appendChild(actions);
      if (matchesSource && translation.visible && translation.status !== 'loading') {
        const translationText = document.createElement('div');
        translationText.className = `tutor-turn-translation${translation.status === 'error' ? ' is-error' : ''}`;
        translationText.lang = 'en';
        translationText.textContent = translation.status === 'error'
          ? copy.tutorTranslationError
          : translation.text;
        row.appendChild(translationText);
      }
    }
    if (turn.role === 'assistant' && (turn.status === 'interrupted' || turn.status === 'incomplete' || turn.status === 'failed')) {
      const status = document.createElement('div');
      status.className = 'tutor-turn-status';
      status.textContent = turn.status === 'interrupted'
        ? copy.tutorResponseInterrupted
        : copy.tutorResponseIncomplete;
      row.appendChild(status);
    }
    tutorTranscript.appendChild(row);
  });
  if (isThinking) {
    const row = document.createElement('div');
    row.className = 'tutor-turn tutor-turn-assistant tutor-turn-thinking';
    const speaker = document.createElement('div');
    speaker.className = 'tutor-turn-speaker';
    speaker.textContent = copy.tutorAssistantLabel;
    const text = document.createElement('div');
    text.className = 'tutor-turn-text';
    const dots = document.createElement('span');
    dots.className = 'tutor-thinking-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 3; index += 1) {
      dots.appendChild(document.createElement('span'));
    }
    const label = document.createElement('span');
    label.textContent = copy.tutorPreparing;
    text.appendChild(dots);
    text.appendChild(label);
    row.appendChild(speaker);
    row.appendChild(text);
    tutorTranscript.appendChild(row);
  }
  if (shouldAutoScroll) {
    tutorState.transcriptShouldAutoScroll = true;
    scrollTutorTranscriptToBottom();
  }
}

function renderTutorFeedback(copy) {
  if (!tutorFeedbackList) {
    return;
  }
  tutorFeedbackList.replaceChildren();
  const v2Assessment = tutorState.latestAssessment
    ? normalizeTutorV2TurnAssessment(tutorState.latestAssessment)
    : null;
  const correction = v2Assessment?.correction;
  if (tutorActiveCorrection) {
    tutorActiveCorrection.hidden = !correction?.required;
  }
  if (correction?.required) {
    const original = document.createElement('div');
    original.className = 'tutor-correction-phrase is-original';
    const originalLabel = document.createElement('span');
    originalLabel.textContent = 'You said';
    const originalText = document.createElement('strong');
    originalText.textContent = correction.original || v2Assessment.transcript;
    original.appendChild(originalLabel);
    original.appendChild(originalText);

    const corrected = document.createElement('div');
    corrected.className = 'tutor-correction-phrase is-corrected';
    const correctedLabel = document.createElement('span');
    correctedLabel.textContent = 'Try';
    const correctedText = document.createElement('strong');
    correctedText.textContent = correction.corrected;
    corrected.appendChild(correctedLabel);
    corrected.appendChild(correctedText);
    tutorFeedbackList.appendChild(original);
    tutorFeedbackList.appendChild(corrected);
    if (correction.explanation) {
      const explanation = document.createElement('div');
      explanation.className = 'tutor-feedback-explanation';
      explanation.textContent = correction.explanation;
      tutorFeedbackList.appendChild(explanation);
    }
    return;
  }
  const session = getTutorDisplaySession();
  const turns = normalizeTutorSessions(session ? [session] : [])[0]?.turns || [];
  const feedbackTurns = turns.filter((turn) => turn.feedback);
  if (!feedbackTurns.length && !session?.summary) {
    const empty = document.createElement('div');
    empty.className = 'tutor-empty';
    empty.textContent = copy.tutorFeedbackEmpty;
    tutorFeedbackList.appendChild(empty);
    return;
  }
  feedbackTurns.forEach((turn) => {
    const feedback = normalizeTutorFeedback(turn.feedback);
    if (!feedback) {
      return;
    }
    const card = document.createElement('div');
    card.className = `tutor-feedback-item is-${feedback.severity || 'note'}`;
    const summary = document.createElement('div');
    summary.className = 'tutor-feedback-summary';
    summary.textContent = feedback.summary || feedback.correctedPhrase || '';
    card.appendChild(summary);
    if (feedback.correctedPhrase) {
      const correction = document.createElement('div');
      correction.className = 'tutor-feedback-correction';
      correction.textContent = feedback.correctedPhrase;
      card.appendChild(correction);
    }
    if (feedback.explanation) {
      const explanation = document.createElement('div');
      explanation.className = 'tutor-feedback-explanation';
      explanation.textContent = feedback.explanation;
      card.appendChild(explanation);
    }
    tutorFeedbackList.appendChild(card);
  });
  const summary = normalizeTutorSessionSummary(session?.summary);
  if (summary) {
    const card = document.createElement('div');
    card.className = 'tutor-feedback-item tutor-summary-item';
    const title = document.createElement('div');
    title.className = 'tutor-feedback-summary';
    title.textContent = copy.tutorSessionSummary;
    const overview = document.createElement('div');
    overview.className = 'tutor-feedback-explanation';
    overview.textContent = summary.overview;
    card.appendChild(title);
    card.appendChild(overview);
    tutorFeedbackList.appendChild(card);
  }
}

function renderTutorProfile(copy) {
  if (!tutorProfile) {
    return;
  }
  tutorProfile.replaceChildren();
  tutorProfile.closest('.tutor-profile-card').hidden = Boolean(tutorState.learningPlan && !tutorState.currentSession
    && tutorState.speakingProfile?.baseline);
  const speakingProfile = tutorState.speakingProfile
    ? normalizeSpeakingProfile(tutorState.speakingProfile, tutorState.profile)
    : null;
  if (speakingProfile) {
    if (speakingProfile.baseline) {
      const title = document.createElement('strong');
      title.textContent = speakingProfile.baseline.status === 'completed' ? 'Provisional baseline' : 'Baseline incomplete';
      tutorProfile.appendChild(title);
      appendDiagnosticFindings(tutorProfile, speakingProfile.baseline);
      return;
    }
    const summary = document.createElement('div');
    summary.className = 'tutor-speaking-level';
    const level = document.createElement('strong');
    level.textContent = speakingProfile.overallLevel;
    const ceiling = document.createElement('span');
    ceiling.textContent = `${speakingProfile.contentCeiling} content`;
    summary.appendChild(level);
    summary.appendChild(ceiling);
    tutorProfile.appendChild(summary);
    const dimensionOrder = ['interaction', 'listening', 'fluency', 'grammar'];
    dimensionOrder.forEach((dimension) => {
      const signal = speakingProfile.dimensions[dimension];
      const row = document.createElement('div');
      row.className = `tutor-profile-row${signal.confidence > 0 ? ' is-measured' : ''}`;
      const label = document.createElement('span');
      label.textContent = dimension.charAt(0).toUpperCase() + dimension.slice(1);
      const value = document.createElement('strong');
      value.textContent = signal.confidence > 0
        ? `${signal.level} provisional · ${signal.evidenceCount} samples`
        : `${signal.level} \u00b7 baseline needed`;
      const meter = document.createElement('div');
      meter.className = 'tutor-profile-meter';
      meter.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('span');
      fill.style.width = signal.confidence > 0 ? `${Math.max(14, Math.round((signal.score || 0.25) * 100))}%` : '0%';
      meter.appendChild(fill);
      row.appendChild(label);
      row.appendChild(value);
      row.appendChild(meter);
      tutorProfile.appendChild(row);
    });
    return;
  }
  const profile = normalizeTutorProfile(tutorState.profile);
  const hasProfile = profile.estimatedLevel !== 'unknown'
    || profile.strengths.length
    || profile.recurringMistakes.length
    || profile.targetGrammar.length
    || profile.targetVocabulary.length;
  if (!hasProfile) {
    const empty = document.createElement('div');
    empty.className = 'tutor-empty';
    empty.textContent = copy.tutorProfileEmpty;
    tutorProfile.appendChild(empty);
    return;
  }
  const rows = [
    [copy.tutorProfileLevel, profile.estimatedLevel],
    [copy.tutorProfileConfidence, `${Math.round(profile.confidence * 100)}%`],
    [copy.tutorProfileFocus, [
      ...profile.targetGrammar.slice(0, 3),
      ...profile.targetVocabulary.slice(0, 3)
    ].join(', ')]
  ];
  rows.forEach(([label, value]) => {
    if (!value) {
      return;
    }
    const row = document.createElement('div');
    row.className = 'tutor-profile-row';
    const labelElement = document.createElement('span');
    labelElement.textContent = label;
    const valueElement = document.createElement('strong');
    valueElement.textContent = value;
    row.appendChild(labelElement);
    row.appendChild(valueElement);
    tutorProfile.appendChild(row);
  });
}

function findTutorAudioClip(sessionId, clipId) {
  return tutorState.audioClips.find((clip) => clip.sessionId === sessionId && clip.id === clipId)
    || tutorState.v2Sessions.find((session) => session.id === sessionId)?.audioClips?.find((clip) => clip.id === clipId)
    || null;
}

function normalizeTutorV2SessionList(payload = {}) {
  const records = Array.isArray(payload) ? payload : payload?.sessions;
  if (!Array.isArray(records)) return [];
  return records.flatMap((record) => {
    if (!record || typeof record !== 'object') return [];
    const id = String(record.id || '').trim();
    if (!id) return [];
    return [{
      id,
      status: String(record.status || 'completed'),
      diagnostic: record.diagnostic || null,
      mode: normalizeTutorV2Mode(record.mode),
      mission: normalizeTutorV2Mission(record.mission || {}),
      outcome: record.outcome && typeof record.outcome === 'object' ? record.outcome : null,
      model: String(record.model || ''),
      audioClips: normalizeTutorAudioClips(record.audioClips || []),
      turns: normalizeTutorSessions([{ id, turns: record.turns || [] }])[0]?.turns || [],
      voice: String(record.voice || ''),
      turnCount: Math.max(0, Number(record.turnCount) || 0),
      startedAt: Number(record.startedAt) || 0,
      endedAt: Number(record.endedAt) || null,
      updatedAt: Number(record.updatedAt) || Number(record.endedAt) || Number(record.startedAt) || 0
    }];
  });
}

function getTutorSessionHistory() {
  const legacyById = new Map(tutorState.sessions.map((session) => [session.id, session]));
  const merged = tutorState.v2Sessions.map((record) => {
    const legacy = legacyById.get(record.id);
    legacyById.delete(record.id);
    return {
      ...(legacy || {}),
      ...record,
      topic: record.mission?.title || record.mission?.topic || legacy?.topic || '',
      lessonPlan: legacy?.lessonPlan || null,
      turns: record.turns?.length ? record.turns : (Array.isArray(legacy?.turns) ? legacy.turns : []),
      summary: legacy?.summary || null,
      turnCount: record.turnCount || legacy?.turns?.length || 0
    };
  });
  legacyById.forEach((session) => {
    merged.push({
      ...session,
      turnCount: Array.isArray(session.turns) ? session.turns.length : 0,
      updatedAt: Number(session.updatedAt) || Number(session.endedAt) || Number(session.startedAt) || 0
    });
  });
  return merged.sort((left, right) => right.updatedAt - left.updatedAt).slice(0, 25);
}

async function refreshTutorSessionHistory() {
  if (tutorState.sessionHistoryLoading) return;
  tutorState.sessionHistoryLoading = true;
  tutorState.sessionHistoryError = '';
  renderTutorLogs(i18n[state.language]);
  try {
    tutorState.v2Sessions = normalizeTutorV2SessionList(await listTutorV2Sessions());
  } catch (error) {
    tutorState.sessionHistoryError = error?.message || i18n[state.language].tutorSessionsError;
  } finally {
    tutorState.sessionHistoryLoading = false;
    renderTutorLogs(i18n[state.language]);
  }
}

async function deleteTutorSpeakingSession(sessionId) {
  const id = String(sessionId || '').trim();
  if (!id || tutorState.currentSession?.id === id || tutorState.deletingSessionIds.has(id)) return;
  const copy = i18n[state.language];
  const session = getTutorSessionHistory().find((entry) => entry.id === id);
  const title = session?.topic || session?.mission?.title || copy.tutorPageTitle;
  if (!window.confirm(formatCopy(copy.tutorDeleteSessionConfirm, { title }))) return;

  tutorState.deletingSessionIds.add(id);
  tutorState.sessionHistoryError = '';
  renderTutorLogs(copy);
  try {
    const deletion = await deleteTutorV2Session(id);
    if (deletion?.profile) {
      tutorState.speakingProfile = normalizeSpeakingProfile(deletion.profile, tutorState.profile);
    }
    tutorState.v2Sessions = tutorState.v2Sessions.filter((entry) => entry.id !== id);
    tutorState.sessions = tutorState.sessions.filter((entry) => entry.id !== id);
    tutorState.audioClips = tutorState.audioClips.filter((clip) => clip.sessionId !== id);
    for (const key of tutorState.transcriptTranslations.keys()) {
      if (key.startsWith(`${id}:`)) tutorState.transcriptTranslations.delete(key);
    }
    await persistTutorState();
    try {
      const [today, progress] = await Promise.all([getTutorV2Today(), getTutorV2Progress()]);
      applyTutorV2Today(today || {});
      tutorState.progress = progress || tutorState.progress;
      if (progress?.profile) {
        tutorState.speakingProfile = normalizeSpeakingProfile(progress.profile, tutorState.profile);
      }
    } catch (error) {
      // The session and derived profile are already saved; refresh can happen on the next view load.
    }
  } catch (error) {
    tutorState.sessionHistoryError = error?.message || copy.tutorSessionsError;
  } finally {
    tutorState.deletingSessionIds.delete(id);
    renderTutor();
  }
}

function renderTutorLogs(copy) {
  if (!tutorLogList) {
    return;
  }
  tutorLogList.replaceChildren();
  if (tutorState.sessionHistoryError) {
    const error = document.createElement('div');
    error.className = 'tutor-session-history-status is-error';
    error.textContent = tutorState.sessionHistoryError || copy.tutorSessionsError;
    tutorLogList.appendChild(error);
  }
  const sessions = getTutorSessionHistory();
  if (tutorState.sessionHistoryLoading && !sessions.length) {
    const loading = document.createElement('div');
    loading.className = 'tutor-session-history-status';
    loading.textContent = copy.tutorSessionsLoading;
    tutorLogList.appendChild(loading);
    return;
  }
  if (!sessions.length) {
    const empty = document.createElement('div');
    empty.className = 'tutor-empty';
    empty.textContent = copy.tutorLogEmpty;
    tutorLogList.appendChild(empty);
    return;
  }
  sessions.forEach((session) => {
    const card = document.createElement('div');
    card.className = 'tutor-log-item';
    const header = document.createElement('div');
    header.className = 'tutor-log-item-header';
    const heading = document.createElement('div');
    heading.className = 'tutor-log-item-heading';
    const title = document.createElement('div');
    title.className = 'tutor-log-item-title';
    title.textContent = session.topic || session.mission?.title || session.lessonPlan?.topic || copy.tutorPageTitle;
    const meta = document.createElement('div');
    meta.className = 'tutor-log-item-meta';
    meta.textContent = [
      formatTutorTimestamp(session.startedAt),
      session.mode || normalizeTutorVocabularyLevel(session.vocabularyLevel || tutorState.vocabularyLevel),
      `${session.turnCount ?? session.turns.length} turns`,
      session.diagnostic?.version < 2 ? 'Older baseline: limited evidence'
        : session.diagnostic ? `${session.diagnostic.status !== 'completed' ? 'Baseline incomplete' : 'Provisional baseline'} - ${session.diagnostic.progress?.sampledAreas || 0} of 4 areas sampled` : ''
    ].filter(Boolean).join(' - ');
    heading.appendChild(title);
    heading.appendChild(meta);
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'tutor-session-delete';
    deleteButton.dataset.sessionId = session.id;
    deleteButton.disabled = tutorState.deletingSessionIds.has(session.id)
      || tutorState.currentSession?.id === session.id;
    deleteButton.textContent = tutorState.deletingSessionIds.has(session.id)
      ? copy.tutorDeletingSession
      : copy.tutorDeleteSession;
    header.appendChild(heading);
    if (session.diagnostic?.version && session.diagnostic.status !== 'completed') {
      const resume = document.createElement('button');
      resume.type = 'button'; resume.className = 'tutor-session-resume';
      resume.textContent = 'Resume baseline'; resume.dataset.sessionId = session.id;
      resume.disabled = Boolean(tutorState.currentSession);
      header.appendChild(resume);
    }
    if (session.diagnostic?.version) {
      const audit = document.createElement('button'); audit.type = 'button'; audit.className = 'tutor-session-reassess';
      audit.textContent = 'Re-evaluate baseline'; audit.dataset.sessionId = session.id;
      audit.disabled = Boolean(tutorState.currentSession || tutorState.reassessingId);
      header.appendChild(audit);
    }
    header.appendChild(deleteButton);
    card.appendChild(header);

    const summary = normalizeTutorSessionSummary(session.summary);
    const overviewText = summary?.overview || session.outcome?.overview || '';
    if (overviewText) {
      const overview = document.createElement('div');
      overview.className = 'tutor-log-summary';
      overview.textContent = overviewText;
      card.appendChild(overview);
    }

    const clipButtons = [];
    session.turns.forEach((turn) => {
      (turn.audioClipIds || []).forEach((clipId) => {
        const clip = findTutorAudioClip(session.id, clipId);
        if (clip) {
          clipButtons.push({ turn, clip });
        }
      });
    });
    if (clipButtons.length) {
      const audioRow = document.createElement('div');
      audioRow.className = 'tutor-log-audio-row';
      clipButtons.slice(0, 6).forEach(({ turn, clip }, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tutor-audio-play';
        button.dataset.sessionId = clip.sessionId;
        button.dataset.clipId = clip.id;
        button.textContent = `${copy.tutorReplayAudio} ${index + 1} (${turn.role === 'user' ? copy.tutorUserLabel : copy.tutorAssistantLabel})`;
        audioRow.appendChild(button);
      });
      card.appendChild(audioRow);
    }
    tutorLogList.appendChild(card);
  });
}

function renderTutorMission() {
  renderTutorLearningPlan();
  const mission = normalizeTutorV2Mission(tutorState.mission || {});
  const diagnostic = tutorState.currentSession ? tutorState.activityState?.diagnostic : null;
  if (tutorMissionTitle) tutorMissionTitle.textContent = mission.title;
  if (tutorMissionObjective) tutorMissionObjective.textContent = mission.objective;
  if (tutorMissionMeta) {
    tutorMissionMeta.replaceChildren();
    (diagnostic ? [
      'Adaptive baseline', '8-10 min', `${diagnostic.evidence.length} answers sampled`,
      `${diagnosticReport(diagnostic).progress.sampledAreas} of 4 areas sampled`
    ] : [
      mission.level,
      `${mission.durationMinutes} min`,
      `${Math.round(mission.successTarget * 100)}% target`,
      tutorState.dueReviews.length ? `${tutorState.dueReviews.length} due` : 'No reviews due'
    ]).forEach((value) => {
      const chip = document.createElement('span');
      chip.textContent = value;
      tutorMissionMeta.appendChild(chip);
    });
  }
  tutorModeSelector?.querySelectorAll('[data-tutor-mode]').forEach((button) => {
    const active = button.dataset.tutorMode === tutorState.mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function renderTutorCurrentActivity() {
  const blueprint = normalizeTutorV2LessonBlueprint(tutorState.blueprint || {});
  const stateValue = blueprint
    ? normalizeTutorV2ActivityState(tutorState.activityState || {}, blueprint)
    : null;
  const activity = blueprint && stateValue
    ? getTutorV2CurrentActivity(blueprint, stateValue)
    : null;
  if (tutorCurrentPhase) {
    tutorCurrentPhase.textContent = stateValue?.diagnostic ? 'Baseline conversation' : activity
      ? activity.phase.replaceAll('_', ' ')
      : 'Ready';
  }
  if (tutorCurrentGoal) {
    tutorCurrentGoal.textContent = activity?.goal || tutorState.mission?.objective || 'Start today\'s mission';
  }
  if (tutorActivityProgress) {
    tutorActivityProgress.parentElement.hidden = Boolean(stateValue?.diagnostic);
    const total = blueprint?.activities.length || 1;
    const completed = stateValue?.completedActivityIds.length || 0;
    const progress = stateValue?.diagnostic ? diagnosticReport(stateValue.diagnostic).coverage
      : stateValue?.status === 'completed' ? 1 : Math.min(1, completed / total);
    tutorActivityProgress.style.width = `${Math.round(progress * 100)}%`;
  }
  renderBaselineProgress();
}

function renderBaselineProgress() {
  const element = document.querySelector('#tutor-baseline-progress');
  const diagnostic = tutorState.activityState?.diagnostic;
  if (!element) return;
  element.hidden = !tutorState.currentSession || !diagnostic;
  if (element.hidden) return;
  const report = diagnosticReport(diagnostic); const progress = report.progress;
  const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  element.replaceChildren();
  const title = document.createElement('strong'); title.textContent = progress.phase;
  const time = document.createElement('div'); time.textContent = `${clock(progress.elapsedMs)} active · ${progress.remainingMaxMs
    ? `about ${Math.ceil(progress.remainingMinMs / 60000)}-${Math.ceil(progress.remainingMaxMs / 60000)} min remaining` : 'finishing this exchange'}`;
  const coverage = document.createElement('div'); coverage.textContent = `${progress.sampledAreas} of 4 areas sampled · Current: ${progress.currentSkill}`;
  const areas = document.createElement('ul');
  for (const domain of report.domains) {
    const item = document.createElement('li'); item.textContent = `${domain.domain}: ${domain.sampleCount >= 2 ? 'sampled' : `${domain.sampleCount}/2 samples`}`;
    item.dataset.sampled = String(domain.sampleCount >= 2); areas.appendChild(item);
  }
  element.append(title, time, coverage, areas);
}
setInterval(() => { if (tutorState.currentSession?.status === 'active') renderBaselineProgress(); }, 1000);

function renderTutorLearningPlan() {
  const element = document.querySelector('#tutor-learning-plan');
  if (!element) return;
  const plan = tutorState.learningPlan;
  element.hidden = Boolean(tutorState.currentSession) || !plan;
  if (element.hidden) return;
  element.replaceChildren();
  const baseline = tutorState.speakingProfile?.baseline;
  if (baseline) {
    const resultTitle = document.createElement('h3'); resultTitle.textContent = 'Your baseline findings'; element.appendChild(resultTitle);
    appendDiagnosticFindings(element, baseline);
  }
  const title = document.createElement('h3'); title.textContent = 'Your next five lessons'; element.appendChild(title);
  if (plan.status === 'failed') {
    const error = document.createElement('p'); error.textContent = plan.error;
    const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = 'Retry preparing plan';
    retry.onclick = async () => { try { tutorState.learningPlan = (await retryTutorLearningPlan()).learningPlan; renderTutor(); }
      catch (error) { tutorState.error = error.message; renderTutor(); } };
    element.append(error, retry); return;
  }
  const completed = plan.lessons.filter(l => l.status === 'completed').length;
  const summary = document.createElement('p'); summary.textContent = `${completed} lesson objectives completed · Delayed reviews are tracked separately`;
  element.appendChild(summary);
  const list = document.createElement('ol');
  plan.lessons.forEach((lesson, index) => {
    const row = document.createElement('li');
    const details = document.createElement('details'); details.open = index === completed;
    const heading = document.createElement('summary');
    const name = document.createElement('strong'); name.textContent = `${lesson.title} · ${lesson.durationMinutes} min${lesson.status === 'completed' ? ' · Completed' : ''}`;
    const objective = document.createElement('p'); objective.textContent = lesson.objective;
    const reason = document.createElement('p'); reason.textContent = `${lesson.reason} ${lesson.scenario}`;
    const criteria = document.createElement('small'); criteria.textContent = `${lesson.independentProbeKeys.length}/2 distinct independent performances`;
    heading.appendChild(name); details.append(heading, objective, reason, criteria);
    if (lesson.status !== 'completed') {
      const start = document.createElement('button'); start.type = 'button'; start.textContent = `Start lesson ${index + 1}`;
      start.className = index === completed ? 'primary' : 'ghost';
      start.disabled = lesson.status === 'locked'; start.title = lesson.status === 'locked' ? 'Complete the preceding prerequisite lesson first.' : lesson.objective;
      start.onclick = () => void startTutorSession({ planLessonId: lesson.id }); details.appendChild(start);
    }
    row.appendChild(details);
    list.appendChild(row);
  });
  element.appendChild(list);
}

async function reEvaluateTutorBaseline(sessionId) {
  if (tutorState.reassessingId || tutorState.currentSession) return;
  tutorState.reassessingId = sessionId; tutorState.error = ''; renderTutor();
  try {
    await reassessTutorBaseline(sessionId);
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      const snapshot = (await getTutorV2Session(sessionId)).session;
      const audit = snapshot.reassessment;
      if (audit?.status === 'failed') throw new Error(audit.error);
      if (audit?.status === 'completed') {
        tutorState.outcome = snapshot.outcome;
        const [today, progress, history] = await Promise.all([getTutorV2Today(), getTutorV2Progress(), listTutorV2Sessions()]);
        applyTutorV2Today(today); tutorState.progress = progress;
        tutorState.v2Sessions = normalizeTutorV2SessionList(history);
        tutorState.activeView = 'practice'; return;
      }
      if (tutorStatus) tutorStatus.textContent = `Re-evaluating baseline: ${audit?.completed || 0}/${audit?.total || '?'} answers`;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    throw new Error('Reassessment is still running. Your original results remain available; check this session again shortly.');
  } catch (error) { tutorState.error = error.message; }
  finally { tutorState.reassessingId = ''; renderTutor(); }
}

function renderTutorDueReviews() {
  if (!tutorDueReviews) return;
  tutorDueReviews.replaceChildren();
  const due = Array.isArray(tutorState.dueReviews) ? tutorState.dueReviews.slice(0, 4) : [];
  if (!due.length) {
    const empty = document.createElement('div');
    empty.className = 'tutor-empty';
    empty.textContent = 'Nothing due today.';
    tutorDueReviews.appendChild(empty);
    return;
  }
  due.forEach((item) => {
    const skill = TUTOR_SKILL_GRAPH.find((entry) => entry.id === item.skillId);
    const row = document.createElement('div');
    row.className = 'tutor-due-item';
    const title = document.createElement('strong');
    title.textContent = skill?.title || item.skillId;
    const prompt = document.createElement('span');
    prompt.textContent = item.prompt || skill?.objective || '';
    row.appendChild(title);
    row.appendChild(prompt);
    tutorDueReviews.appendChild(row);
  });
}

function renderTutorSessionReview() {
  if (!tutorSessionReview) return;
  const outcome = tutorState.outcome;
  tutorSessionReview.replaceChildren();
  tutorSessionReview.hidden = !outcome || Boolean(outcome.diagnostic && tutorState.learningPlan && !tutorState.currentSession);
  if (!outcome) return;
  const title = document.createElement('div');
  title.className = 'tutor-section-title';
  title.textContent = 'Session review';
  const overview = document.createElement('p');
  overview.textContent = outcome.overview || '';
  const win = document.createElement('div');
  win.className = 'tutor-review-win';
  win.textContent = Array.isArray(outcome.wins) && outcome.wins.length
    ? outcome.wins[0]
    : 'You completed focused speaking practice.';
  const priority = document.createElement('div');
  priority.className = 'tutor-review-priority';
  priority.textContent = outcome.priorityWeakness || '';
  tutorSessionReview.appendChild(title);
  tutorSessionReview.appendChild(overview);
  tutorSessionReview.appendChild(win);
  if (priority.textContent) tutorSessionReview.appendChild(priority);
  if (outcome.diagnostic) appendDiagnosticFindings(tutorSessionReview, outcome.diagnostic);
}

function appendDiagnosticFindings(container, report) {
  const labels = { independent: 'Demonstrated independently', supported: 'Demonstrated with help',
    not_yet_demonstrated: 'Not yet demonstrated', not_assessed: 'Not assessed' };
  const list = document.createElement('dl'); list.className = 'tutor-diagnostic-findings';
  const completion = document.createElement('p');
  completion.textContent = report.version < 2 ? 'Older baseline: limited evidence. Re-evaluate it before treating these findings as validated targets.'
    : report.completionReason === 'sufficient_coverage'
    ? 'Baseline sufficiently sampled. These findings remain provisional.'
    : report.completionReason === 'time_limit_partial' ? 'Time limit reached. Some skills still need more samples.'
      : report.status === 'paused' ? 'Baseline incomplete. Your findings are saved for the next conversation.' : 'Baseline in progress.';
  container.appendChild(completion);
  for (const item of report.domains || []) {
    const term = document.createElement('dt'); term.textContent = item.domain;
    const detail = document.createElement('dd');
    detail.textContent = `${labels[item.status] || 'Not assessed'}${item.level ? ` - provisional ${item.level}` : ''} (${item.sampleCount} samples)`;
    for (const example of item.examples || []) {
      const finding = document.createElement('p');
      finding.textContent = `"${example.answer}" - ${example.observation} (${labels[example.outcome] || 'Uncertain'})`;
      detail.appendChild(finding);
    }
    list.append(term, detail);
  }
  container.appendChild(list);
  for (const need of report.supportNeeds || []) {
    const support = document.createElement('p'); support.textContent = `${need.subject} support: ${need.phrase}`;
    container.appendChild(support);
  }
  const untested = document.createElement('p');
  untested.textContent = `Not assessed: ${(report.unassessed || []).join(', ')}.`;
  container.appendChild(untested);
}

function renderTutorProgress() {
  const progress = tutorState.progress;
  if (tutorProgressLevels) {
    tutorProgressLevels.replaceChildren();
    const metrics = progress?.learningMetrics || tutorState.learningMetrics;
    const values = metrics ? [
      ['Active practice', `${Math.round(metrics.activeMinutes)} min`],
      ['Valid answers', metrics.attempts], ['Independent', `${metrics.independent}/${metrics.attempts}`],
      ['With support', metrics.supported], ['Skills demonstrated', metrics.skillsDemonstrated],
      ['Skills needing practice', metrics.skillsNeedingPractice], ['Scheduled reviews completed', metrics.completedReviews],
      ['Seven-day retention', metrics.sevenDayRetention.rate == null ? 'Not enough data'
        : `${Math.round(metrics.sevenDayRetention.rate * 100)}% (${metrics.sevenDayRetention.attempts} attempts)`]
    ] : [['Learning evidence', 'Not enough data']];
    for (const [label, value] of values) {
      const item = document.createElement('div'); item.className = 'tutor-learning-metric';
      const name = document.createElement('span'); name.textContent = label;
      const number = document.createElement('strong'); number.textContent = String(value);
      item.append(name, number); tutorProgressLevels.appendChild(item);
    }
    const weekly = document.querySelector('#tutor-weekly-progress'); weekly?.replaceChildren();
    if (weekly && metrics) {
      const title = document.createElement('h3'); title.textContent = 'Weekly practice'; weekly.appendChild(title);
      const table = document.createElement('table');
      const header = document.createElement('tr');
      for (const label of ['Week ending', 'Active minutes', 'Independent answers', 'With support']) {
        const th = document.createElement('th'); th.textContent = label; header.appendChild(th);
      }
      table.appendChild(header);
      for (const week of metrics.weekly) {
        const row = document.createElement('tr');
        for (const value of [new Date(week.endedAt).toLocaleDateString(), Math.round(week.activeMinutes),
          `${week.independent}/${week.attempts}`, week.supported]) {
          const td = document.createElement('td'); td.textContent = String(value); row.appendChild(td);
        }
        table.appendChild(row);
      }
      weekly.appendChild(table);
      const heading = document.createElement('h3'); heading.textContent = 'Results by target and difficulty'; weekly.appendChild(heading);
      for (const item of metrics.comparable) {
        const row = document.createElement('p'); const skill = TUTOR_SKILL_GRAPH.find(s => s.id === item.skillId);
        row.textContent = `${skill?.title || item.skillId} (${typeof item.band === 'number' ? ['A1', 'A2', 'B1', 'B2'][item.band] : item.band}): ${item.independent}/${item.attempts} independently, ${item.supported} with support`;
        if (item.recent && item.previous) row.textContent += ` · Last 7 days: ${item.recent.independent}/${item.recent.attempts}; preceding 7 days: ${item.previous.independent}/${item.previous.attempts}`;
        weekly.appendChild(row);
      }
    }
  }
  if (tutorProgressDimensions) {
    tutorProgressDimensions.replaceChildren();
    const profile = normalizeSpeakingProfile(progress?.profile || tutorState.speakingProfile, tutorState.profile);
    if (profile.baseline) appendDiagnosticFindings(tutorProgressDimensions, profile.baseline);
    TUTOR_SPEAKING_DIMENSIONS.forEach((dimension) => {
      const signal = profile.dimensions[dimension];
      if (profile.baseline || !signal.evidenceCount) return;
      const row = document.createElement('p');
      row.textContent = `${dimension}: provisional ${signal.level} (${signal.evidenceCount} samples)`;
      tutorProgressDimensions.appendChild(row);
    });
  }
  if (tutorProgressSkills) {
    tutorProgressSkills.replaceChildren();
    const mastery = progress?.mastery || {};
    const priorityIds = progress?.profile?.prioritySkills?.length
      ? progress.profile.prioritySkills
      : Object.keys(mastery).sort((a, b) => (mastery[a]?.mastery || 0) - (mastery[b]?.mastery || 0)).slice(0, 6);
    if (!priorityIds.length) {
      const empty = document.createElement('div');
      empty.className = 'tutor-empty';
      empty.textContent = 'Complete the baseline to identify priority skills.';
      tutorProgressSkills.appendChild(empty);
    }
    priorityIds.slice(0, 6).forEach((id) => {
      const skill = TUTOR_SKILL_GRAPH.find((entry) => entry.id === id);
      if (!skill) return;
      const row = document.createElement('p'); row.textContent = `${skill.title} · ${skill.level}`;
      tutorProgressSkills.appendChild(row);
    });
  }
  if (tutorProgressSessions) {
    tutorProgressSessions.replaceChildren();
    const sessions = Array.isArray(progress?.recentSessions) ? progress.recentSessions.slice(0, 6) : [];
    if (!sessions.length) {
      const empty = document.createElement('div');
      empty.className = 'tutor-empty';
      empty.textContent = 'Your completed missions will appear here.';
      tutorProgressSessions.appendChild(empty);
    }
    sessions.forEach((session) => {
      const row = document.createElement('div');
      row.className = 'tutor-progress-session';
      const title = document.createElement('strong');
      title.textContent = session.mission?.title || 'Speaking mission';
      const meta = document.createElement('span');
      meta.textContent = [formatTutorTimestamp(session.startedAt), session.mode].filter(Boolean).join(' \u00b7 ');
      const outcome = document.createElement('p');
      outcome.textContent = session.outcome?.overview || '';
      row.appendChild(title);
      row.appendChild(meta);
      if (outcome.textContent) row.appendChild(outcome);
      tutorProgressSessions.appendChild(row);
    });
  }
}

function renderTutorView() {
  const showProgress = tutorState.activeView === 'progress';
  const showSessions = tutorState.activeView === 'sessions';
  if (tutorPracticeView) tutorPracticeView.hidden = showProgress || showSessions;
  if (tutorProgressView) tutorProgressView.hidden = !showProgress;
  if (tutorSessionsView) tutorSessionsView.hidden = !showSessions;
  if (tutorViewPractice) {
    tutorViewPractice.classList.toggle('is-active', !showProgress && !showSessions);
    tutorViewPractice.setAttribute('aria-selected', String(!showProgress && !showSessions));
  }
  if (tutorViewProgress) {
    tutorViewProgress.classList.toggle('is-active', showProgress);
    tutorViewProgress.setAttribute('aria-selected', String(showProgress));
  }
  if (tutorViewSessions) {
    tutorViewSessions.classList.toggle('is-active', showSessions);
    tutorViewSessions.setAttribute('aria-selected', String(showSessions));
  }
}

function getTutorStatusText(copy) {
  if (tutorState.error) {
    return tutorState.error;
  }
  if (tutorState.status === 'planning') {
    return copy.tutorStatusPlanning;
  }
  if (tutorState.status === 'connecting') {
    return copy.tutorStatusConnecting;
  }
  if (tutorState.status === 'listening') {
    return copy.tutorStatusListening;
  }
  if (tutorState.status === 'thinking') {
    return copy.tutorStatusThinking;
  }
  if (tutorState.status === 'speaking') {
    return copy.tutorStatusSpeaking;
  }
  if (tutorState.status === 'stopped') {
    return copy.tutorStatusStopped;
  }
  if (tutorState.status === 'error') {
    return copy.tutorStatusError;
  }
  return copy.tutorStatusIdle;
}

function renderTutorSpeechRateControl(copy) {
  if (tutorSpeechRateLabel) {
    tutorSpeechRateLabel.textContent = isTutorLiveModel(tutorState.voiceModel) ? 'Preferred speaking pace' : copy.tutorSpeechRate;
  }
  const speechRate = normalizeTutorSpeechRate(tutorState.speechRate);
  const label = isTutorLiveModel(tutorState.voiceModel)
    ? (speechRate < 0.75 ? 'Very slow' : speechRate < 1 ? 'Slow' : speechRate > 1.15 ? 'Brisk' : 'Natural')
    : formatTutorSpeechRate(speechRate);
  if (tutorSpeechRateInput) {
    tutorSpeechRateInput.min = String(TUTOR_SPEECH_RATE_LIMITS.min);
    tutorSpeechRateInput.max = String(TUTOR_SPEECH_RATE_LIMITS.max);
    tutorSpeechRateInput.step = String(TUTOR_SPEECH_RATE_LIMITS.step);
    if (document.activeElement !== tutorSpeechRateInput) {
      tutorSpeechRateInput.value = String(speechRate);
    }
    tutorSpeechRateInput.setAttribute('aria-valuetext', label);
  }
  if (tutorSpeechRateValue) {
    tutorSpeechRateValue.textContent = label;
  }
}

function formatTutorVoiceLabel(value) {
  const voice = normalizeTutorVoice(value);
  return `${voice.charAt(0).toUpperCase()}${voice.slice(1)}`;
}

function isTutorVoiceLocked() {
  return Boolean(tutorState.currentSession)
    || tutorState.status === 'connecting'
    || tutorState.status === 'listening'
    || tutorState.status === 'thinking'
    || tutorState.status === 'speaking';
}

function renderTutorVoiceControl(copy) {
  if (tutorVoiceLabel) {
    tutorVoiceLabel.textContent = copy.tutorVoice;
  }
  const voice = normalizeTutorVoice(tutorState.voice);
  tutorState.voice = voice;
  if (!tutorVoiceSelect) {
    return;
  }
  if (!tutorVoiceSelect.options.length) {
    TUTOR_VOICES.forEach((optionVoice) => {
      const option = document.createElement('option');
      option.value = optionVoice;
      option.textContent = formatTutorVoiceLabel(optionVoice);
      tutorVoiceSelect.appendChild(option);
    });
  }
  Array.from(tutorVoiceSelect.options).forEach((option) => {
    option.disabled = !TUTOR_VOICES.includes(option.value);
    option.textContent = formatTutorVoiceLabel(option.value);
  });
  if (document.activeElement !== tutorVoiceSelect) {
    tutorVoiceSelect.value = voice;
  }
  tutorVoiceSelect.disabled = isTutorVoiceLocked();
}

function renderTutorTranscriptionLanguageControl(copy) {
  if (tutorTranscriptionLanguageLabel) {
    tutorTranscriptionLanguageLabel.textContent = copy.tutorTranscriptionLanguage;
  }
  const language = normalizeTutorV2TranscriptionMode(tutorState.transcriptionLanguage);
  tutorState.transcriptionLanguage = language;
  if (tutorTranscriptionLanguageSelect) {
    const live = isTutorLiveModel(tutorState.voiceModel);
    tutorTranscriptionLanguageSelect.disabled = live;
    tutorTranscriptionLanguageSelect.title = live ? 'GPT-Live generates captions automatically. Manual recognition-language overrides are unavailable.' : '';
    Array.from(tutorTranscriptionLanguageSelect.options).forEach((option) => {
      option.disabled = option.value !== 'auto' && !TUTOR_TRANSCRIPTION_LANGUAGES.includes(option.value);
      if (option.value === 'auto') {
        option.textContent = state.language === 'ja'
          ? '自動（日本語 + 英語）'
          : 'Auto Japanese + English';
      }
      if (option.value === 'ja') {
        option.textContent = copy.tutorTranscriptionJapanese;
      }
      if (option.value === 'en') {
        option.textContent = copy.tutorTranscriptionEnglish;
      }
    });
    if (document.activeElement !== tutorTranscriptionLanguageSelect) {
      tutorTranscriptionLanguageSelect.value = live ? 'auto' : language;
    }
  }
}

function renderTutorVocabularyLevelControl(copy) {
  if (tutorVocabularyLevelLabel) {
    tutorVocabularyLevelLabel.textContent = copy.tutorVocabularyLevel;
  }
  const vocabularyLevel = normalizeTutorVocabularyLevel(tutorState.vocabularyLevel);
  tutorState.vocabularyLevel = vocabularyLevel;
  if (tutorVocabularyLevelSelect) {
    Array.from(tutorVocabularyLevelSelect.options).forEach((option) => {
      option.disabled = !TUTOR_VOCABULARY_LEVELS.includes(option.value);
    });
    if (document.activeElement !== tutorVocabularyLevelSelect) {
      tutorVocabularyLevelSelect.value = vocabularyLevel;
    }
  }
}

function renderTutor() {
  const copy = i18n[state.language];
  if (!tutorPage) {
    return;
  }
  if (tutorPageTitle) {
    tutorPageTitle.textContent = copy.tutorPageTitle;
  }
  if (tutorPageSubtitle) {
    tutorPageSubtitle.textContent = copy.tutorPageSubtitle;
  }
  if (tutorStatus) {
    tutorStatus.textContent = getTutorStatusText(copy);
    tutorStatus.classList.toggle('is-error', Boolean(tutorState.error) || tutorState.status === 'error');
    tutorStatus.classList.toggle('is-thinking', tutorState.status === 'thinking');
  }
  if (tutorAvatar && state.activePage === 'tutor' && !tutorAvatarController) {
    tutorAvatarController = createTutorAvatar({ root: tutorAvatar, audioElement: tutorRemoteAudio,
      onPreferenceChange: (preferences) => {
        Object.assign(tutorState, preferences);
        saveTutorV2PreferencesToStorage();
        void persistTutorV2Preferences();
      },
      onLevel: (level) => {
        tutorState.remoteAudioLevel = level;
        if (isTutorLiveModel(tutorState.voiceModel) && tutorState.liveStarted && !tutorState.liveClosing) {
          if (level > .025) tutorState.liveLastAudioAt = Date.now();
          const speaking = Date.now() - tutorState.liveLastAudioAt < 350;
          tutorState.tutorAudioOutputActive = speaking;
          const status = speaking ? 'speaking' : tutorState.directorStatus === 'assessing' ? 'thinking' : 'listening';
          if (tutorState.status !== status) setTutorRuntimeStatus(status);
        }
      }
    });
  }
  tutorAvatarController?.update({ avatarId: tutorState.avatarId, avatarMotion: tutorState.avatarMotion,
    language: state.language, active: state.activePage === 'tutor' && tutorState.activeView === 'practice',
    live: Boolean(tutorState.currentSession && !['idle', 'stopped', 'error'].includes(tutorState.status)),
    status: tutorState.status, activityState: tutorState.activityState, latestAssessment: tutorState.latestAssessment });
  if (tutorStageActivity) {
    tutorStageActivity.hidden = tutorState.status !== 'thinking';
  }
  if (tutorStageActivityLabel) {
    tutorStageActivityLabel.textContent = copy.tutorPreparing;
  }
  if (tutorStart) {
    setElementText(tutorStart, tutorState.learningPlan ? 'Start custom practice' : state.language === 'ja' ? 'ミッション開始' : 'Start mission');
    tutorStart.classList.toggle('primary', !tutorState.learningPlan);
    tutorStart.classList.toggle('ghost', Boolean(tutorState.learningPlan));
    tutorStart.disabled = tutorState.status === 'connecting'
      || tutorState.status === 'planning'
      || tutorState.status === 'listening'
      || tutorState.status === 'thinking'
      || tutorState.status === 'speaking';
  }
  if (tutorStop) {
    setElementText(tutorStop, copy.tutorStop);
    tutorStop.disabled = !(tutorState.status === 'listening' || tutorState.status === 'thinking' || tutorState.status === 'speaking' || tutorState.status === 'connecting');
  }
  if (tutorMute) {
    setElementText(tutorMute, tutorState.muted ? copy.tutorUnmute : copy.tutorMute);
    tutorMute.disabled = !tutorState.micStream;
    tutorMute.setAttribute('aria-pressed', String(tutorState.muted));
  }
  const sessionActive = Boolean(tutorState.currentSession)
    && ['connecting', 'listening', 'thinking', 'speaking'].includes(tutorState.status);
  if (tutorStage) {
    tutorStage.dataset.sessionLive = String(sessionActive);
  }
  tutorTopicChips?.querySelectorAll('[data-topic-preset]').forEach((chip) => {
    const active = Boolean(tutorState.topic) && chip.dataset.topicPreset === tutorState.topic;
    chip.classList.toggle('is-active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
  if (tutorHandoff) {
    setElementText(tutorHandoff, tutorState.controlPending || tutorLiveHandoff.pending ? copy.tutorHandoffPending : copy.tutorHandoff);
    tutorHandoff.title = copy.tutorHandoffHint;
    tutorHandoff.disabled = !canHandoffTutorTurn() || tutorLiveHandoff.pending || tutorState.controlPending;
  }
  [tutorRepeat, tutorHint, tutorExplain].forEach((button) => {
    if (button) button.disabled = !sessionActive || tutorState.status !== 'listening';
  });
  if (tutorSlower) tutorSlower.disabled = !sessionActive || tutorState.status === 'connecting';
  if (tutorTryAgain) {
    tutorTryAgain.disabled = !sessionActive || !tutorState.activityState?.repairRequired;
  }
  if (tutorDiagnostic) {
    setElementText(tutorDiagnostic, tutorState.resumeBaselineId ? 'Resume baseline' : 'Take baseline');
    tutorDiagnostic.disabled = sessionActive;
    tutorDiagnostic.hidden = !tutorState.diagnosticRecommended && Boolean(tutorState.speakingProfile?.completedDiagnosticAt);
  }
  if (tutorBenchmark) tutorBenchmark.disabled = sessionActive;
  renderTutorSpeechRateControl(copy);
  renderTutorVoiceControl(copy);
  renderTutorTranscriptionLanguageControl(copy);
  renderTutorVocabularyLevelControl(copy);
  if (tutorAudioStatus) {
    tutorAudioStatus.textContent = tutorState.audioSupported ? '' : copy.tutorAudioUnsupported;
  }
  if (tutorLessonTitle) {
    tutorLessonTitle.textContent = copy.tutorLessonTitle;
  }
  if (tutorLessonSubtitle) {
    tutorLessonSubtitle.textContent = copy.tutorLessonSubtitle;
  }
  if (tutorTopicLabel) {
    tutorTopicLabel.textContent = copy.tutorTopicLabel;
  }
  if (tutorTopicInput) {
    tutorTopicInput.placeholder = copy.tutorTopicPlaceholder;
    if (document.activeElement !== tutorTopicInput && tutorTopicInput.value !== tutorState.topic) {
      tutorTopicInput.value = tutorState.topic;
    }
  }
  if (tutorLessonGenerate) {
    setElementText(
      tutorLessonGenerate,
      tutorState.status === 'planning' ? copy.tutorLessonGenerating : copy.tutorLessonGenerate
    );
    tutorLessonGenerate.disabled = tutorState.status === 'planning';
  }
  if (tutorTranscriptTitle) {
    tutorTranscriptTitle.textContent = copy.tutorTranscriptTitle;
  }
  if (tutorFeedbackTitle) {
    tutorFeedbackTitle.textContent = copy.tutorFeedbackTitle;
  }
  if (tutorProfileTitle) {
    tutorProfileTitle.textContent = copy.tutorProfileTitle;
  }
  if (tutorLogTitle) {
    tutorLogTitle.textContent = copy.tutorLogTitle;
  }
  if (tutorLogSubtitle) {
    tutorLogSubtitle.textContent = copy.tutorLogSubtitle;
  }
  if (tutorClearLogs) {
    setElementText(tutorClearLogs, copy.tutorClearLogs);
    tutorClearLogs.disabled = tutorState.status === 'listening'
      || tutorState.status === 'thinking'
      || tutorState.status === 'speaking'
      || tutorState.status === 'connecting';
  }

  renderTutorMission();
  renderTutorCurrentActivity();
  renderTutorDueReviews();
  renderTutorSessionReview();
  renderTutorProgress();
  renderTutorView();
  if (tutorDurationSelect && document.activeElement !== tutorDurationSelect) {
    tutorDurationSelect.value = String(normalizeTutorV2Duration(tutorState.durationMinutes));
  }
  if (tutorExternalSpeechConsent) {
    tutorExternalSpeechConsent.checked = tutorState.externalSpeechConsent;
    tutorExternalSpeechConsent.disabled = isTutorLiveModel(tutorState.voiceModel);
    tutorExternalSpeechConsent.title = isTutorLiveModel(tutorState.voiceModel)
      ? 'Specialist scoring is unavailable for GPT-Live clips with approximate audio alignment.' : '';
  }
  renderTutorLesson(copy);
  renderTutorTranscript(copy);
  renderTutorFeedback(copy);
  renderTutorProfile(copy);
  renderTutorLogs(copy);
}

function formatShareTimestamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return '';
  }
  const locale = state.language === 'ja' ? 'ja-JP' : 'en-US';
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(date);
  } catch (error) {
    return date.toLocaleString();
  }
}

function normalizeShareRecipientEmail(email) {
  return normalizeEmailValue(email);
}

function buildSharePayload() {
  if (!state.documentId) {
    throw new Error(i18n[state.language].workflowStartError);
  }
  const doc = state.documents.find((item) => item.id === state.documentId);
  if (!doc) {
    throw new Error(i18n[state.language].workflowStartError);
  }
  if (!hasDocumentContent(state.text, state.images)) {
    throw new Error(i18n[state.language].shareMissingText);
  }
  const hasProofread = proofreadState.status === 'success' && Boolean(proofreadState.content);
  const proofreadContent = hasProofread
    ? proofreadState.content
    : (typeof doc?.proofreadContent === 'string' ? doc.proofreadContent : '');
  const proofreadUpdatedAt = hasProofread
    ? (proofreadState.updatedAt instanceof Date ? proofreadState.updatedAt.getTime() : Date.now())
    : (Number.isFinite(doc?.proofreadUpdatedAt) ? Math.trunc(doc.proofreadUpdatedAt) : null);
  const workflow = normalizeDocumentWorkflow(doc.workflow);
  const payload = {
    id: state.documentId,
    title: state.title,
    text: state.text,
    images: normalizeDocumentImages(state.images),
    correctionsBaseText: normalizeCorrectionsBaseText(state.correctionsBaseText, state.text),
    vocab: normalizeVocabEntries(state.vocab),
    questions: normalizeQuestionEntries(state.questions),
    proofreadContent,
    proofreadUpdatedAt,
    workflow,
    updatedAt: Date.now()
  };
  if (Number.isFinite(doc?.createdAt)) {
    payload.createdAt = Math.trunc(doc.createdAt);
  }
  return payload;
}

function getWorkflowRoleLabel(copy, role) {
  if (role === 'student') {
    return copy.workflowRoleStudent;
  }
  if (role === 'teacher') {
    return copy.workflowRoleTeacher;
  }
  return '-';
}

function isTeacherWorkflowWorkflow(workflow) {
  const normalized = normalizeDocumentWorkflow(workflow);
  return normalized?.role === 'teacher';
}

function canUseCorrectionsMode() {
  return isTeacherWorkflowWorkflow(state.workflow);
}

function enforceWorkflowModeRules() {
  const workflow = normalizeDocumentWorkflow(state.workflow);
  if (!workflow) {
    if (state.mode === 'corrections') {
      state.mode = 'read';
    }
    return;
  }
  if (workflow.role === 'teacher' && state.mode === 'edit') {
    state.mode = 'read';
    return;
  }
  if (workflow.role === 'student' && state.mode === 'corrections') {
    state.mode = 'read';
  }
}

function getWorkflowStatusLabel(copy, status) {
  if (status === 'submitted') {
    return copy.workflowStatusSubmitted;
  }
  if (status === 'reviewed') {
    return copy.workflowStatusReviewed;
  }
  if (status === 'revision_requested') {
    return copy.workflowStatusRevisionRequested;
  }
  if (status === 'final') {
    return copy.workflowStatusFinal;
  }
  return copy.workflowStatusDraft;
}

function getWorkflowEventLabel(copy, action) {
  if (action === 'share_start') {
    return copy.workflowEventShared;
  }
  if (action === 'share_update') {
    return copy.workflowEventUpdateSubmission;
  }
  if (action === 'submit') {
    return copy.workflowEventSubmit;
  }
  if (action === 'return_review') {
    return copy.workflowEventReturnReview;
  }
  if (action === 'mark_final') {
    return copy.workflowEventMarkFinal;
  }
  return copy.workflowEventShared;
}

function getWorkflowHint(copy, workflow) {
  if (!workflow) {
    return '';
  }
  if (workflow.status === 'final') {
    return copy.workflowHintFinal;
  }
  if (workflow.role === 'student') {
    if (workflow.status === 'submitted') {
      return copy.workflowHintSubmittedStudent;
    }
    if (workflow.status === 'revision_requested') {
      return copy.workflowHintRevisionStudent;
    }
    if (workflow.status === 'reviewed') {
      return copy.workflowHintReviewedStudent;
    }
    return '';
  }
  if (workflow.role === 'teacher') {
    if (workflow.status === 'submitted') {
      return copy.workflowHintSubmittedTeacher;
    }
    if (workflow.status === 'reviewed') {
      return copy.workflowHintReviewedTeacher;
    }
    return '';
  }
  return '';
}

function listWorkflowActions(workflow) {
  if (!workflow || !workflow.id) {
    return [];
  }
  if (workflow.status === 'final') {
    return [];
  }
  if (workflow.role === 'student') {
    const actions = [];
    if (workflow.status === 'submitted') {
      actions.push({ action: 'share_update', primary: true });
    }
    if (workflow.status !== 'submitted') {
      actions.push({ action: 'submit', primary: true });
    }
    if (workflow.status === 'reviewed') {
      actions.push({ action: 'mark_final', primary: false });
    }
    return actions;
  }
  if (workflow.role === 'teacher') {
    return [
      { action: 'return_review', primary: true }
    ];
  }
  return [];
}

function getWorkflowActionLabel(copy, action) {
  if (action === 'submit') {
    return copy.workflowActionSubmit;
  }
  if (action === 'share_update') {
    return copy.workflowActionUpdateSubmission;
  }
  if (action === 'return_review') {
    return copy.workflowActionReturnReview;
  }
  if (action === 'mark_final') {
    return copy.workflowActionMarkFinal;
  }
  return action;
}

function getWorkflowActorLabel(copy, event) {
  const email = normalizeEmailValue(event?.actorEmail);
  if (email) {
    return email;
  }
  if (typeof event?.actorName === 'string' && event.actorName.trim()) {
    return event.actorName.trim();
  }
  return copy.workflowActorUnknown;
}

function getWorkflowEventActorDisplay(copy, event) {
  const email = normalizeEmailValue(event?.actorEmail);
  if (email) {
    return email;
  }
  return getWorkflowActorLabel(copy, event);
}

function getWorkflowEventTargetEmail(workflow, event) {
  const ownerEmail = normalizeEmailValue(workflow?.ownerEmail);
  const partnerEmail = normalizeEmailValue(workflow?.partnerEmail);
  const actorEmail = normalizeEmailValue(event?.actorEmail);
  if (!ownerEmail && !partnerEmail) {
    return '';
  }
  if (actorEmail) {
    if (ownerEmail && actorEmail === ownerEmail) {
      return partnerEmail;
    }
    if (partnerEmail && actorEmail === partnerEmail) {
      return ownerEmail;
    }
  }
  return partnerEmail || ownerEmail;
}

function getWorkflowEventTitle(copy, workflow, event) {
  const actor = getWorkflowEventActorDisplay(copy, event);
  const action = getWorkflowEventLabel(copy, event?.action);
  const status = getWorkflowStatusLabel(copy, event?.status);
  const targetEmail = getWorkflowEventTargetEmail(workflow, event);
  if (targetEmail && event?.action !== 'mark_final') {
    return `${actor} ${action} ${copy.workflowEventTo} ${targetEmail} · ${status}`;
  }
  return `${actor} ${action} · ${status}`;
}

function mergeDocumentFromServer(documentPayload) {
  const normalized = normalizeDocumentEntries([documentPayload])[0];
  if (!normalized) {
    return null;
  }
  const index = state.documents.findIndex((doc) => doc.id === normalized.id);
  if (index === -1) {
    state.documents.unshift(normalized);
  } else {
    state.documents[index] = normalized;
  }
  if (state.documents.length > 1) {
    state.documents.sort((a, b) => {
      const left = Number.isFinite(a?.createdAt) ? a.createdAt : 0;
      const right = Number.isFinite(b?.createdAt) ? b.createdAt : 0;
      return right - left;
    });
  }
  if (state.documentId === normalized.id) {
    applyDocumentToState(normalized);
    if (documentTitleInput && documentTitleInput.value !== state.title) {
      documentTitleInput.value = state.title;
    }
    composerInput.value = state.text;
    renderPreview();
    renderImageGallery();
    renderCorrections();
    renderVocab();
    renderQuestions();
    hydrateProofreadFromDocument(normalized, { reset: false });
    hydrateShareFromDocument(normalized);
    renderUI();
  }
  saveDocumentsToStorage({ syncServer: false });
  if (authState.authenticated) {
    clearWorkspaceSyncQueue();
    scheduleWorkspaceSync({ immediate: true, full: true });
  }
  renderDocumentList();
  return normalized;
}

async function handleWorkflowTransition(action) {
  const copy = i18n[state.language];
  if (!WORKFLOW_TRANSITION_ACTIONS.has(action)) {
    return;
  }
  if (!authState.authenticated) {
    shareState.error = copy.shareRequiresAuth;
    shareState.message = '';
    renderSharePanel();
    return;
  }
  const activeDocument = getActiveDocumentFromState();
  const workflow = normalizeDocumentWorkflow(activeDocument?.workflow || state.workflow);
  if (!workflow || !workflow.id) {
    shareState.error = copy.workflowStartError;
    shareState.message = '';
    renderSharePanel();
    return;
  }
  shareState.sending = true;
  shareState.error = '';
  shareState.message = '';
  renderSharePanel();
  try {
    const result = await requestWorkflowTransition(action, buildSharePayload());
    if (result?.document) {
      mergeDocumentFromServer(result.document);
    }
    await refreshWorkspaceFromServer().catch(() => {});
    shareState.message = copy.workflowTransitionSuccess;
    shareState.error = '';
    shareState.lastSharedAt = new Date();
  } catch (error) {
    shareState.error = error?.message || copy.workflowTransitionError;
    shareState.message = '';
  } finally {
    shareState.sending = false;
    renderSharePanel();
  }
}

async function handleWorkflowShareUpdate() {
  const copy = i18n[state.language];
  if (!authState.authenticated) {
    shareState.error = copy.shareRequiresAuth;
    shareState.message = '';
    renderSharePanel();
    return;
  }
  const activeDocument = getActiveDocumentFromState();
  const workflow = normalizeDocumentWorkflow(activeDocument?.workflow || state.workflow);
  const recipientEmail = normalizeEmailValue(workflow?.partnerEmail);
  if (!workflow || !workflow.id || workflow.role !== 'student' || workflow.status !== 'submitted' || !recipientEmail) {
    shareState.error = copy.shareUpdateError;
    shareState.message = '';
    renderSharePanel();
    return;
  }
  shareState.sending = true;
  shareState.error = '';
  shareState.message = '';
  renderSharePanel();
  try {
    const result = await requestShareWithGoogleUser(recipientEmail, buildSharePayload());
    if (result?.senderDocument) {
      mergeDocumentFromServer(result.senderDocument);
    }
    await refreshWorkspaceFromServer().catch(() => {});
    shareState.message = copy.shareUpdateSuccess;
    shareState.error = '';
    shareState.lastSharedAt = new Date();
  } catch (error) {
    shareState.error = error?.message || copy.shareUpdateError;
    shareState.message = '';
  } finally {
    shareState.sending = false;
    renderSharePanel();
  }
}

function handleWorkflowAction(action) {
  if (action === 'share_update') {
    void handleWorkflowShareUpdate();
    return;
  }
  void handleWorkflowTransition(action);
}

function renderSharePanel() {
  const copy = i18n[state.language];
  const activeDocument = getActiveDocumentFromState();
  const workflow = normalizeDocumentWorkflow(activeDocument?.workflow ?? null);
  const hasWorkflow = Boolean(workflow?.id);
  const isTeacherWorkflowRole = workflow?.role === 'teacher';
  const hasSharedOrigin = Boolean(
    activeDocument?.workflow
    || activeDocument?.sharedByUserId
    || activeDocument?.sharedByEmail
    || activeDocument?.sharedSourceId
  );
  const showShareForm = !hasSharedOrigin && !isTeacherWorkflowRole;
  shareTitle.textContent = hasWorkflow ? copy.workflowPanelTitle : copy.shareTitle;
  shareSubtitle.textContent = hasWorkflow ? copy.workflowPanelSubtitle : copy.shareSubtitle;
  shareUserLabel.textContent = copy.shareUserLabel;
  setElementText(shareSend, copy.shareSend);
  shareSend.hidden = isTeacherWorkflowRole;
  shareUserEmailInput.placeholder = copy.shareUserPlaceholder;
  shareUserEmailInput.disabled = !authState.authenticated || shareState.sending || !showShareForm;
  shareSend.disabled = !authState.authenticated || shareState.sending || !showShareForm;
  if (shareForm) {
    shareForm.hidden = !showShareForm;
  }

  if (workflowCard) {
    workflowCard.hidden = !hasWorkflow;
  }
  if (workflowActions) {
    workflowActions.replaceChildren();
  }
  if (workflowHistoryList) {
    workflowHistoryList.replaceChildren();
  }
  if (hasWorkflow && workflowRoleLabel && workflowRoleValue && workflowPartnerLabel && workflowPartnerValue
    && workflowStatusLabel && workflowStatusValue && workflowUpdatedLabel && workflowUpdatedValue
    && workflowActions && workflowHistoryTitle && workflowHistoryList) {
    workflowRoleLabel.textContent = copy.workflowRoleLabel;
    workflowPartnerLabel.textContent = copy.workflowPartnerLabel;
    workflowStatusLabel.textContent = copy.workflowStatusLabel;
    workflowUpdatedLabel.textContent = copy.workflowUpdatedLabel;
    workflowHistoryTitle.textContent = copy.workflowHistoryTitle;
    workflowRoleValue.textContent = getWorkflowRoleLabel(copy, workflow.role);
    workflowPartnerValue.textContent = workflow.partnerName || workflow.partnerEmail || '-';
    workflowStatusValue.textContent = getWorkflowStatusLabel(copy, workflow.status);
    workflowUpdatedValue.textContent = Number.isFinite(workflow.lastTransitionAt)
      ? formatShareTimestamp(new Date(workflow.lastTransitionAt))
      : '-';

    listWorkflowActions(workflow).forEach((entry) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = entry.primary ? 'primary' : 'ghost';
      setElementText(button, getWorkflowActionLabel(copy, entry.action));
      button.disabled = !authState.authenticated || shareState.sending;
      button.addEventListener('click', () => {
        handleWorkflowAction(entry.action);
      });
      workflowActions.appendChild(button);
    });

    const entries = Array.isArray(workflow.events) ? workflow.events.slice(-6).reverse() : [];
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'workflow-history-empty';
      empty.textContent = copy.workflowNoHistory;
      workflowHistoryList.appendChild(empty);
    } else {
      entries.forEach((entry) => {
        const card = document.createElement('div');
        card.className = 'workflow-event';
        const title = document.createElement('div');
        title.className = 'workflow-event-title';
        title.textContent = getWorkflowEventTitle(copy, workflow, entry);
        const meta = document.createElement('div');
        meta.className = 'workflow-event-meta';
        const actor = getWorkflowActorLabel(copy, entry);
        const timestamp = Number.isFinite(entry.createdAt)
          ? formatShareTimestamp(new Date(entry.createdAt))
          : '';
        meta.textContent = timestamp ? `${actor} · ${timestamp}` : actor;
        card.appendChild(title);
        card.appendChild(meta);
        workflowHistoryList.appendChild(card);
      });
    }
  } else if (workflowRoleValue && workflowPartnerValue && workflowStatusValue && workflowUpdatedValue) {
    workflowRoleValue.textContent = '-';
    workflowPartnerValue.textContent = '-';
    workflowStatusValue.textContent = '-';
    workflowUpdatedValue.textContent = '-';
  }

  let statusText = shareState.error || shareState.message || '';
  if (!statusText && !authState.authenticated) {
    statusText = copy.shareRequiresAuth;
  }
  if (!statusText && hasWorkflow) {
    statusText = getWorkflowHint(copy, workflow);
  }
  if (!hasWorkflow && workflowHistoryList && !workflowHistoryList.children.length) {
    const empty = document.createElement('div');
    empty.className = 'workflow-history-empty';
    empty.textContent = copy.workflowNoHistory;
    workflowHistoryList.appendChild(empty);
  }
  if (!statusText && shareState.lastSharedAt instanceof Date) {
    const formatted = formatShareTimestamp(shareState.lastSharedAt);
    statusText = formatted ? `${copy.shareSuccess} ${formatted}` : copy.shareSuccess;
  }
  shareStatus.textContent = statusText;
}

async function requestShareWithGoogleUser(recipientEmail, documentPayload) {
  const body = {
    recipientEmail,
    sourceDocumentId: documentPayload?.id || state.documentId || '',
    document: documentPayload
  };
  const response = await fetch(SHARE_USER_API_ENDPOINT, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    let message = i18n[state.language].shareError;
    if (data && typeof data.error === 'string' && data.error.trim()) {
      message = data.error.trim();
    } else {
      const fallback = await response.text();
      if (fallback && fallback.trim()) {
        message = fallback.trim();
      }
    }
    throw new Error(`${message}`);
  }
  return data;
}

async function requestWorkflowTransition(action, documentPayload) {
  const response = await fetch(WORKFLOW_TRANSITION_API_ENDPOINT, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      sourceDocumentId: state.documentId,
      document: documentPayload
    })
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].workflowTransitionError);
  }
  return data;
}

async function safeParseJson(response) {
  try {
    return await response.json();
  } catch (error) {
    return null;
  }
}

function buildDocumentLabel(doc, copy) {
  const title = typeof doc.title === 'string' ? doc.title.trim() : '';
  return title || copy.documentUntitled;
}

function formatDocumentUpdatedAt(doc, locale) {
  const timestamp = Number.isFinite(doc.createdAt) ? doc.createdAt : null;
  if (!timestamp) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(timestamp));
  } catch (error) {
    return '';
  }
}

function buildDocumentListMeta(doc, copy, locale) {
  const workflow = normalizeDocumentWorkflow(doc.workflow);
  const workflowStatus = workflow ? getWorkflowStatusLabel(copy, workflow.status) : '';
  const createdAt = formatDocumentUpdatedAt(doc, locale);
  const parts = [];
  if (workflowStatus) {
    parts.push(workflowStatus);
  }
  if (createdAt) {
    const createdLabel = copy.documentCreatedLabel || 'Created:';
    parts.push(`${createdLabel} ${createdAt}`);
  }
  return parts.join(' · ');
}

function buildDocumentListRow(doc, copy, locale) {
  const title = buildDocumentLabel(doc, copy);
  const row = document.createElement('div');
  row.className = 'document-row';
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  row.dataset.documentId = doc.id;
  row.setAttribute('aria-label', `${copy.documentDrawerTitle}: ${title}`);
  const isActive = doc.id === state.documentId;
  row.setAttribute('aria-current', isActive ? 'true' : 'false');
  row.classList.toggle('is-active', isActive);

  const content = document.createElement('div');
  content.className = 'document-row-content';

  const titleElement = document.createElement('div');
  titleElement.className = 'document-row-title';
  titleElement.textContent = title;
  titleElement.title = title;

  const meta = document.createElement('div');
  meta.className = 'document-row-meta';
  meta.textContent = buildDocumentListMeta(doc, copy, locale);

  content.appendChild(titleElement);
  content.appendChild(meta);

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'document-row-delete';
  deleteButton.setAttribute('aria-label', `${copy.documentDelete}: ${title}`);
  deleteButton.setAttribute('title', copy.documentDelete);
  deleteButton.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 3h6l1 2h4v2h-1.2l-1.1 13.2a2 2 0 0 1-2 1.8H8.3a2 2 0 0 1-2-1.8L5.2 7H4V5h4l1-2zm-1.6 4 1 12.1c.1.2.2.4.5.4h6.2c.3 0 .4-.2.5-.4L16.6 7H7.4zm3 2h2v8h-2V9zm-3 0h2v8h-2V9zm8 0h2v8h-2V9z"/>
    </svg>
  `;

  row.appendChild(content);
  row.appendChild(deleteButton);

  row.addEventListener('click', () => {
    if (doc.id === state.documentId) {
      return;
    }
    const nextDocument = state.documents.find((entry) => entry.id === doc.id);
    if (nextDocument) {
      setActiveDocument(nextDocument);
    }
  });

  row.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    event.preventDefault();
    row.click();
  });

  deleteButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const confirmMessage = i18n[state.language].documentDeleteConfirm;
    if (!window.confirm(confirmMessage)) {
      return;
    }
    deleteDocumentById(doc.id);
  });

  return row;
}

function isSharedDocumentListEntry(doc) {
  const workflow = normalizeDocumentWorkflow(doc?.workflow ?? null);
  if (workflow?.role === 'teacher') {
    return true;
  }
  if (workflow?.role === 'student') {
    return false;
  }
  return Boolean(
    (typeof doc?.sharedByUserId === 'string' && doc.sharedByUserId.trim())
    || normalizeEmailValue(doc?.sharedByEmail)
  );
}

function buildDocumentListSection(title, items, emptyText, copy, locale) {
  const section = document.createElement('section');
  section.className = 'document-list-section';

  const heading = document.createElement('h3');
  heading.className = 'document-list-section-title';
  heading.textContent = title;

  const content = document.createElement('div');
  content.className = 'document-list-section-items';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'document-list-empty';
    empty.textContent = emptyText;
    content.appendChild(empty);
  } else {
    items.forEach((doc) => {
      content.appendChild(buildDocumentListRow(doc, copy, locale));
    });
  }

  section.appendChild(heading);
  section.appendChild(content);
  return section;
}

function renderDocumentList() {
  if (!documentsList) {
    return;
  }
  const copy = i18n[state.language];
  const locale = state.language === 'ja' ? 'ja-JP' : 'en-US';
  documentsList.replaceChildren();

  const authoredDocuments = [];
  const sharedDocuments = [];
  state.documents.forEach((doc) => {
    if (isSharedDocumentListEntry(doc)) {
      sharedDocuments.push(doc);
      return;
    }
    authoredDocuments.push(doc);
  });

  documentsList.appendChild(
    buildDocumentListSection(
      copy.documentOwnedSectionTitle || 'Your documents',
      authoredDocuments,
      copy.documentListEmpty,
      copy,
      locale
    )
  );
  documentsList.appendChild(
    buildDocumentListSection(
      copy.documentSharedSectionTitle || 'Shared with you',
      sharedDocuments,
      copy.documentSharedEmpty || copy.documentListEmpty,
      copy,
      locale
    )
  );
  renderVocabularyPage();
}

function renderDocumentControls() {
  const copy = i18n[state.language];
  if (documentTitleLabel) {
    documentTitleLabel.textContent = copy.documentTitleLabel;
  }
  if (documentsDrawerTitle) {
    documentsDrawerTitle.textContent = copy.documentDrawerTitle;
  }
  if (documentsDrawerSubtitle) {
    documentsDrawerSubtitle.textContent = copy.documentDrawerSubtitle;
  }
  if (documentTitleInput) {
    documentTitleInput.placeholder = copy.documentTitlePlaceholder;
    if (documentTitleInput.value !== state.title) {
      documentTitleInput.value = state.title;
    }
    documentTitleInput.readOnly = isActiveDocumentSavedState();
    documentTitleInput.classList.toggle('is-read-only', isActiveDocumentSavedState());
  }
  if (documentSave) {
    setElementText(documentSave, isActiveDocumentSavedState() ? copy.documentSaved : copy.documentSave);
    documentSave.disabled = isActiveDocumentSavedState();
  }
  if (documentNew) {
    setElementText(documentNew, copy.documentNew);
  }
  renderDocumentList();
}

function buildVocabCell(text) {
  const cell = document.createElement('div');
  cell.className = 'vocab-cell';
  cell.textContent = text;
  return cell;
}

function syncPanelToggle(panel, body, button, copy) {
  if (!panel || !body || !button) {
    return;
  }
  const isCollapsed = panel.classList.contains('is-collapsed');
  const nextLabel = isCollapsed ? copy.expand : copy.collapse;
  body.setAttribute('aria-hidden', String(isCollapsed));
  button.setAttribute('aria-expanded', String(!isCollapsed));
  button.setAttribute('aria-label', nextLabel);
  button.setAttribute('title', nextLabel);
  setElementText(button, nextLabel);
}

function setPanelCollapsed(panel, body, button, collapsed) {
  if (!panel || !body || !button) {
    return;
  }
  panel.classList.toggle('is-collapsed', collapsed);
  if (panel === documentsDrawer && app) {
    app.classList.toggle('document-drawer-collapsed', collapsed);
  }
  syncPanelToggle(panel, body, button, i18n[state.language]);
  if (panel === documentsDrawer) {
    applyComposeSidebarWidth();
  }
}

function isComposeDesktopLayout() {
  return typeof window !== 'undefined' && window.innerWidth > COMPOSE_LAYOUT_BREAKPOINT;
}

function getComposeDrawerWidth() {
  return app?.classList.contains('document-drawer-collapsed')
    ? COMPOSE_DRAWER_COLLAPSED_WIDTH
    : COMPOSE_DRAWER_WIDTH;
}

function getComposeSidebarWidthBounds() {
  const min = COMPOSE_SIDEBAR_MIN_WIDTH;
  if (!composePage || !isComposeDesktopLayout()) {
    return { min, max: COMPOSE_SIDEBAR_MAX_WIDTH };
  }
  const composeWidth = composePage.clientWidth || 0;
  if (!composeWidth) {
    return { min, max: COMPOSE_SIDEBAR_MAX_WIDTH };
  }
  const reservedWidth = getComposeDrawerWidth()
    + COMPOSE_MAIN_MIN_WIDTH
    + COMPOSE_RESIZER_WIDTH
    + (COMPOSE_GRID_GAP * 3);
  const maxByLayout = Math.floor(composeWidth - reservedWidth);
  const max = Math.max(min, Math.min(COMPOSE_SIDEBAR_MAX_WIDTH, maxByLayout));
  return { min, max };
}

function clampComposeSidebarWidth(width) {
  const { min, max } = getComposeSidebarWidthBounds();
  const numericWidth = Number.isFinite(width) ? width : COMPOSE_SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.min(max, Math.max(min, numericWidth)));
}

function updateComposeResizerControl(copy = i18n[state.language]) {
  if (!composeResizer) {
    return;
  }
  const { min, max } = getComposeSidebarWidthBounds();
  const currentWidth = clampComposeSidebarWidth(state.sidebarWidth);
  composeResizer.setAttribute('aria-label', copy.sidebarResizeLabel);
  composeResizer.setAttribute('title', copy.sidebarResizeTitle);
  composeResizer.setAttribute('aria-valuemin', String(min));
  composeResizer.setAttribute('aria-valuemax', String(max));
  composeResizer.setAttribute('aria-valuenow', String(currentWidth));
  composeResizer.setAttribute('aria-disabled', String(!isComposeDesktopLayout()));
  composeResizer.tabIndex = isComposeDesktopLayout() ? 0 : -1;
}

function applyComposeSidebarWidth({ persist = false, copy = i18n[state.language] } = {}) {
  if (!composePage) {
    return;
  }
  const nextWidth = clampComposeSidebarWidth(state.sidebarWidth);
  state.sidebarWidth = nextWidth;
  composePage.style.setProperty('--compose-sidebar-width', `${nextWidth}px`);
  updateComposeResizerControl(copy);
  if (persist) {
    safeStorageSet(STORAGE_KEYS.sidebarWidth, String(nextWidth));
  }
}

function hydrateLayoutPreferences() {
  const storedSidebarWidth = Number.parseInt(safeStorageGet(STORAGE_KEYS.sidebarWidth) || '', 10);
  if (Number.isFinite(storedSidebarWidth)) {
    state.sidebarWidth = storedSidebarWidth;
  }
  applyComposeSidebarWidth();
}

function resetComposeSidebarWidth() {
  state.sidebarWidth = COMPOSE_SIDEBAR_DEFAULT_WIDTH;
  applyComposeSidebarWidth({ persist: true });
}

function updateComposeSidebarWidthFromPointer(clientX) {
  const delta = composeSidebarResizeState.startX - clientX;
  state.sidebarWidth = composeSidebarResizeState.startWidth + delta;
  applyComposeSidebarWidth();
}

function stopComposeSidebarResize({ persist = true } = {}) {
  if (!composeSidebarResizeState.active) {
    return;
  }
  if (composeResizer && composeSidebarResizeState.pointerId !== null && typeof composeResizer.releasePointerCapture === 'function') {
    try {
      composeResizer.releasePointerCapture(composeSidebarResizeState.pointerId);
    } catch (error) {
      // Ignore capture cleanup failures.
    }
  }
  composeSidebarResizeState.active = false;
  composeSidebarResizeState.pointerId = null;
  composeResizer?.classList.remove('is-resizing');
  app?.classList.remove('sidebar-resizing');
  document.body.classList.remove('sidebar-resizing');
  if (persist) {
    safeStorageSet(STORAGE_KEYS.sidebarWidth, String(state.sidebarWidth));
  }
}

function startComposeSidebarResize(event) {
  if (!(event instanceof PointerEvent) || event.button !== 0 || !isComposeDesktopLayout()) {
    return;
  }
  event.preventDefault();
  composeSidebarResizeState.active = true;
  composeSidebarResizeState.pointerId = event.pointerId;
  composeSidebarResizeState.startX = event.clientX;
  composeSidebarResizeState.startWidth = clampComposeSidebarWidth(state.sidebarWidth);
  composeResizer?.classList.add('is-resizing');
  app?.classList.add('sidebar-resizing');
  document.body.classList.add('sidebar-resizing');
  if (composeResizer && typeof composeResizer.setPointerCapture === 'function') {
    try {
      composeResizer.setPointerCapture(event.pointerId);
    } catch (error) {
      // Ignore capture support failures.
    }
  }
}

function handleComposeSidebarResizeKeydown(event) {
  if (!composeResizer || !isComposeDesktopLayout()) {
    return;
  }
  const step = event.shiftKey ? 64 : 24;
  const { min, max } = getComposeSidebarWidthBounds();
  let nextWidth = null;
  if (event.key === 'ArrowLeft') {
    nextWidth = clampComposeSidebarWidth(state.sidebarWidth + step);
  } else if (event.key === 'ArrowRight') {
    nextWidth = clampComposeSidebarWidth(state.sidebarWidth - step);
  } else if (event.key === 'Home') {
    nextWidth = min;
  } else if (event.key === 'End') {
    nextWidth = max;
  }
  if (nextWidth === null) {
    return;
  }
  event.preventDefault();
  state.sidebarWidth = nextWidth;
  applyComposeSidebarWidth({ persist: true });
}

function renderUI() {
  const copy = i18n[state.language];
  enforceWorkflowModeRules();
  const isTeacherWorkflow = isTeacherWorkflowWorkflow(state.workflow);
  const canUseCorrections = canUseCorrectionsMode();
  const isReadingMode = state.mode === 'read';
  const isCorrectionsMode = state.mode === 'corrections' && canUseCorrections;

  document.documentElement.lang = state.language;
  applyTheme();

  textSizeControls?.setLanguage(state.language);

  app.classList.toggle('furigana-off', !state.showFurigana);
  app.classList.toggle('reading-mode', isReadingMode);
  app.classList.toggle('corrections-mode', isCorrectionsMode);

  setElementText(languageToggle, copy.languageToggle);
  languageToggle.setAttribute('aria-pressed', state.language === 'ja');

  setElementText(themeToggle, state.theme === 'dark' ? copy.themeToLight : copy.themeToDark);
  themeToggle?.setAttribute('aria-pressed', String(state.theme === 'dark'));

  if (state.mode === 'read') {
    setElementText(modeToggle, copy.modeRead);
  } else if (state.mode === 'corrections' && canUseCorrections) {
    setElementText(modeToggle, copy.modeCorrections);
  } else {
    setElementText(modeToggle, copy.modeEdit);
  }
  modeToggle.setAttribute('aria-pressed', String(state.mode !== 'edit'));

  setElementText(furiganaToggle, state.showFurigana ? copy.furiganaOn : copy.furiganaOff);
  furiganaToggle.setAttribute('aria-pressed', state.showFurigana);

  setElementText(vocabToggle, state.showVocab ? copy.vocabOn : copy.vocabOff);
  vocabToggle.setAttribute('aria-pressed', state.showVocab);

  vocabPanel.style.display = state.showVocab ? 'flex' : 'none';
  syncPanelToggle(vocabPanel, vocabBody, vocabCollapse, copy);
  syncPanelToggle(questionsPanel, questionsBody, questionsCollapse, copy);
  syncPanelToggle(sharePanel, shareBody, shareCollapse, copy);
  syncPanelToggle(documentsDrawer, documentsDrawerBody, documentsDrawerToggle, copy);
  setElementText(clearVocab, copy.clear);
  setElementText(tooltipAdd, copy.addToVocab);
  selectionTitle.textContent = copy.selectionTitle;
  setElementText(selectionTranslate, copy.selectionTranslate);
  if (selectionAddToVocab) {
    setElementText(selectionAddToVocab, copy.selectionAddToVocab);
  }
  setElementText(selectionCopy, copy.selectionCopy);
  setElementText(selectionAsk, copy.selectionAsk);
  setElementText(selectionAskSubmit, copy.selectionAskSubmit);
  selectionAskLabel.textContent = copy.selectionAskLabel;
  selectionAskInput.placeholder = copy.selectionAskPlaceholder;

  document.querySelector('#app-title').textContent = copy.appTitle;
  document.querySelector('#app-subtitle').textContent = copy.appSubtitle;
  document.querySelector('#editor-title').textContent = copy.editorTitle;
  document.querySelector('#editor-subtitle').textContent = copy.editorSubtitle;
  document.querySelector('#vocab-title').textContent = copy.vocabTitle;
  document.querySelector('#vocab-subtitle').textContent = copy.vocabSubtitle;
  questionsTitle.textContent = copy.questionsTitle;
  questionsSubtitle.textContent = copy.questionsSubtitle;
  composerInput.placeholder = copy.editorPlaceholder;
  composerInput.readOnly = state.mode === 'read' || (isTeacherWorkflow && state.mode === 'edit');
  if (correctionsPanel) {
    correctionsPanel.hidden = !isCorrectionsMode;
  }
  applyComposeSidebarWidth({ copy });

  renderDocumentControls();
  renderImageGallery();
  renderCorrections();
  renderProofread();
  renderSharePanel();
  renderAuthControls();
  renderPageView();
  renderVocab();
  renderVocabularyPage();
  renderTutor();
}

function schedulePreviewRender() {
  if (pendingRender) {
    return;
  }
  pendingRender = true;
  requestAnimationFrame(() => {
    pendingRender = false;
    renderPreview();
  });
}

function scheduleCorrectionsRender() {
  if (pendingCorrectionsRender) {
    return;
  }
  pendingCorrectionsRender = true;
  requestAnimationFrame(() => {
    pendingCorrectionsRender = false;
    renderCorrections();
  });
}

function addToVocab(entry) {
  const exists = state.vocab.some((item) => item.word === entry.word && item.reading === entry.reading);
  if (exists) {
    return false;
  }
  state.vocab.unshift({
    word: entry.word,
    reading: entry.reading,
    meaning: entry.meaning,
    addedAt: Date.now()
  });
  saveVocab();
  renderVocab();
  return true;
}

function normalizeSelectionVocabEntry(entry, fallbackText = '') {
  const fallbackRaw = typeof fallbackText === 'string' ? fallbackText.trim() : '';
  const fallbackWord = normalizeLookupWord(fallbackRaw) || fallbackRaw;
  if (!entry || typeof entry !== 'object') {
    if (!fallbackWord) {
      return null;
    }
    return {
      word: fallbackWord,
      reading: !hasKanji(fallbackWord) && hasKana(fallbackWord) ? fallbackWord : '',
      meaning: ''
    };
  }

  const word = typeof entry.word === 'string' && entry.word.trim()
    ? entry.word.trim()
    : fallbackWord;
  let reading = typeof entry.reading === 'string' ? entry.reading.trim() : '';
  if (!reading && word && !hasKanji(word) && hasKana(word)) {
    reading = word;
  }
  const meaning = typeof entry.meaning === 'string' ? entry.meaning.trim() : '';

  if (!word && !reading && !meaning) {
    return null;
  }

  return { word, reading, meaning };
}

function isInformativeSelectionVocabEntry(entry, fallbackText = '') {
  const normalized = normalizeSelectionVocabEntry(entry, fallbackText);
  if (!normalized) {
    return false;
  }
  const fallbackRaw = typeof fallbackText === 'string' ? fallbackText.trim() : '';
  const fallbackWord = normalizeLookupWord(fallbackRaw) || fallbackRaw;
  return Boolean(
    normalized.meaning
    || (normalized.reading && normalized.reading !== fallbackWord)
    || (normalized.word && normalized.word !== fallbackWord)
  );
}

async function requestSelectionVocabularyResolution(text, lookupTarget) {
  const response = await fetch(VOCAB_RESOLVE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      lookupTarget
    })
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'Vocab resolution failed');
  }
  return data;
}

async function resolveSelectionVocabularyEntry(text) {
  const selectionText = typeof text === 'string' ? text.trim() : '';
  if (!selectionText) {
    return null;
  }
  const normalized = normalizeLookupWord(selectionText);
  const selectionTokens = getLineTokens(normalized).filter((token) => token && token.text && !/^\s+$/.test(token.text));
  const lookupTarget = selectionTokens.length === 1
    ? (selectionTokens[0].lookup || normalized)
    : (normalized || selectionText);
  const cacheKey = normalizeLookupWord(lookupTarget) || normalized || selectionText;
  const cached = lookupCache.get(cacheKey) || lookupCache.get(normalized);
  if (cached) {
    return normalizeSelectionVocabEntry(cached, selectionText);
  }

  if (cacheKey) {
    const outcome = await lookupDictionaryEntry(cacheKey);
    const entry = outcome?.entry || null;
    if (entry) {
      lookupCache.set(cacheKey, entry);
      if (normalized && cacheKey !== normalized) {
        lookupCache.set(normalized, entry);
      }
      return entry;
    } else {
      cacheLookupCooldown(cacheKey, outcome?.status || 'miss');
    }
  }

  const resolved = await requestSelectionVocabularyResolution(selectionText, cacheKey);
  const entry = normalizeSelectionVocabEntry(resolved?.entry, selectionText);
  if (!entry) {
    return null;
  }
  if (resolved?.source && resolved.source !== 'fallback' && isInformativeSelectionVocabEntry(entry, selectionText)) {
    lookupCache.set(cacheKey, entry);
    if (normalized && cacheKey !== normalized) {
      lookupCache.set(normalized, entry);
    }
  }
  return entry;
}

function showTooltip(word, target) {
  const copy = i18n[state.language];
  const lookupKey = normalizeLookupWord(word);
  if (
    lookupKey
    && !lookupCache.has(lookupKey)
    && !pendingLookups.has(lookupKey)
    && !isLookupCoolingDown(lookupKey)
  ) {
    ensureLookup(lookupKey);
  }
  const info = lookupCache.get(lookupKey);
  const pending = pendingLookups.has(lookupKey);
  const surfaceWord = target.dataset.surface || word;
  const sourceReading = target.dataset.reading || '';

  const readingText = pending
    ? copy.loading
    : (sourceReading || info?.reading || '---');
  let meaningText = pending
    ? copy.loading
    : (info?.meaning || copy.missingExact);

  if (!pending && info?.meaning && info?.exact === false) {
    const dictionaryReading = info.reading ? ` (${info.reading})` : '';
    const dictionaryWord = info.word || surfaceWord;
    meaningText = `${copy.closestDictionaryMatchLabel}: ${dictionaryWord}${dictionaryReading} · ${info.meaning}`;
  } else if (!pending && info?.meaning && info?.word && surfaceWord && info.word !== surfaceWord) {
    const dictionaryReading = info.reading ? ` (${info.reading})` : '';
    meaningText = `${copy.dictionaryFormLabel}: ${info.word}${dictionaryReading} · ${info.meaning}`;
  }

  tooltip.dataset.word = info?.word || surfaceWord;
  tooltip.dataset.reading = info?.word && info.word !== surfaceWord
    ? (info?.reading || '')
    : (sourceReading || info?.reading || '');
  tooltip.dataset.meaning = info?.meaning || '';
  tooltipAdd.disabled = pending || !info?.meaning;

  if (!pending && !info) {
    logDictionaryDebug('tooltip:miss', {
      lookupKey,
      surfaceWord,
      sourceReading
    });
  }

  tooltipWord.textContent = surfaceWord;
  tooltipReading.textContent = readingText;
  tooltipMeaning.textContent = meaningText;

  tooltip.setAttribute('aria-hidden', 'false');

  const targetRect = target.getBoundingClientRect();
  const tooltipRect = tooltip.getBoundingClientRect();
  const scrollX = window.scrollX || window.pageXOffset || 0;
  const scrollY = window.scrollY || window.pageYOffset || 0;

  let left = targetRect.left + scrollX + targetRect.width / 2 - tooltipRect.width / 2;
  left = Math.max(scrollX + 12, Math.min(left, scrollX + window.innerWidth - tooltipRect.width - 12));

  let top = targetRect.bottom + scrollY + 12;
  if (top + tooltipRect.height > scrollY + window.innerHeight - 12) {
    top = targetRect.top + scrollY - tooltipRect.height - 12;
  }

  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideTooltip() {
  tooltip.setAttribute('aria-hidden', 'true');
}

function positionFloatingTooltip(element, x, y) {
  const tooltipRect = element.getBoundingClientRect();
  const scrollX = window.scrollX || window.pageXOffset || 0;
  const scrollY = window.scrollY || window.pageYOffset || 0;
  let left = x + scrollX - tooltipRect.width / 2;
  left = Math.max(scrollX + 12, Math.min(left, scrollX + window.innerWidth - tooltipRect.width - 12));

  let top = y + scrollY + 12;
  if (top + tooltipRect.height > scrollY + window.innerHeight - 12) {
    top = y + scrollY - tooltipRect.height - 12;
  }

  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
}

function getSelectedText() {
  const start = composerInput.selectionStart ?? 0;
  const end = composerInput.selectionEnd ?? 0;
  if (start === end) {
    return '';
  }
  return composerInput.value.slice(start, end);
}

function resetSelectionAsk() {
  selectionAskInput.value = '';
  selectionAskInput.disabled = false;
  selectionAskSubmit.disabled = false;
  selectionTooltip.classList.remove('ask-open');
}

function showSelectionTooltip(text, point) {
  selectionTooltip.dataset.text = text;
  selectionResult.replaceChildren();
  selectionTooltip.classList.remove('expanded');
  resetSelectionAsk();
  selectionTooltip.setAttribute('aria-hidden', 'false');

  const rect = composerInput.getBoundingClientRect();
  const x = point?.x ?? (rect.left + rect.width / 2);
  const y = point?.y ?? rect.top;
  positionFloatingTooltip(selectionTooltip, x, y);
}

function hideSelectionTooltip() {
  if (selectionTranslationController) {
    selectionTranslationController.abort();
    selectionTranslationController = null;
  }
  if (selectionTranslate) {
    selectionTranslate.disabled = false;
  }
  selectionTooltip.setAttribute('aria-hidden', 'true');
  selectionTooltip.classList.remove('expanded');
  resetSelectionAsk();
}

function maybeUpdateSelectionTooltip(point) {
  if (state.mode === 'read') {
    hideSelectionTooltip();
    return;
  }
  const text = getSelectedText().trim();
  if (!text) {
    hideSelectionTooltip();
    return;
  }
  showSelectionTooltip(text, point);
}

function getTranslationCacheKey(text, targetLanguage = '') {
  return `${targetLanguage || 'auto'}:${String(text || '').trim()}`;
}

async function requestTranslation(text, { signal, targetLanguage = '' } = {}) {
  const normalizedTargetLanguage = ['ja', 'en'].includes(targetLanguage) ? targetLanguage : '';
  const cacheKey = getTranslationCacheKey(text, normalizedTargetLanguage);
  if (cacheKey && translationCache.has(cacheKey)) {
    const cached = translationCache.get(cacheKey);
    if (cached?.expiresAt > Date.now()) {
      return cached.data;
    }
    translationCache.delete(cacheKey);
  }

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), TRANSLATION_TIMEOUT_MS);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException('Translation aborted', 'AbortError');
    }
    signal.addEventListener('abort', () => timeoutController.abort(), { once: true });
  }
  const response = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, targetLanguage: normalizedTargetLanguage || undefined }),
    signal: timeoutController.signal
  }).finally(() => {
    clearTimeout(timeoutId);
  });
  if (!response.ok) {
    throw new Error('Translation failed');
  }
  const data = await response.json();
  if (cacheKey) {
    translationCache.set(cacheKey, {
      data,
      expiresAt: Date.now() + TRANSLATION_CACHE_TTL_MS
    });
  }
  return data;
}

async function requestProofread(text) {
  const response = await fetch('/api/proofread', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    const message = data?.error || 'Proofreading failed';
    throw new Error(message);
  }
  return data;
}

async function requestAsk(text, question) {
  const response = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, question })
  });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    const message = data?.error || 'Question failed';
    throw new Error(message);
  }
  return data;
}

async function requestSyntheticDocument(payload) {
  const response = await fetch(SYNTHETIC_DOCUMENT_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    const message = data?.error || 'Synthetic document generation failed';
    throw new Error(message);
  }
  return data;
}

async function requestTutorRealtimeToken(payload) {
  const response = await fetch(TUTOR_REALTIME_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].tutorTokenError);
  }
  return data;
}

async function requestTutorLessonPlan(payload) {
  const response = await fetch(TUTOR_LESSON_PLAN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].tutorLessonError);
  }
  return data;
}

async function requestTutorTurnFeedback(payload) {
  const response = await fetch(TUTOR_TURN_FEEDBACK_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].tutorFeedbackError);
  }
  return data;
}

async function requestTutorSessionSummary(payload) {
  const response = await fetch(TUTOR_SESSION_SUMMARY_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || i18n[state.language].tutorSummaryError);
  }
  return data;
}

async function requestTutorSessions() {
  const response = await fetch(TUTOR_SESSIONS_ENDPOINT, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store'
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'Tutor session lookup failed');
  }
  return data;
}

async function requestTutorSessionsUpdate(payload) {
  const response = await fetch(TUTOR_SESSIONS_ENDPOINT, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'Tutor session update failed');
  }
  return data;
}

async function requestTutorSessionsDelete() {
  const response = await fetch(TUTOR_SESSIONS_ENDPOINT, {
    method: 'DELETE',
    credentials: 'include'
  });
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'Tutor session delete failed');
  }
  return data;
}

function formatProofreadTimestamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return '';
  }
  const locale = state.language === 'ja' ? 'ja-JP' : 'en-US';
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(date);
  } catch (error) {
    return date.toLocaleString();
  }
}

function renderProofread() {
  const copy = i18n[state.language];

  proofreadTitle.textContent = copy.proofreadTitle;
  proofreadSubtitle.textContent = copy.proofreadSubtitle;
  setElementText(proofreadButton, copy.proofreadButton);

  const hasText = Boolean(state.text.trim());
  const isLoading = proofreadState.status === 'loading';
  proofreadButton.disabled = isLoading || !hasText;
  proofreadButton.setAttribute('aria-busy', isLoading);

  proofreadResult.classList.remove('is-empty', 'is-loading', 'is-error', 'markdown');

  if (proofreadState.status === 'loading') {
    proofreadResult.textContent = copy.proofreadLoading;
    proofreadResult.classList.add('is-loading');
  } else if (proofreadState.status === 'error') {
    proofreadResult.textContent = proofreadState.error || copy.proofreadError;
    proofreadResult.classList.add('is-error');
  } else if (proofreadState.status === 'success') {
    if (!proofreadState.content) {
      proofreadResult.textContent = copy.proofreadEmpty;
      proofreadResult.classList.add('is-empty');
    } else {
      proofreadResult.classList.add('markdown');
      renderMarkdown(proofreadResult, proofreadState.content);
    }
  } else {
    proofreadResult.textContent = copy.proofreadEmpty;
    proofreadResult.classList.add('is-empty');
  }

  if (proofreadState.status === 'success' && proofreadState.updatedAt) {
    const timestamp = formatProofreadTimestamp(proofreadState.updatedAt);
    proofreadMeta.textContent = timestamp
      ? `${copy.proofreadUpdated}: ${timestamp}`
      : '';
  } else {
    proofreadMeta.textContent = '';
  }
}

function setProofreadState(next) {
  Object.assign(proofreadState, next);
  if (proofreadState.status === 'success' && proofreadState.content) {
    persistActiveDocument();
  }
  renderProofread();
}

function setSyntheticDocumentState(next) {
  Object.assign(syntheticDocumentState, next);
  renderSyntheticGeneratorPanel();
}

async function generateSyntheticDocument() {
  const copy = i18n[state.language];
  const selectedEntries = getSelectedSyntheticEntries();
  if (!selectedEntries.length) {
    setSyntheticDocumentState({
      status: 'error',
      text: '',
      error: copy.syntheticNoSelection
    });
    return;
  }

  setSyntheticDocumentState({
    status: 'loading',
    text: '',
    error: ''
  });

  try {
    const result = await requestSyntheticDocument(buildSyntheticDocumentPayload(selectedEntries));
    const generatedText = typeof result?.output === 'string'
      ? result.output.trim()
      : (typeof result?.text === 'string' ? result.text.trim() : '');
    const sanitizedText = sanitizeSyntheticText(generatedText);
    if (!sanitizedText) {
      throw new Error(copy.syntheticInvalidResponse);
    }
    setSyntheticDocumentState({
      status: 'success',
      text: sanitizedText,
      error: ''
    });
  } catch (error) {
    setSyntheticDocumentState({
      status: 'error',
      text: '',
      error: error?.message || copy.syntheticRequestError
    });
  }
}

function setActiveHover(base) {
  if (activeHoverBase && activeHoverBase !== base) {
    activeHoverBase.classList.remove('word-hover');
  }
  activeHoverBase = base;
  if (activeHoverBase) {
    activeHoverBase.classList.add('word-hover');
  }
}

function clearActiveHover() {
  if (activeHoverBase) {
    activeHoverBase.classList.remove('word-hover');
    activeHoverBase = null;
  }
}

function startGoogleAuthFlow() {
  if (!authState.enabled) {
    return;
  }
  window.location.assign(AUTH_GOOGLE_START_ENDPOINT);
}

function setTutorRuntimeStatus(status, error = '') {
  tutorState.status = status;
  tutorState.error = error;
  renderTutor();
}

function getActiveTutorSession() {
  return tutorState.currentSession;
}

function updateActiveTutorSession(mutator) {
  if (!tutorState.currentSession) {
    return null;
  }
  mutator(tutorState.currentSession);
  tutorState.currentSession.updatedAt = Date.now();
  renderTutor();
  return tutorState.currentSession;
}

function upsertTutorTurn({
  id,
  role,
  itemId = '',
  responseId = '',
  transcript = '',
  partialTranscript = '',
  appendPartial = '',
  status = '',
  statusDetails = ''
}) {
  const safeRole = role === 'assistant' ? 'assistant' : 'user';
  const mappedAssistantItemTurnId = safeRole === 'assistant' && itemId
    ? tutorState.assistantTurnIdsByItemId.get(itemId) || ''
    : '';
  const mappedAssistantResponseTurnId = safeRole === 'assistant' && responseId
    ? tutorState.assistantTurnIdsByResponseId.get(responseId) || ''
    : '';
  // One Realtime response can contain multiple independently spoken message items.
  const mappedAssistantTurnId = mappedAssistantItemTurnId
    || (!itemId ? mappedAssistantResponseTurnId : '');
  const turnId = mappedAssistantTurnId
    || (safeRole === 'assistant'
      ? resolveTutorAssistantTurnId({ itemId, responseId, fallback: id || generateTutorId('assistant') })
      : (id || itemId || responseId || generateTutorId(role || 'turn')));
  let targetTurn = null;
  updateActiveTutorSession((session) => {
    const provisionalResponseTurn = safeRole === 'assistant' && itemId && responseId
      ? session.turns.find((turn) => turn.role === 'assistant'
        && turn.responseId === responseId
        && !turn.itemId
        && !turn.transcript
        && !turn.partialTranscript)
      : null;
    targetTurn = session.turns.find((turn) => mappedAssistantTurnId && turn.id === mappedAssistantTurnId)
      || session.turns.find((turn) => itemId && turn.itemId === itemId)
      || provisionalResponseTurn
      || session.turns.find((turn) => turn.id === turnId)
      || session.turns.find((turn) => !itemId && responseId && turn.responseId === responseId);
    if (!targetTurn) {
      targetTurn = {
        id: turnId,
        role: safeRole,
        itemId,
        responseId,
        transcript: '',
        partialTranscript: '',
        status: '',
        statusDetails: '',
        feedback: null,
        audioClipIds: [],
        startedAt: Date.now(),
        endedAt: null
      };
      session.turns.push(targetTurn);
    }
    targetTurn.role = safeRole;
    targetTurn.itemId = targetTurn.itemId || itemId;
    targetTurn.responseId = targetTurn.responseId || responseId;
    if (appendPartial) {
      targetTurn.partialTranscript = `${targetTurn.partialTranscript || ''}${appendPartial}`;
    }
    if (partialTranscript) {
      targetTurn.partialTranscript = partialTranscript;
    }
    if (transcript) {
      targetTurn.transcript = transcript;
      targetTurn.partialTranscript = '';
      targetTurn.endedAt = Date.now();
    }
    if (status && !(status === 'completed' && (targetTurn.status === 'interrupted' || targetTurn.status === 'incomplete'))) {
      targetTurn.status = status;
    }
    if (statusDetails) {
      targetTurn.statusDetails = typeof statusDetails === 'string'
        ? statusDetails
        : JSON.stringify(statusDetails);
    }
  });
  if (safeRole === 'assistant' && targetTurn) {
    tutorState.activeAssistantTurnId = targetTurn.id;
    if (targetTurn.responseId) {
      tutorState.assistantTurnIdsByResponseId.set(targetTurn.responseId, targetTurn.id);
    }
    if (targetTurn.itemId) {
      tutorState.assistantTurnIdsByItemId.set(targetTurn.itemId, targetTurn.id);
    }
  }
  return targetTurn;
}

function removeTutorTurnByItemId(itemId) {
  if (!itemId) {
    return;
  }
  updateActiveTutorSession((session) => {
    session.turns = session.turns.filter((turn) => turn.id !== itemId && turn.itemId !== itemId);
  });
}

function attachTutorAudioClipToTurn(clip) {
  if (!clip?.id || !clip?.turnId) {
    return;
  }
  updateActiveTutorSession((session) => {
    const turn = session.turns.find((entry) => entry.id === clip.turnId)
      || session.turns.find((entry) => entry.itemId === clip.turnId || entry.responseId === clip.turnId);
    if (!turn) {
      session.turns.push({
        id: clip.turnId,
        role: clip.speaker === 'assistant' ? 'assistant' : 'user',
        itemId: clip.speaker === 'user' ? clip.turnId : '',
        responseId: clip.speaker === 'assistant' ? clip.turnId : '',
        transcript: '',
        partialTranscript: '',
        status: '',
        statusDetails: '',
        feedback: null,
        audioClipIds: [clip.id],
        startedAt: clip.createdAt,
        endedAt: Date.now()
      });
      return;
    }
    if (!turn.audioClipIds.includes(clip.id)) {
      turn.audioClipIds.push(clip.id);
    }
  });
}

function startTutorClipRecorder({ speaker, turnId, stream }) {
  if (!tutorState.audioSupported || !(stream instanceof MediaStream) || !turnId) {
    return;
  }
  const key = `${speaker}:${turnId}`;
  if (tutorState.activeRecorders.has(key)) {
    return;
  }
  const mimeType = getTutorAudioMimeType();
  let recorder = null;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch (error) {
    tutorState.audioSupported = false;
    renderTutor();
    return;
  }
  const chunks = [];
  const startedAt = Date.now();
  let resolveStopped = () => {};
  const stopped = new Promise((resolve) => {
    resolveStopped = resolve;
  });
  let resolveTranscriptReady = () => {};
  const transcriptReady = new Promise((resolve) => {
    resolveTranscriptReady = resolve;
  });
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  });
  recorder.addEventListener('stop', () => {
    const active = tutorState.activeRecorders.get(key);
    if (speaker === 'user' && tutorState.ignoredUserTranscriptionItemIds.has(turnId)) {
      tutorState.activeRecorders.delete(key);
      resolveStopped();
      return;
    }
    if (!chunks.length || !active) {
      tutorState.activeRecorders.delete(key);
      resolveStopped();
      return;
    }
    void (async () => {
      if (speaker === 'user' && !active.transcript) {
        await Promise.race([
          active.transcriptReady,
          new Promise((resolve) => setTimeout(resolve, 2500))
        ]);
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
      const durationMs = Date.now() - startedAt;
      const sessionId = active.sessionId || tutorState.currentSession?.id || '';
      const turn = tutorState.currentSession?.turns.find((entry) => entry.id === turnId || entry.itemId === turnId || entry.responseId === turnId);
      const transcript = active.transcript || turn?.transcript || '';
      const audioMetrics = speaker === 'user'
        ? await analyzeTutorAudioBlob(blob, transcript, durationMs)
        : { durationMs, speechRate: 0, pauseRatio: 0 };
      let clipPayload = null;
      if (sessionId && active.v2) {
        try {
          const result = await uploadTutorV2Audio({
            sessionId,
            turnId,
            speaker,
            blob,
            durationMs: audioMetrics.durationMs || durationMs,
            speechRate: audioMetrics.speechRate,
            pauseRatio: audioMetrics.pauseRatio,
            responseLatencyMs: tutorState.latestAssessment?.turnId === turnId
              ? tutorState.latestAssessment.responseLatencyMs
              : 0,
            referenceText: speaker === 'user' && tutorState.activityState?.repairRequired
              ? tutorState.activityState.pendingCorrection
              : transcript
          });
          clipPayload = result?.clip
            ? { ...result.clip, createdAt: startedAt }
            : null;
        } catch (error) {
          // Fall back to IndexedDB so a temporary upload failure does not lose the recording.
        }
      }
      if (!clipPayload) {
        const src = await blobToDataUrl(blob).catch(() => '');
        if (!src) return;
        clipPayload = {
          id: generateTutorId('aud'),
          sessionId,
          turnId,
          speaker,
          mimeType: blob.type || 'audio/webm',
          durationMs,
          byteLength: blob.size,
          src,
          createdAt: startedAt
        };
      }
      const clip = normalizeTutorAudioClips([clipPayload])[0];
      if (!clip) {
        return;
      }
      tutorState.audioClips.unshift(clip);
      attachTutorAudioClipToTurn(clip);
      renderTutor();
    })().finally(() => {
      tutorState.activeRecorders.delete(key);
      resolveStopped();
    });
  });
  tutorState.activeRecorders.set(key, {
    recorder,
    sessionId: tutorState.currentSession?.id || '',
    startedAt,
    stopped,
    resolveStopped,
    transcriptReady,
    resolveTranscriptReady,
    v2: Boolean(tutorState.v2SessionId),
    transcript: ''
  });
  try {
    recorder.start();
  } catch (error) {
    tutorState.activeRecorders.delete(key);
    resolveStopped();
  }
}

function stopTutorClipRecorder(speaker, turnId, { transcript = '', transcriptFinal = false } = {}) {
  const key = `${speaker}:${turnId}`;
  const active = tutorState.activeRecorders.get(key);
  if (!active?.recorder) {
    return;
  }
  const turn = tutorState.currentSession?.turns.find((entry) => entry.id === turnId || entry.itemId === turnId || entry.responseId === turnId);
  if (transcriptFinal || speaker !== 'user') {
    active.transcript = transcript || turn?.transcript || active.transcript || '';
    active.resolveTranscriptReady?.();
  }
  try {
    if (active.recorder.state !== 'inactive') {
      active.recorder.stop();
    }
  } catch (error) {
    tutorState.activeRecorders.delete(key);
    active.resolveStopped?.();
  }
}

function stopAllTutorClipRecorders() {
  Array.from(tutorState.activeRecorders.entries()).forEach(([key, active]) => {
    active.resolveTranscriptReady?.();
    try {
      if (active.recorder?.state !== 'inactive') {
        active.recorder.stop();
      }
    } catch (error) {
      // Ignore recorder shutdown failures.
      tutorState.activeRecorders.delete(key);
      active.resolveStopped?.();
    }
  });
}

function stopTutorAudioAnalyser() {
  tutorAvatarController?.stopAudio();
  if (tutorState.renderAudioFrame) {
    cancelAnimationFrame(tutorState.renderAudioFrame);
    tutorState.renderAudioFrame = null;
  }
  if (tutorState.remoteAnalyser?.context) {
    try {
      tutorState.remoteAnalyser.context.close();
    } catch (error) {
      // Ignore analyser shutdown failures.
    }
  }
  tutorState.remoteAnalyser = null;
  tutorState.remoteAudioLevel = 0;
}

function setupTutorRemoteAnalyser(stream) {
  stopTutorAudioAnalyser();
  if (tutorAvatarController) { void tutorAvatarController.attachAudio(stream); return; }
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor || !(stream instanceof MediaStream)) {
    return;
  }
  try {
    const context = new AudioContextConstructor();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    tutorState.remoteAnalyser = { context, analyser, data };
    const tick = () => {
      if (!tutorState.remoteAnalyser) {
        return;
      }
      analyser.getByteFrequencyData(data);
      const average = data.reduce((sum, value) => sum + value, 0) / Math.max(1, data.length);
      tutorState.remoteAudioLevel = Math.min(1, average / 120);
      if (isTutorLiveModel(tutorState.voiceModel) && tutorState.liveStarted && !tutorState.liveClosing) {
        if (tutorState.remoteAudioLevel > 0.03) tutorState.liveLastAudioAt = Date.now();
        const speaking = Date.now() - tutorState.liveLastAudioAt < 500;
        tutorState.tutorAudioOutputActive = speaking;
        const status = speaking ? 'speaking' : tutorState.directorStatus === 'assessing' ? 'thinking' : 'listening';
        if (tutorState.status !== status) setTutorRuntimeStatus(status);
      }
      if (tutorAvatar) {
        tutorAvatar.style.setProperty('--tutor-level', String(tutorState.remoteAudioLevel));
      }
      tutorState.renderAudioFrame = requestAnimationFrame(tick);
    };
    tick();
  } catch (error) {
    stopTutorAudioAnalyser();
  }
}

function getTutorRealtimeResponseId(event = {}) {
  return event.response_id
    || event.response?.id
    || event.item?.response_id
    || '';
}

function getTutorRealtimeItemId(event = {}) {
  return event.item_id
    || event.item?.id
    || event.output_item?.id
    || '';
}

function getTutorRealtimeStatus(event = {}) {
  return event.response?.status
    || event.status
    || event.error?.type
    || '';
}

function getTutorRealtimeStatusDetails(event = {}) {
  return event.response?.status_details
    || event.response?.incomplete_details
    || event.status_details
    || event.error
    || (event.type === 'response.output_item.added' && event.item?.type
      ? { itemType: event.item.type, toolName: event.item.name || '' }
      : '')
    || '';
}

function normalizeTutorResponseStatus(status = '', statusDetails = '') {
  const normalizedStatus = String(status || '').toLowerCase();
  const detailsText = typeof statusDetails === 'string'
    ? statusDetails.toLowerCase()
    : JSON.stringify(statusDetails || {}).toLowerCase();
  if (normalizedStatus === 'completed') {
    return 'completed';
  }
  if (normalizedStatus === 'cancelled' || detailsText.includes('cancel') || detailsText.includes('interrupt') || detailsText.includes('turn_detected')) {
    return 'interrupted';
  }
  if (normalizedStatus === 'incomplete' || detailsText.includes('max_output_tokens') || detailsText.includes('incomplete')) {
    return 'incomplete';
  }
  if (normalizedStatus === 'failed' || normalizedStatus.includes('error')) {
    return 'failed';
  }
  return normalizedStatus || 'completed';
}

function shouldLogTutorRealtimeEvent(type) {
  return type === 'response.created'
    || type === 'response.output_item.added'
    || type === 'response.done'
    || type === 'response.completed'
    || type === 'output_audio_buffer.started'
    || type === 'output_audio_buffer.stopped'
    || type === 'output_audio_buffer.cleared'
    || type === 'input_audio_buffer.speech_started'
    || type === 'input_audio_buffer.speech_stopped'
    || type === 'conversation.item.input_audio_transcription.completed'
    || type === 'conversation.item.done'
    || type === 'response.create'
    || type === 'session.update'
    || type === 'error';
}

function appendTutorRealtimeDebugEvent(event = {}, overrides = {}) {
  const type = overrides.type || event.type || '';
  if (!type || !shouldLogTutorRealtimeEvent(type) || !tutorState.currentSession) {
    return;
  }
  const entry = normalizeTutorRealtimeEvents([{
    type,
    itemId: overrides.itemId ?? getTutorRealtimeItemId(event),
    responseId: overrides.responseId ?? getTutorRealtimeResponseId(event),
    status: overrides.status ?? getTutorRealtimeStatus(event),
    statusDetails: overrides.statusDetails ?? getTutorRealtimeStatusDetails(event),
    createdAt: Date.now()
  }])[0];
  if (!entry) {
    return;
  }
  const events = normalizeTutorRealtimeEvents([
    ...(tutorState.currentSession.debugEvents || []),
    entry
  ]);
  tutorState.currentSession.debugEvents = events.slice(-TUTOR_DEBUG_EVENT_LIMIT);
  tutorState.currentSession.updatedAt = Date.now();
}

function sendTutorRealtimeEvent(event) {
  if (tutorState.dataChannel?.readyState !== 'open') {
    return false;
  }
  try {
    tutorState.dataChannel.send(JSON.stringify(event));
    appendTutorRealtimeDebugEvent(event);
    return true;
  } catch (error) {
    return false;
  }
}

function clearTutorResponseWatchdog() {
  if (tutorState.responseWatchdogTimer) {
    clearTimeout(tutorState.responseWatchdogTimer);
    tutorState.responseWatchdogTimer = null;
  }
}

function markTutorResponseStarted(responseId = '') {
  tutorState.waitingForTutorResponse = false;
  clearTutorResponseWatchdog();
  if (responseId) {
    tutorState.activeAssistantResponseId = responseId;
  }
}

function requestTutorResponse(reason = 'manual') {
  if (isTutorLiveModel(tutorState.voiceModel)) return false;
  if (tutorState.status === 'speaking' || tutorState.dataChannel?.readyState !== 'open') {
    return false;
  }
  const activity = getTutorV2CurrentActivity(tutorState.blueprint, tutorState.activityState);
  const didSend = sendTutorRealtimeEvent({
    type: 'response.create',
    response: {
      instructions: [
        'Respond to the latest learner turn now.',
        'This is Japanese speaking practice only. Never ask the learner to speak, repeat, or practice English.',
        'Use English only for one brief explanation when explicitly requested, then require the next response in Japanese.',
        activity?.goal ? `Current lesson goal: ${activity.goal}.` : '',
        activity?.instructions ? `Current lesson instruction: ${activity.instructions}` : '',
        'Keep the next prompt consistent with both the current lesson instruction and the learner\'s latest statement.',
        'Keep it to 1 or 2 short sentences and ask exactly one follow-up question.'
      ].filter(Boolean).join(' '),
      max_output_tokens: TUTOR_RESPONSE_MAX_OUTPUT_TOKENS
    }
  });
  if (didSend) {
    tutorState.waitingForTutorResponse = true;
    setTutorRuntimeStatus('thinking');
    appendTutorRealtimeDebugEvent({
      type: 'response.create',
      status: reason
    }, { status: reason });
  }
  return didSend;
}

function scheduleTutorResponseWatchdog(reason = 'user_turn_completed') {
  if (isTutorLiveModel(tutorState.voiceModel)) return;
  clearTutorResponseWatchdog();
  tutorState.waitingForTutorResponse = true;
  tutorState.responseWatchdogTimer = window.setTimeout(() => {
    tutorState.responseWatchdogTimer = null;
    if (!tutorState.waitingForTutorResponse || tutorState.status === 'speaking') {
      return;
    }
    if (tutorState.sidebandConnected
      && (tutorState.directorStatus === 'assessing' || tutorState.directorStatus === 'responding')) {
      scheduleTutorResponseWatchdog(`director:${reason}`);
      return;
    }
    requestTutorResponse(`watchdog:${reason}`);
  }, TUTOR_RESPONSE_WATCHDOG_MS);
}

function applyTutorSpeechRate({ deferWhileSpeaking = true } = {}) {
  const speechRate = normalizeTutorSpeechRate(tutorState.speechRate);
  tutorState.speechRate = speechRate;
  saveTutorSpeechRateToStorage();
  if (isTutorLiveModel(tutorState.voiceModel)) {
    return sendTutorLiveContext('session.instructions.append', tutorLivePaceInstruction(speechRate));
  }
  if (deferWhileSpeaking && tutorState.status === 'speaking') {
    tutorState.pendingSpeechRate = speechRate;
    return false;
  }
  const didSend = sendTutorRealtimeEvent({
    type: 'session.update',
    session: {
      type: 'realtime',
      audio: {
        output: {
          speed: speechRate
        }
      }
    }
  });
  if (didSend) {
    tutorState.pendingSpeechRate = null;
  }
  return didSend;
}

function flushPendingTutorSpeechRate() {
  if (tutorState.pendingSpeechRate === null) {
    return;
  }
  tutorState.speechRate = normalizeTutorSpeechRate(tutorState.pendingSpeechRate);
  tutorState.pendingSpeechRate = null;
  applyTutorSpeechRate({ deferWhileSpeaking: false });
}

function getTutorTurnDetectionSettings() {
  return {
    type: 'semantic_vad',
    eagerness: 'low',
    create_response: false,
    interrupt_response: false
  };
}

function applyTutorTranscriptionLanguage() {
  if (isTutorLiveModel(tutorState.voiceModel)) return false;
  const language = normalizeTutorV2TranscriptionMode(tutorState.transcriptionLanguage);
  tutorState.transcriptionLanguage = language;
  saveTutorTranscriptionLanguageToStorage();
  const transcription = {
    model: 'gpt-realtime-whisper'
  };
  if (language !== 'auto') {
    transcription.language = language;
  }
  return sendTutorRealtimeEvent({
    type: 'session.update',
    session: {
      type: 'realtime',
      audio: {
        input: {
          transcription,
          turn_detection: getTutorTurnDetectionSettings()
        }
      }
    }
  });
}

function assessmentToLegacyTutorFeedback(assessment) {
  const normalized = normalizeTutorV2TurnAssessment(assessment || {});
  if (!normalized.turnId) return null;
  return normalizeTutorFeedback({
    severity: normalized.correction.required ? 'important' : 'note',
    summary: normalized.correction.required
      ? 'Repair this turn before moving on.'
      : (normalized.taskCompleted ? 'Target demonstrated.' : 'Keep working on the current target.'),
    correctedPhrase: normalized.correction.corrected,
    explanation: normalized.correction.explanation,
    estimatedLevel: tutorState.speakingProfile?.overallLevel || '',
    confidence: Math.max(normalized.transcriptConfidence, normalized.correction.confidence),
    mistakes: normalized.correction.category ? [normalized.correction.category] : []
  });
}

function applyTutorV2SessionSnapshot(snapshot = {}) {
  if (!snapshot || snapshot.id !== tutorState.v2SessionId) return;
  const blueprint = normalizeTutorV2LessonBlueprint(snapshot.blueprint || tutorState.blueprint || {});
  tutorState.blueprint = blueprint;
  tutorState.activityState = blueprint
    ? normalizeTutorV2ActivityState(snapshot.activityState || tutorState.activityState || {}, blueprint)
    : null;
  tutorState.latestAssessment = snapshot.latestAssessment
    ? normalizeTutorV2TurnAssessment(snapshot.latestAssessment)
    : tutorState.latestAssessment;
  tutorState.directorStatus = snapshot.director?.status || 'idle';
  if (tutorState.directorStatus === 'response_unavailable') {
    tutorState.error = 'The tutor has not started speaking. Use Repeat to hear the current question.';
  } else if (tutorState.directorStatus === 'assessment_unavailable') {
    tutorState.error = 'Assessment is temporarily unavailable. Your answer is retained; use Tutor\'s turn to retry.';
  }
  if (snapshot.learningPlan) tutorState.learningPlan = snapshot.learningPlan;
  if (typeof snapshot.director?.sidebandConnected === 'boolean') {
    tutorState.sidebandConnected = snapshot.director.sidebandConnected;
  }
  tutorState.outcome = snapshot.outcome || tutorState.outcome;
  if (tutorState.currentSession) {
    tutorState.currentSession.model = snapshot.model || tutorState.currentSession.model;
    tutorState.currentSession.voice = snapshot.voice || tutorState.currentSession.voice;
    tutorState.currentSession.updatedAt = snapshot.updatedAt || Date.now();
  }
  if (snapshot.diagnostic?.status === 'completed' && tutorState.currentSession
    && !tutorState.tutorAudioOutputActive && tutorState.directorStatus === 'idle') {
    void stopTutorSession();
  }
  const assessment = tutorState.latestAssessment;
  if (assessment?.turnId && tutorState.currentSession) {
    const feedback = assessmentToLegacyTutorFeedback(assessment);
    const turn = tutorState.currentSession.turns.find((entry) => entry.id === assessment.turnId || entry.itemId === assessment.turnId);
    if (turn && feedback) turn.feedback = feedback;
  }
  if (tutorState.status !== 'speaking' && tutorState.status !== 'connecting') {
    if (tutorState.directorStatus === 'assessing' || tutorState.directorStatus === 'responding') {
      tutorState.status = 'thinking';
    } else if (tutorState.currentSession) {
      tutorState.status = 'listening';
    }
  }
  renderTutor();
}

function stopTutorV2Polling() {
  if (tutorState.v2PollTimer) {
    clearTimeout(tutorState.v2PollTimer);
    tutorState.v2PollTimer = null;
  }
  tutorState.v2PollInFlight = false;
}

function scheduleTutorV2Poll(delay = TUTOR_V2_POLL_INTERVAL_MS) {
  stopTutorV2Polling();
  if (!tutorState.v2SessionId || !tutorState.currentSession) return;
  tutorState.v2PollTimer = window.setTimeout(async () => {
    tutorState.v2PollTimer = null;
    if (tutorState.v2PollInFlight || !tutorState.v2SessionId) return;
    tutorState.v2PollInFlight = true;
    try {
      const result = await getTutorV2Session(tutorState.v2SessionId);
      applyTutorV2SessionSnapshot(result?.session || {});
    } catch (error) {
      // Realtime audio remains usable during a transient director polling failure.
    } finally {
      tutorState.v2PollInFlight = false;
      if (tutorState.v2SessionId && tutorState.currentSession) scheduleTutorV2Poll();
    }
  }, delay);
}

function getRecentTutorTurns() {
  const session = getActiveTutorSession();
  if (!session) {
    return [];
  }
  return normalizeTutorSessions([session])[0]?.turns.slice(-8) || [];
}

async function requestFeedbackForTutorTurn(turn) {
  if (isTutorLiveModel(tutorState.voiceModel)) return;
  const normalizedTurn = normalizeTutorSessions([{
    id: 'session',
    turns: [turn]
  }])[0]?.turns[0];
  if (!normalizedTurn?.transcript || normalizedTurn.role !== 'user') {
    return;
  }
  try {
    if (tutorState.v2SessionId) {
      await new Promise((resolve) => setTimeout(resolve, tutorState.sidebandConnected ? 900 : 150));
      if (tutorState.latestAssessment?.turnId === normalizedTurn.id) return;
      tutorState.directorStatus = 'assessing';
      const result = await assessTutorV2Turn(normalizedTurn.itemId || normalizedTurn.id, {
        sessionId: tutorState.v2SessionId,
        transcript: normalizedTurn.transcript
      });
      if (result?.assessment) {
        applyTutorV2SessionSnapshot({
          id: tutorState.v2SessionId,
          blueprint: tutorState.blueprint,
          activityState: result.activityState,
          latestAssessment: result.assessment,
          director: result.director || { status: tutorState.directorStatus }
        });
      }
      if (result?.director?.sidebandConnected === false
        && tutorState.waitingForTutorResponse
        && tutorState.status !== 'speaking') {
        clearTutorResponseWatchdog();
        requestTutorResponse('assessment_completed');
      }
      return;
    }
    const result = await requestTutorTurnFeedback({
      transcript: normalizedTurn.transcript,
      topic: tutorState.currentSession?.topic || tutorState.topic || '',
      lessonPlan: tutorState.currentSession?.lessonPlan || tutorState.lessonPlan,
      profile: tutorState.profile,
      vocabularyLevel: tutorState.vocabularyLevel,
      recentTurns: getRecentTutorTurns()
    });
    const feedback = normalizeTutorFeedback(result?.feedback);
    if (!feedback) {
      return;
    }
    updateActiveTutorSession((session) => {
      const existing = session.turns.find((entry) => entry.id === normalizedTurn.id);
      if (existing) {
        existing.feedback = feedback;
      }
    });
  } catch (error) {
    if (tutorState.v2SessionId
      && !tutorState.sidebandConnected
      && tutorState.waitingForTutorResponse
      && tutorState.status !== 'speaking') {
      tutorState.directorStatus = 'idle';
      clearTutorResponseWatchdog();
      requestTutorResponse('assessment_failed');
    }
    // Per-turn feedback should not interrupt the live session.
  }
}

function sendTutorLiveContext(type, content) {
  if (!tutorState.liveStarted || tutorState.liveClosing) return false;
  return tutorLiveAppends(type, content, null, generateTutorId('live')).every(sendTutorRealtimeEvent);
}

function handleTutorLiveEvent(event) {
  tutorLiveHandoff.handle(event);
  const row = tutorState.liveTranscript?.append(event);
  if (row) {
    const turn = upsertTutorTurn({ id: row.id, itemId: row.id, role: row.role,
      transcript: row.transcript, status: 'streaming' });
    if (turn) {
      turn.startedAt = (tutorState.currentSession?.startedAt || Date.now()) + row.startMs;
      turn.endedAt = null;
    }
  }
  if (event.type === 'session.delegation.created') {
    tutorState.directorStatus = 'assessing';
    if (!tutorState.tutorAudioOutputActive) setTutorRuntimeStatus('thinking');
  }
  if (event.type === 'session.usage.updated' || event.type === 'session.closed') {
    if (tutorState.currentSession) tutorState.currentSession.liveUsage = {
      ...event.usage, finalized: event.type === 'session.closed', reason: event.reason || ''
    };
  }
  if (event.type === 'session.closed') {
    tutorState.liveStarted = false;
    if (!tutorState.liveClosing) setTutorRuntimeStatus('stopped');
  }
  if (event.type === 'error') {
    tutorState.error = event.error?.message || 'The voice session reported an error.';
    renderTutor();
  }
}

function handleTutorRealtimeEvent(event) {
  if (!event || typeof event !== 'object') {
    return;
  }
  if (['session.output_transcript.delta', 'response.output_audio_transcript.delta', 'response.audio_transcript.delta'].includes(event.type)) tutorAvatarController?.caption(event);
  if (isTutorLiveModel(tutorState.voiceModel)) {
    handleTutorLiveEvent(event);
    return;
  }
  const type = event.type || '';
  appendTutorRealtimeDebugEvent(event);
  if (type === 'input_audio_buffer.speech_started') {
    if (tutorState.status !== 'speaking') {
      setTutorRuntimeStatus('listening');
    }
    const turnId = event.item_id || generateTutorId('input');
    tutorState.userSpeechWindows.set(turnId, {
      startedAt: Date.now(),
      stoppedAt: null,
      speechStartedDuringTutorAudio: tutorState.tutorAudioOutputActive || tutorState.status === 'speaking'
    });
    tutorState.activeUserTurnId = turnId;
    if (tutorState.micStream) {
      tutorState.ignoredUserTranscriptionItemIds.delete(turnId);
      upsertTutorTurn({ id: turnId, itemId: event.item_id || turnId, role: 'user' });
      startTutorClipRecorder({ speaker: 'user', turnId, stream: tutorState.micStream });
    }
    return;
  }
  if (type === 'input_audio_buffer.speech_stopped') {
    const turnId = event.item_id || tutorState.activeUserTurnId;
    const speechWindow = tutorState.userSpeechWindows.get(turnId);
    if (speechWindow) {
      tutorState.userSpeechWindows.set(turnId, {
        ...speechWindow,
        stoppedAt: Date.now()
      });
    }
    if (turnId) {
      stopTutorClipRecorder('user', turnId);
    }
    if (tutorState.status !== 'speaking') {
      setTutorRuntimeStatus('thinking');
    }
    return;
  }
  if (type === 'conversation.item.input_audio_transcription.delta') {
    const delta = normalizeTutorTranscriptDelta(event.delta || '');
    if (!delta) {
      return;
    }
    const turnId = event.item_id || tutorState.activeUserTurnId;
    upsertTutorTurn({
      id: turnId,
      itemId: event.item_id || turnId,
      role: 'user',
      appendPartial: delta
    });
    return;
  }
  if (type === 'conversation.item.input_audio_transcription.completed') {
    const turnId = event.item_id || tutorState.activeUserTurnId;
    const transcript = normalizeTutorTranscriptText(event.transcript || '');
    const speechWindow = tutorState.userSpeechWindows.get(turnId);
    const speechDurationMs = speechWindow?.stoppedAt && speechWindow?.startedAt
      ? speechWindow.stoppedAt - speechWindow.startedAt
      : 0;
    const likelyPlaybackEcho = isLikelyTutorPlaybackEcho({
      transcript,
      speechStartedDuringTutorAudio: speechWindow?.speechStartedDuringTutorAudio,
      durationMs: speechDurationMs
    });
    tutorState.userSpeechWindows.delete(turnId);
    if (!transcript || likelyPlaybackEcho) {
      if (turnId) {
        tutorState.ignoredUserTranscriptionItemIds.add(turnId);
        stopTutorClipRecorder('user', turnId, { transcriptFinal: true });
        removeTutorTurnByItemId(turnId);
      }
      tutorState.activeUserTurnId = '';
      if (tutorState.status !== 'speaking') {
        setTutorRuntimeStatus('listening');
      }
      return;
    }
    const turn = upsertTutorTurn({
      id: turnId,
      itemId: event.item_id || turnId,
      role: 'user',
      transcript
    });
    if (turnId) {
      stopTutorClipRecorder('user', turnId, { transcript, transcriptFinal: true });
    }
    tutorState.activeUserTurnId = '';
    if (tutorState.status !== 'speaking') {
      setTutorRuntimeStatus('thinking');
      scheduleTutorResponseWatchdog('transcription_completed');
    }
    void requestFeedbackForTutorTurn(turn);
    return;
  }
  if (type === 'response.created') {
    const responseId = getTutorRealtimeResponseId(event);
    if (responseId) {
      tutorState.activeAssistantResponseId = responseId;
    }
    tutorState.waitingForTutorResponse = false;
    clearTutorResponseWatchdog();
    if (tutorState.status !== 'speaking') {
      setTutorRuntimeStatus('thinking');
    }
    return;
  }
  if (type === 'response.output_item.added') {
    if (event.item?.type === 'function_call') {
      if (tutorState.status !== 'speaking') {
        setTutorRuntimeStatus('thinking');
      }
      return;
    }
    const responseId = getTutorRealtimeResponseId(event) || tutorState.activeAssistantResponseId;
    const itemId = getTutorRealtimeItemId(event);
    if (responseId || itemId) {
      const turn = upsertTutorTurn({
        id: itemId || responseId,
        responseId,
        itemId,
        role: 'assistant',
        status: 'pending'
      });
      if (turn?.responseId) {
        tutorState.assistantTurnIdsByResponseId.set(turn.responseId, turn.id);
      }
      if (turn?.itemId) {
        tutorState.assistantTurnIdsByItemId.set(turn.itemId, turn.id);
      }
    }
    if (tutorState.status !== 'speaking') {
      setTutorRuntimeStatus('thinking');
    }
    return;
  }
  if (type === 'response.content_part.added') {
    if (tutorState.status !== 'speaking') {
      setTutorRuntimeStatus('thinking');
    }
    return;
  }
  if (type === 'output_audio_buffer.started') {
    tutorState.tutorAudioOutputActive = true;
    setTutorRuntimeStatus('speaking');
    const responseId = event.response_id || generateTutorId('resp');
    markTutorResponseStarted(responseId);
    upsertTutorTurn({
      id: responseId,
      responseId,
      role: 'assistant',
      status: 'streaming'
    });
    if (tutorState.remoteStream) {
      startTutorClipRecorder({ speaker: 'assistant', turnId: responseId, stream: tutorState.remoteStream });
    }
    return;
  }
  if (type === 'output_audio_buffer.stopped') {
    tutorState.tutorAudioOutputActive = false;
    const responseId = event.response_id || tutorState.activeAssistantResponseId;
    if (responseId) {
      stopTutorClipRecorder('assistant', responseId);
    }
    setTutorRuntimeStatus('listening');
    flushPendingTutorSpeechRate();
    return;
  }
  if (type === 'output_audio_buffer.cleared') {
    tutorState.tutorAudioOutputActive = false;
    const responseId = event.response_id || tutorState.activeAssistantResponseId;
    if (responseId) {
      stopTutorClipRecorder('assistant', responseId);
    }
    setTutorRuntimeStatus('listening');
    flushPendingTutorSpeechRate();
    return;
  }
  if (type === 'response.output_audio_transcript.delta' || type === 'response.audio_transcript.delta') {
    const itemId = event.item_id || '';
    const responseId = event.response_id
      || (!itemId ? tutorState.activeAssistantResponseId : '')
      || '';
    upsertTutorTurn({
      id: itemId || responseId,
      responseId,
      itemId,
      role: 'assistant',
      appendPartial: event.delta || ''
    });
    return;
  }
  if (type === 'response.output_audio_transcript.done' || type === 'response.audio_transcript.done') {
    const itemId = event.item_id || '';
    const responseId = event.response_id
      || (!itemId ? tutorState.activeAssistantResponseId : '')
      || '';
    upsertTutorTurn({
      id: itemId || responseId,
      responseId,
      itemId,
      role: 'assistant',
      transcript: event.transcript || '',
      status: 'completed'
    });
    return;
  }
  if (type === 'response.done' || type === 'response.completed') {
    const responseId = getTutorRealtimeResponseId(event) || tutorState.activeAssistantResponseId;
    const status = getTutorRealtimeStatus(event);
    const statusDetails = getTutorRealtimeStatusDetails(event);
    const responseOutput = Array.isArray(event.response?.output) ? event.response.output : [];
    const hasFunctionCall = responseOutput.some((item) => item?.type === 'function_call');
    const assistantMessages = responseOutput.filter((item) => item?.type === 'message');
    const hasAssistantMessage = assistantMessages.length > 0;
    const existingTurn = responseId && tutorState.currentSession?.turns.find(
      (turn) => turn.responseId === responseId || turn.id === responseId
    );
    if (responseId && assistantMessages.length) {
      assistantMessages.forEach((item) => {
        const itemId = item.id || '';
        upsertTutorTurn({
          id: itemId || responseId,
          itemId,
          responseId,
          role: 'assistant',
          status: normalizeTutorResponseStatus(status, statusDetails),
          statusDetails
        });
      });
    } else if (responseId && existingTurn) {
      upsertTutorTurn({
        id: responseId,
        responseId,
        role: 'assistant',
        status: normalizeTutorResponseStatus(status, statusDetails),
        statusDetails
      });
    }
    if (status === 'completed'
      && hasFunctionCall
      && !hasAssistantMessage
      && responseId
      && !tutorState.recoveredToolOnlyResponseIds.has(responseId)) {
      tutorState.recoveredToolOnlyResponseIds.add(responseId);
      setTutorRuntimeStatus('thinking');
      requestTutorResponse('tool_only_recovery');
      return;
    }
    if (tutorState.status === 'thinking') {
      setTutorRuntimeStatus('listening');
    }
    flushPendingTutorSpeechRate();
    return;
  }
  if (type === 'conversation.item.done' && event.item?.role) {
    const item = event.item;
    if (item.role === 'user' && tutorState.ignoredUserTranscriptionItemIds.has(item.id)) {
      return;
    }
    const content = Array.isArray(item.content) ? item.content : [];
    const transcript = content
      .map((part) => part?.transcript || part?.text || '')
      .filter(Boolean)
      .join('\n')
      .trim();
    if (transcript) {
      const isAssistant = item.role === 'assistant';
      const mappedAssistantTurnId = isAssistant ? tutorState.assistantTurnIdsByItemId.get(item.id) : '';
      const mappedAssistantTurn = mappedAssistantTurnId && tutorState.currentSession
        ? tutorState.currentSession.turns.find((turn) => turn.id === mappedAssistantTurnId)
        : null;
      const responseId = isAssistant
        ? (event.response_id
          || mappedAssistantTurn?.responseId
          || tutorState.activeAssistantResponseId
          || '')
        : '';
      upsertTutorTurn({
        id: isAssistant ? (responseId || item.id) : item.id,
        itemId: item.id,
        responseId,
        role: item.role === 'assistant' ? 'assistant' : 'user',
        transcript,
        status: isAssistant ? 'completed' : ''
      });
    }
    return;
  }
  if (type === 'error') {
    tutorState.error = event.error?.message || i18n[state.language].tutorStatusError;
    renderTutor();
  }
}

function cleanupTutorConnection() {
  tutorState.liveStarted = false;
  tutorLiveHandoff.reset();
  clearTutorResponseWatchdog();
  stopTutorV2Polling();
  stopAllTutorClipRecorders();
  stopTutorAudioAnalyser();
  if (tutorState.transport) {
    tutorState.transport.close();
    tutorState.transport = null;
  }
  if (tutorState.dataChannel) {
    try {
      tutorState.dataChannel.close();
    } catch (error) {
      // Ignore shutdown failures.
    }
  }
  if (tutorState.peerConnection) {
    try {
      tutorState.peerConnection.close();
    } catch (error) {
      // Ignore shutdown failures.
    }
  }
  if (tutorState.micStream) {
    tutorState.micStream.getTracks().forEach((track) => track.stop());
  }
  tutorState.peerConnection = null;
  tutorState.dataChannel = null;
  tutorState.micStream = null;
  tutorState.remoteStream = null;
  tutorState.muted = false;
  tutorState.pendingSpeechRate = null;
  tutorState.waitingForTutorResponse = false;
  tutorState.directorStatus = 'idle';
  tutorState.sidebandConnected = false;
  tutorState.activeAssistantTurnId = '';
  tutorState.activeAssistantResponseId = '';
  tutorState.activeUserTurnId = '';
  tutorState.transcriptShouldAutoScroll = true;
  tutorState.assistantTurnIdsByResponseId.clear();
  tutorState.assistantTurnIdsByItemId.clear();
  tutorState.recoveredToolOnlyResponseIds.clear();
  tutorState.ignoredUserTranscriptionItemIds.clear();
  tutorState.tutorAudioOutputActive = false;
  tutorState.userSpeechWindows.clear();
  if (tutorRemoteAudio) {
    tutorRemoteAudio.srcObject = null;
  }
}

async function connectTutorRealtimeSession(session) {
  if (!tutorState.v2SessionId) {
    throw new Error(i18n[state.language].tutorTokenError);
  }
  tutorState.voiceModel = session.model || tutorState.voiceModel;
  tutorState.liveTranscript = createTutorLiveTranscript();
  tutorState.liveClosing = false;
  const live = isTutorLiveModel(tutorState.voiceModel);
  const transport = await connectTutorV2WebRtc({
    sessionId: tutorState.v2SessionId,
    model: tutorState.voiceModel,
    onEvent: handleTutorRealtimeEvent,
    onRemoteStream: (stream) => {
      tutorState.remoteStream = stream;
      if (tutorRemoteAudio) {
        tutorRemoteAudio.srcObject = stream;
        if (!tutorAvatarController) void tutorRemoteAudio.play().catch(() => {});
      }
      setupTutorRemoteAnalyser(stream);
    },
    onDataChannelOpen: (dataChannel) => {
      tutorState.dataChannel = dataChannel;
      if (live) return;
      setTutorRuntimeStatus('listening');
      applyTutorSpeechRate({ deferWhileSpeaking: false });
      applyTutorTranscriptionLanguage();
      const activity = getTutorV2CurrentActivity(tutorState.blueprint, tutorState.activityState);
      const didRequestInitialResponse = sendTutorRealtimeEvent({
        type: 'response.create',
        response: {
          instructions: [
            'Begin in very simple Japanese.',
            `Current goal: ${activity?.goal || tutorState.mission?.objective || 'start a short exchange'}.`,
            `Follow this activity instruction exactly: ${activity?.instructions || 'Ask one easy Japanese question.'}`,
            'Use one short greeting and exactly one easy Japanese question.',
            'This app practices spoken Japanese only. Never ask the learner to speak or practice English.',
            'Use no more than two short sentences.'
          ].join(' '),
          max_output_tokens: 320
        }
      });
      if (didRequestInitialResponse) scheduleTutorResponseWatchdog('initial_response');
      setTutorRuntimeStatus('thinking');
      scheduleTutorV2Poll(100);
    },
    onSessionStarted: (dataChannel) => {
      tutorState.dataChannel = dataChannel;
      tutorState.liveStarted = true;
      setTutorRuntimeStatus('listening');
      scheduleTutorV2Poll(100);
    },
    onDataChannelClose: () => {
      tutorState.liveStarted = false;
      tutorLiveHandoff.reset();
      if (['listening', 'thinking', 'speaking'].includes(tutorState.status)) {
        setTutorRuntimeStatus('stopped');
      }
    },
    onConnectionState: (connectionState) => {
      if (connectionState === 'failed') {
        tutorState.liveStarted = false;
        tutorLiveHandoff.reset();
        setTutorRuntimeStatus('error', i18n[state.language].tutorTokenError);
      }
    }
  });
  tutorState.transport = transport;
  tutorState.peerConnection = transport.peerConnection;
  tutorState.dataChannel = transport.dataChannel;
  tutorState.micStream = transport.micStream;
  session.voice = tutorState.voice;
  session.vocabularyLevel = tutorState.vocabularyLevel;
}

async function connectTutorRealtimeSessionLegacy(session) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(i18n[state.language].tutorMicMissing);
  }
  const micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  });
  tutorState.micStream = micStream;

  const token = await requestTutorRealtimeToken({
    topic: session.topic,
    lessonPlan: session.lessonPlan,
    profile: tutorState.profile,
    speechRate: tutorState.speechRate,
    voice: tutorState.voice,
    transcriptionLanguage: tutorState.transcriptionLanguage,
    vocabularyLevel: tutorState.vocabularyLevel
  });
  session.model = token?.model || session.model || '';
  tutorState.voice = normalizeTutorVoice(token?.voice ?? tutorState.voice);
  session.voice = tutorState.voice;
  tutorState.speechRate = normalizeTutorSpeechRate(token?.speechRate ?? tutorState.speechRate);
  tutorState.transcriptionLanguage = normalizeTutorTranscriptionLanguage(token?.transcriptionLanguage ?? tutorState.transcriptionLanguage);
  tutorState.vocabularyLevel = normalizeTutorVocabularyLevel(token?.vocabularyLevel ?? tutorState.vocabularyLevel);
  session.vocabularyLevel = tutorState.vocabularyLevel;
  saveTutorVoiceToStorage();
  saveTutorTranscriptionLanguageToStorage();
  saveTutorVocabularyLevelToStorage();

  const pc = new RTCPeerConnection();
  tutorState.peerConnection = pc;
  pc.ontrack = (event) => {
    const stream = event.streams?.[0];
    if (!stream) {
      return;
    }
    tutorState.remoteStream = stream;
    if (tutorRemoteAudio) {
      tutorRemoteAudio.srcObject = stream;
      if (!tutorAvatarController) void tutorRemoteAudio.play().catch(() => {});
    }
    setupTutorRemoteAnalyser(stream);
  };
  micStream.getAudioTracks().forEach((track) => {
    pc.addTrack(track, micStream);
  });

  const dataChannel = pc.createDataChannel('oai-events');
  tutorState.dataChannel = dataChannel;
  dataChannel.addEventListener('message', (event) => {
    try {
      handleTutorRealtimeEvent(JSON.parse(event.data));
    } catch (error) {
      // Ignore malformed realtime events.
    }
  });
  dataChannel.addEventListener('open', () => {
    setTutorRuntimeStatus('listening');
    applyTutorSpeechRate({ deferWhileSpeaking: false });
    const didRequestInitialResponse = sendTutorRealtimeEvent({
      type: 'response.create',
      response: {
        instructions: [
          'Start in Japanese. Do not start in English.',
          `Keep vocabulary at or below ${normalizeTutorVocabularyLevel(tutorState.vocabularyLevel)} unless the learner asks for harder Japanese.`,
          'Say one short Japanese greeting, mention the topic if useful, then ask one easy Japanese question.',
          'Use at most 2 short sentences. Do not explain the whole lesson.'
        ].join(' '),
        max_output_tokens: TUTOR_INITIAL_RESPONSE_MAX_OUTPUT_TOKENS
      }
    });
    if (didRequestInitialResponse) {
      scheduleTutorResponseWatchdog('initial_response');
    }
    setTutorRuntimeStatus('thinking');
  });
  dataChannel.addEventListener('close', () => {
    if (tutorState.status === 'listening' || tutorState.status === 'thinking' || tutorState.status === 'speaking') {
      setTutorRuntimeStatus('stopped');
    }
  });

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const response = await fetch('https://api.openai.com/v1/realtime/calls', {
    method: 'POST',
    body: offer.sdp,
    headers: {
      Authorization: `Bearer ${token.value}`,
      'Content-Type': 'application/sdp'
    }
  });
  if (!response.ok) {
    throw new Error(i18n[state.language].tutorTokenError);
  }
  await pc.setRemoteDescription({
    type: 'answer',
    sdp: await response.text()
  });
}

function getTutorV2PreferencePayload() {
  return {
    avatarId: normalizeTutorAvatarId(tutorState.avatarId),
    avatarMotion: normalizeTutorAvatarMotion(tutorState.avatarMotion),
    mode: normalizeTutorV2Mode(tutorState.mode),
    durationMinutes: normalizeTutorV2Duration(tutorState.durationMinutes),
    speechRate: normalizeTutorSpeechRate(tutorState.speechRate),
    voice: tutorState.voicePreferenceExplicit ? normalizeTutorVoice(tutorState.voice) : undefined,
    transcriptionMode: normalizeTutorV2TranscriptionMode(tutorState.transcriptionLanguage),
    contentCeiling: normalizeTutorVocabularyLevel(tutorState.vocabularyLevel),
    externalSpeechConsent: Boolean(tutorState.externalSpeechConsent),
    topic: tutorState.topic || ''
  };
}

let tutorPreferencesRevision = 0;
let tutorPreferencesQueue = Promise.resolve();
async function persistTutorV2Preferences() {
  const revision = ++tutorPreferencesRevision;
  const payload = getTutorV2PreferencePayload();
  saveTutorV2PreferencesToStorage();
  saveTutorSpeechRateToStorage();
  saveTutorVoiceToStorage();
  saveTutorTranscriptionLanguageToStorage();
  saveTutorVocabularyLevelToStorage();
  try {
    const request = tutorPreferencesQueue.catch(() => {}).then(() => updateTutorV2Preferences(payload));
    tutorPreferencesQueue = request;
    const result = await request;
    if (revision !== tutorPreferencesRevision) return;
    applyTutorV2Preferences(result?.preferences || {});
    if (result?.profile) {
      tutorState.speakingProfile = normalizeSpeakingProfile(result.profile, tutorState.profile);
    }
  } catch (error) {
    tutorState.syncError = error?.message || '';
  }
  renderTutor();
}

async function generateTutorLessonPlan() {
  const copy = i18n[state.language];
  tutorState.topic = (tutorTopicInput?.value || tutorState.topic || '').trim();
  setTutorRuntimeStatus('planning');
  try {
    await persistTutorV2Preferences();
    const today = await getTutorV2Today();
    applyTutorV2Today(today || {});
    tutorState.lessonPlan = null;
    setTutorRuntimeStatus('idle');
  } catch (error) {
    setTutorRuntimeStatus('error', error?.message || copy.tutorLessonError);
  }
}

async function generateTutorLessonPlanLegacy() {
  const copy = i18n[state.language];
  const topic = (tutorTopicInput?.value || tutorState.topic || '').trim();
  tutorState.topic = topic;
  setTutorRuntimeStatus('planning');
  try {
    const result = await requestTutorLessonPlan({
      topic,
      profile: tutorState.profile,
      vocabularyLevel: tutorState.vocabularyLevel
    });
    const lessonPlan = normalizeTutorLessonPlan(result?.lessonPlan);
    if (!lessonPlan) {
      throw new Error(copy.tutorLessonError);
    }
    tutorState.lessonPlan = lessonPlan;
    tutorState.topic = lessonPlan.topic || topic;
    setTutorRuntimeStatus('idle');
  } catch (error) {
    setTutorRuntimeStatus('error', error?.message || copy.tutorLessonError);
  }
}

async function startTutorSession({ diagnostic = false, benchmark = false, resumeSessionId = '', planLessonId = '' } = {}) {
  const copy = i18n[state.language];
  if (['listening', 'thinking', 'speaking', 'connecting'].includes(tutorState.status)) return;
  tutorState.topic = (tutorTopicInput?.value || tutorState.topic || '').trim();
  tutorState.error = '';
  tutorState.outcome = null;
  const resumingId = diagnostic ? resumeSessionId || tutorState.resumeBaselineId || '' : '';
  setTutorRuntimeStatus('connecting');
  try {
    const result = await createTutorV2Session({
      resumeSessionId: resumingId || undefined,
      planLessonId: planLessonId || undefined,
      mode: tutorState.mode,
      topic: tutorState.topic,
      vocabularyLevel: tutorState.vocabularyLevel,
      contentCeiling: tutorState.vocabularyLevel,
      legacyProfile: tutorState.profile,
      speakingProfile: tutorState.speakingProfile,
      preferences: getTutorV2PreferencePayload()
    }, { diagnostic, benchmark });
    const v2Session = result?.session;
    if (!v2Session?.id || !v2Session?.blueprint) {
      throw new Error(copy.tutorTokenError);
    }
    tutorState.v2SessionId = v2Session.id;
    tutorState.mission = normalizeTutorV2Mission(v2Session.mission || {});
    tutorState.blueprint = normalizeTutorV2LessonBlueprint(v2Session.blueprint || {});
    tutorState.activityState = normalizeTutorV2ActivityState(v2Session.activityState || {}, tutorState.blueprint);
    tutorState.latestAssessment = null;
    tutorState.directorStatus = 'idle';
    tutorState.sidebandConnected = Boolean(v2Session.director?.sidebandConnected);
    const session = {
      id: v2Session.id,
      topic: tutorState.mission.topic || tutorState.mission.title,
      vocabularyLevel: normalizeTutorVocabularyLevel(tutorState.vocabularyLevel),
      lessonPlan: null,
      status: 'active',
      startedAt: v2Session.startedAt || Date.now(),
      endedAt: null,
      turns: (v2Session.turns || []).map(turn => ({ ...turn, id: turn.id || turn.turnId })),
      summary: null,
      model: v2Session.model || '',
      voice: v2Session.voice || tutorState.voice,
      updatedAt: Date.now(),
      debugEvents: []
    };
    clearTutorResponseWatchdog();
    tutorState.waitingForTutorResponse = false;
    tutorState.activeAssistantTurnId = '';
    tutorState.activeAssistantResponseId = '';
    tutorState.assistantTurnIdsByResponseId.clear();
    tutorState.assistantTurnIdsByItemId.clear();
    tutorState.recoveredToolOnlyResponseIds.clear();
    tutorState.ignoredUserTranscriptionItemIds.clear();
    tutorState.tutorAudioOutputActive = false;
    tutorState.userSpeechWindows.clear();
    tutorState.transcriptShouldAutoScroll = true;
    tutorState.currentSession = session;
    renderTutor();
    await connectTutorRealtimeSession(session);
  } catch (error) {
    const failedSessionId = tutorState.v2SessionId;
    cleanupTutorConnection();
    tutorState.currentSession = null;
    tutorState.v2SessionId = '';
    if (failedSessionId && !resumingId) {
      await deleteTutorV2Session(failedSessionId).catch(() => {});
    }
    setTutorRuntimeStatus('error', error?.message || copy.tutorTokenError);
  }
}

async function startTutorSessionLegacy() {
  const copy = i18n[state.language];
  if (tutorState.status === 'listening'
    || tutorState.status === 'thinking'
    || tutorState.status === 'speaking'
    || tutorState.status === 'connecting') {
    return;
  }
  tutorState.topic = (tutorTopicInput?.value || tutorState.topic || '').trim();
  tutorState.error = '';
  if (tutorState.topic && !tutorState.lessonPlan) {
    await generateTutorLessonPlan();
    if (tutorState.status === 'error') {
      return;
    }
  }

  const session = {
    id: generateTutorId('tutor'),
    topic: tutorState.topic,
    vocabularyLevel: normalizeTutorVocabularyLevel(tutorState.vocabularyLevel),
    lessonPlan: normalizeTutorLessonPlan(tutorState.lessonPlan),
    status: 'active',
    startedAt: Date.now(),
    endedAt: null,
    turns: [],
    summary: null,
    model: '',
    voice: '',
    updatedAt: Date.now()
  };
  clearTutorResponseWatchdog();
  tutorState.waitingForTutorResponse = false;
  tutorState.activeAssistantTurnId = '';
  tutorState.activeAssistantResponseId = '';
  tutorState.assistantTurnIdsByResponseId.clear();
  tutorState.assistantTurnIdsByItemId.clear();
  tutorState.ignoredUserTranscriptionItemIds.clear();
  tutorState.tutorAudioOutputActive = false;
  tutorState.userSpeechWindows.clear();
  tutorState.currentSession = session;
  setTutorRuntimeStatus('connecting');
  try {
    await connectTutorRealtimeSession(session);
  } catch (error) {
    cleanupTutorConnection();
    tutorState.currentSession = null;
    setTutorRuntimeStatus('error', error?.message || copy.tutorTokenError);
  }
}

function mergeTutorProfileUpdate(profileUpdate) {
  const current = normalizeTutorProfile(tutorState.profile);
  const incoming = normalizeTutorProfile(profileUpdate || {});
  const vocabularyLevel = normalizeTutorVocabularyLevel(tutorState.vocabularyLevel || current.vocabularyLevel);
  tutorState.profile = normalizeTutorProfile({
    ...current,
    ...incoming,
    vocabularyLevel,
    strengths: incoming.strengths.length ? incoming.strengths : current.strengths,
    recurringMistakes: incoming.recurringMistakes.length ? incoming.recurringMistakes : current.recurringMistakes,
    targetGrammar: incoming.targetGrammar.length ? incoming.targetGrammar : current.targetGrammar,
    targetVocabulary: incoming.targetVocabulary.length ? incoming.targetVocabulary : current.targetVocabulary,
    lastPracticedTopics: Array.from(new Set([
      ...incoming.lastPracticedTopics,
      tutorState.currentSession?.topic || '',
      ...current.lastPracticedTopics
    ].filter(Boolean))).slice(0, 20),
    updatedAt: Date.now()
  });
}

async function stopTutorSession() {
  const session = tutorState.currentSession;
  const v2SessionId = tutorState.v2SessionId;
  if (tutorState.liveClosing) return;
  if (isTutorLiveModel(tutorState.voiceModel) && session) {
    tutorState.liveClosing = true;
    tutorLiveHandoff.reset();
    const result = await waitForTutorLiveClose(tutorState.dataChannel);
    session.liveUsage = { ...session.liveUsage, ...result };
    if (!result.finalized) tutorState.syncError = 'The voice connection closed without confirmed final usage.';
  }
  const recorderStops = Array.from(tutorState.activeRecorders.values())
    .map((active) => active.stopped)
    .filter(Boolean);
  cleanupTutorConnection();
  if (recorderStops.length) {
    await Promise.race([
      Promise.allSettled(recorderStops),
      new Promise((resolve) => setTimeout(resolve, 4500))
    ]);
  }
  if (!session) {
    tutorState.v2SessionId = '';
    setTutorRuntimeStatus('idle');
    return;
  }
  session.status = 'completed';
  session.endedAt = Date.now();
  session.updatedAt = Date.now();
  tutorState.currentSession = normalizeTutorSessions([session])[0] || session;
  renderTutor();
  if (v2SessionId) {
    try {
      const result = await endTutorV2Session(v2SessionId);
      const completed = result?.session || {};
      for (const clip of normalizeTutorAudioClips(completed.audioClips || [])) {
        tutorState.audioClips.unshift(clip);
        attachTutorAudioClipToTurn(clip);
      }
      tutorState.outcome = completed.outcome || null;
      tutorState.learningPlan = completed.learningPlan || tutorState.learningPlan;
      if (result?.profile) {
        tutorState.speakingProfile = normalizeSpeakingProfile(result.profile, tutorState.profile);
      }
      if (result?.progress) tutorState.progress = result.progress;
      if (tutorState.outcome) {
        tutorState.currentSession.summary = normalizeTutorSessionSummary({
          overview: tutorState.outcome.overview,
          wins: tutorState.outcome.wins,
          corrections: tutorState.outcome.priorityWeakness ? [tutorState.outcome.priorityWeakness] : [],
          nextSteps: tutorState.outcome.nextMission ? [tutorState.outcome.nextMission] : [],
          estimatedLevel: tutorState.speakingProfile.overallLevel,
          createdAt: Date.now()
        });
      }
    } catch (error) {
      tutorState.syncError = error?.message || '';
    }
  }
  const finalSession = normalizeTutorSessions([tutorState.currentSession])[0];
  if (finalSession) {
    tutorState.sessions = [
      finalSession,
      ...tutorState.sessions.filter((entry) => entry.id !== finalSession.id)
    ];
  }
  tutorState.currentSession = null;
  tutorState.liveClosing = false;
  tutorState.v2SessionId = '';
  tutorState.directorStatus = 'idle';
  setTutorRuntimeStatus('stopped');
  await persistTutorState();
  try {
    const [today, progress, sessionHistory] = await Promise.all([
      getTutorV2Today(),
      getTutorV2Progress(),
      listTutorV2Sessions()
    ]);
    applyTutorV2Today(today || {});
    tutorState.progress = progress || tutorState.progress;
    tutorState.v2Sessions = normalizeTutorV2SessionList(sessionHistory);
  } catch (error) {
    // The completed session is already persisted; refresh can happen on next load.
  }
  renderTutor();
}

async function stopTutorSessionLegacy() {
  const session = tutorState.currentSession;
  cleanupTutorConnection();
  if (!session) {
    setTutorRuntimeStatus('idle');
    return;
  }
  session.status = 'completed';
  session.endedAt = Date.now();
  session.updatedAt = Date.now();
  const normalizedSession = normalizeTutorSessions([session])[0];
  tutorState.currentSession = normalizedSession || session;
  renderTutor();

  if ((normalizedSession?.turns || []).length) {
    try {
      const result = await requestTutorSessionSummary({
        session: normalizedSession,
        profile: tutorState.profile,
        vocabularyLevel: tutorState.vocabularyLevel
      });
      const summary = normalizeTutorSessionSummary(result?.summary);
      if (summary) {
        tutorState.currentSession.summary = summary;
        mergeTutorProfileUpdate(summary.profileUpdate || result?.profile);
      }
    } catch (error) {
      // A saved transcript is still useful if final summary fails.
    }
  }

  const finalSession = normalizeTutorSessions([tutorState.currentSession])[0];
  if (finalSession) {
    tutorState.sessions = [
      finalSession,
      ...tutorState.sessions.filter((entry) => entry.id !== finalSession.id)
    ];
  }
  tutorState.currentSession = null;
  tutorState.lessonPlan = null;
  setTutorRuntimeStatus('stopped');
  await persistTutorState();
}

function toggleTutorMute() {
  if (!tutorState.micStream) {
    return;
  }
  tutorState.muted = !tutorState.muted;
  if (isTutorLiveModel(tutorState.voiceModel) && tutorState.liveStarted) {
    sendTutorRealtimeEvent({ type: tutorState.muted ? 'session.input_audio.mute' : 'session.input_audio.unmute' });
  }
  tutorState.micStream.getAudioTracks().forEach((track) => {
    track.enabled = !tutorState.muted;
  });
  renderTutor();
}

function canHandoffTutorTurn() {
  if (!tutorState.currentSession || tutorState.dataChannel?.readyState !== 'open'
    || !['listening', 'thinking'].includes(tutorState.status) || tutorState.liveClosing
    || tutorState.tutorAudioOutputActive) return false;
  if (isTutorLiveModel(tutorState.voiceModel)) return tutorState.liveStarted;
  return !tutorState.waitingForTutorResponse && !tutorState.activeAssistantResponseId && tutorState.directorStatus !== 'assessing'
    && tutorState.directorStatus !== 'responding';
}

const tutorLiveHandoff = createTutorLiveHandoff({
  send: sendTutorRealtimeEvent,
  canSend: canHandoffTutorTurn,
  onChange: () => renderTutor(),
  onError: () => {
    tutorState.error = i18n[state.language].tutorHandoffError;
    renderTutor();
  }
});

async function handoffTutorTurn() {
  if (!canHandoffTutorTurn()) return false;
  tutorState.error = '';
  if (isTutorLiveModel(tutorState.voiceModel)) {
    if (tutorState.controlPending) return false;
    tutorState.controlPending = true; renderTutor();
    try {
      const result = await controlTutorV2Session(tutorState.v2SessionId, 'handoff');
      applyTutorV2SessionSnapshot(result.session); return true;
    } catch (error) { tutorState.error = error.message; return false; }
    finally { tutorState.controlPending = false; renderTutor(); }
  }
  const sent = requestTutorResponse('manual_handoff');
  if (sent) scheduleTutorResponseWatchdog('manual_handoff');
  return sent;
}

function requestTutorGuidance(kind) {
  if (!tutorState.currentSession || tutorState.dataChannel?.readyState !== 'open') return false;
  const correction = tutorState.activityState?.pendingCorrection || tutorState.latestAssessment?.correction?.corrected || '';
  const instructions = {
    repeat: 'Repeat your immediately previous spoken message more clearly. Do not add an explanation or a new question.',
    hint: 'Give one very short Japanese hint for the current task without giving the complete answer, then repeat exactly one question.',
    explain: 'Explain the current point in one brief English sentence, then return to Japanese with exactly one short practice prompt.',
    repair: correction
      ? `Model this corrected Japanese phrase once: ${correction}. Then ask the learner to say the same idea again. Do not change the topic.`
      : 'Ask the learner to try the current speaking target one more time. Keep it to one short Japanese sentence.'
  };
  if (isTutorLiveModel(tutorState.voiceModel)) {
    if (['repeat', 'hint', 'explain'].includes(kind) && tutorState.v2SessionId) {
      void controlTutorV2Session(tutorState.v2SessionId, kind)
        .then(result => applyTutorV2SessionSnapshot(result.session))
        .catch(error => { tutorState.error = error.message; renderTutor(); });
      return true;
    }
    return sendTutorLiveContext('session.instructions.append', instructions[kind] || instructions.hint);
  }
  const didSend = sendTutorRealtimeEvent({
    type: 'response.create',
    response: {
      instructions: instructions[kind] || instructions.hint,
      max_output_tokens: 280
    }
  });
  if (didSend) {
    setTutorRuntimeStatus('thinking');
    scheduleTutorResponseWatchdog(`control:${kind}`);
  }
  return didSend;
}

async function playTutorAudioClip(sessionId, clipId) {
  const clip = findTutorAudioClip(sessionId, clipId);
  if (!clip) {
    return;
  }
  let src = clip.src;
  let objectUrl = '';
  if (src.startsWith('idb://')) {
    const blob = await getTutorAudioBlob(clip);
    if (!blob) {
      return;
    }
    objectUrl = URL.createObjectURL(blob);
    src = objectUrl;
  }
  const audio = new Audio(src);
  audio.addEventListener('ended', () => {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }, { once: true });
  await audio.play().catch(() => {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  });
}

function bindEvents() {
  document.querySelector('#page-nav-reading')?.addEventListener('click', () => setActivePage('reading'));
  pageNavCompose?.addEventListener('click', () => {
    setActivePage('compose');
  });

  pageNavVocabulary?.addEventListener('click', () => {
    setActivePage('vocabulary');
  });

  pageNavTutor?.addEventListener('click', () => {
    setActivePage('tutor');
  });

  documentTitleInput?.addEventListener('input', (event) => {
    state.title = event.target.value;
    setActiveDocumentSavedState(false);
    updateDocumentSaveControls();
    persistActiveDocument({ updateList: true });
  });

  documentSave?.addEventListener('click', () => {
    persistActiveDocument({ updateList: true, markSaved: true });
  });

  documentsDrawerToggle?.addEventListener('click', () => {
    const nextCollapsed = !documentsDrawer?.classList.contains('is-collapsed');
    setPanelCollapsed(documentsDrawer, documentsDrawerBody, documentsDrawerToggle, nextCollapsed);
  });

  composeResizer?.addEventListener('pointerdown', (event) => {
    startComposeSidebarResize(event);
  });

  composeResizer?.addEventListener('dblclick', () => {
    resetComposeSidebarWidth();
  });

  composeResizer?.addEventListener('keydown', (event) => {
    handleComposeSidebarResizeKeydown(event);
  });

  documentNew?.addEventListener('click', () => {
    const newDocument = createDocument();
    state.documents.unshift(newDocument);
    saveDocumentsToStorage();
    setActiveDocument(newDocument);
    documentTitleInput?.focus();
  });

  imageGalleryBrowse?.addEventListener('click', () => {
    if (imageGalleryState.status === 'loading') {
      return;
    }
    imageGalleryInput?.click();
  });

  imageDropzone?.addEventListener('click', () => {
    if (imageGalleryState.status === 'loading') {
      return;
    }
    imageGalleryInput?.click();
  });

  imageGalleryInput?.addEventListener('change', async (event) => {
    await addImagesToActiveDocument(event.target?.files);
  });

  imageDropzone?.addEventListener('dragenter', (event) => {
    event.preventDefault();
    imageGalleryState.dragActive = true;
    renderImageGallery();
  });

  imageDropzone?.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (!imageGalleryState.dragActive) {
      imageGalleryState.dragActive = true;
      renderImageGallery();
    }
  });

  imageDropzone?.addEventListener('dragleave', (event) => {
    event.preventDefault();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && imageDropzone.contains(nextTarget)) {
      return;
    }
    imageGalleryState.dragActive = false;
    renderImageGallery();
  });

  imageDropzone?.addEventListener('drop', async (event) => {
    event.preventDefault();
    imageGalleryState.dragActive = false;
    renderImageGallery();
    await addImagesToActiveDocument(event.dataTransfer?.files);
  });

  imageGalleryGrid?.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const removeButton = target.closest('.image-thumb-remove');
    if (removeButton instanceof HTMLElement) {
      removeImageFromActiveDocument(removeButton.dataset.imageId || '');
      return;
    }
    const thumbButton = target.closest('.image-thumb');
    if (thumbButton instanceof HTMLElement) {
      openImageLightbox(thumbButton.dataset.imageId || '');
    }
  });

  authGoogle?.addEventListener('click', () => {
    startGoogleAuthFlow();
  });

  authGateGoogle?.addEventListener('click', () => {
    startGoogleAuthFlow();
  });

  authLogout?.addEventListener('click', async () => {
    if (!authState.authenticated) {
      return;
    }
    authLogout.disabled = true;
    try {
      await requestAuthLogout();
      clearWorkspaceSyncQueue();
      stopWorkspaceRefreshLoop();
      clearAccountScopedStorageForActiveUser();
      await clearTutorAudioDb().catch(() => {});
      if (authState.required) {
        window.location.assign('/');
        return;
      }
      authState.authenticated = false;
      authState.user = null;
      authState.syncing = false;
      authState.syncError = '';
      authState.lastSyncedAt = null;
      workspaceDeletedDocumentIds = new Set();
      tutorState.sessions = [];
      tutorState.audioClips = [];
      tutorState.transcriptTranslations.clear();
      tutorState.profile = normalizeTutorProfile({ vocabularyLevel: tutorState.vocabularyLevel });
      tutorState.currentSession = null;
      tutorState.mission = null;
      tutorState.progress = null;
      tutorState.dueReviews = [];
      tutorState.blueprint = null;
      tutorState.activityState = null;
      tutorState.latestAssessment = null;
      tutorState.outcome = null;
      localStateLoaded = false;
      ensureLocalStateLoaded();
      renderTutor();
    } catch (error) {
      authState.syncError = error?.message || i18n[state.language].authSyncError;
    } finally {
      authLogout.disabled = false;
      renderAuthControls();
    }
  });

  composerInput.addEventListener('beforeinput', (event) => {
    if (state.mode === 'corrections') {
      return;
    }
    if (pendingCorrectionResetOnInput) {
      return;
    }
    if (!(event instanceof InputEvent) || !event.cancelable) {
      return;
    }
    if (!hasTrackedCorrections()) {
      return;
    }
    const copy = i18n[state.language];
    const shouldClear = window.confirm(copy.correctionsResetConfirm);
    if (!shouldClear) {
      event.preventDefault();
      return;
    }
    pendingCorrectionResetOnInput = true;
  });

  composerInput.addEventListener('input', (event) => {
    state.text = event.target.value;
    setActiveDocumentSavedState(false);
    updateDocumentSaveControls();
    if (state.mode !== 'corrections') {
      state.correctionsBaseText = state.text;
      pendingCorrectionResetOnInput = false;
    }
    saveEntry();
    schedulePreviewRender();
    if (state.mode === 'corrections') {
      scheduleCorrectionsRender();
    }
    maybeUpdateSelectionTooltip(lastSelectionPoint);
    renderProofread();
  });

  composerInput.addEventListener('pointerdown', (event) => {
    lastSelectionPoint = { x: event.clientX, y: event.clientY };
  });

  composerInput.addEventListener('pointerup', (event) => {
    lastSelectionPoint = { x: event.clientX, y: event.clientY };
    requestAnimationFrame(() => {
      maybeUpdateSelectionTooltip(lastSelectionPoint);
    });
  });

  composerInput.addEventListener('keyup', () => {
    requestAnimationFrame(() => {
      maybeUpdateSelectionTooltip(lastSelectionPoint);
    });
  });

  languageToggle.addEventListener('click', () => {
    state.language = state.language === 'en' ? 'ja' : 'en';
    renderUI();
    renderPreview();
    renderVocab();
    renderQuestions();
  });

  themeToggle?.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveThemePreference();
    renderUI();
  });

  modeToggle.addEventListener('click', () => {
    if (isTeacherWorkflowWorkflow(state.workflow)) {
      state.mode = state.mode === 'read' ? 'corrections' : 'read';
    } else {
      state.mode = state.mode === 'read' ? 'edit' : 'read';
    }
    enforceWorkflowModeRules();

    renderUI();
    clearActiveHover();
    hideTooltip();
    hideSelectionTooltip();
    schedulePreviewRender();
  });

  furiganaToggle.addEventListener('click', () => {
    state.showFurigana = !state.showFurigana;
    renderUI();
    if (state.mode === 'read') {
      schedulePreviewRender();
    }
  });

  vocabToggle.addEventListener('click', () => {
    state.showVocab = !state.showVocab;
    renderUI();
  });

  vocabCollapse.addEventListener('click', () => {
    const nextCollapsed = !vocabPanel.classList.contains('is-collapsed');
    setPanelCollapsed(vocabPanel, vocabBody, vocabCollapse, nextCollapsed);
  });

  questionsCollapse.addEventListener('click', () => {
    const nextCollapsed = !questionsPanel.classList.contains('is-collapsed');
    setPanelCollapsed(questionsPanel, questionsBody, questionsCollapse, nextCollapsed);
  });

  shareCollapse.addEventListener('click', () => {
    const nextCollapsed = !sharePanel.classList.contains('is-collapsed');
    setPanelCollapsed(sharePanel, shareBody, shareCollapse, nextCollapsed);
  });

  shareSend.addEventListener('click', async () => {
    const copy = i18n[state.language];
    if (!authState.authenticated) {
      shareState.error = copy.shareRequiresAuth;
      shareState.message = '';
      renderSharePanel();
      return;
    }
    const recipientEmail = normalizeShareRecipientEmail(shareUserEmailInput?.value || '');
    if (!recipientEmail) {
      shareState.error = copy.shareMissingEmail;
      shareState.message = '';
      renderSharePanel();
      return;
    }
    if (!hasDocumentContent(state.text, state.images)) {
      shareState.error = copy.shareMissingText;
      shareState.message = '';
      renderSharePanel();
      return;
    }
    shareState.sending = true;
    shareState.error = '';
    shareState.message = '';
    renderSharePanel();

    try {
      const result = await requestShareWithGoogleUser(recipientEmail, buildSharePayload());
      if (result?.senderDocument) {
        mergeDocumentFromServer(result.senderDocument);
      }
      await refreshWorkspaceFromServer().catch(() => {});
      shareState.message = copy.shareSuccess;
      shareState.error = '';
      shareState.lastSharedAt = new Date();
      if (shareUserEmailInput) {
        shareUserEmailInput.value = '';
      }
    } catch (error) {
      shareState.error = error?.message || copy.shareError;
      shareState.message = '';
    } finally {
      shareState.sending = false;
      renderSharePanel();
    }
  });

  clearVocab.addEventListener('click', () => {
    if (!state.vocab.length) {
      return;
    }
    const confirmMessage = state.language === 'ja'
      ? '語彙リストを削除しますか？'
      : 'Clear the vocabulary list?';
    if (window.confirm(confirmMessage)) {
      state.vocab = [];
      saveVocab();
      renderVocab();
    }
  });

  proofreadButton.addEventListener('click', async () => {
    const copy = i18n[state.language];
    const text = composerInput.value.trim();
    if (!text) {
      setProofreadState({
        status: 'error',
        error: copy.proofreadMissing
      });
      return;
    }

    setProofreadState({
      status: 'loading',
      content: '',
      error: '',
      updatedAt: null
    });

    try {
      const result = await requestProofread(text);
      const output = typeof result?.output === 'string' ? result.output.trim() : '';
      if (!output) {
        throw new Error(copy.proofreadError);
      }
      setProofreadState({
        status: 'success',
        content: output,
        error: '',
        updatedAt: new Date()
      });
    } catch (error) {
      setProofreadState({
        status: 'error',
        error: error?.message || copy.proofreadError,
        updatedAt: null
      });
    }
  });

  syntheticDifficultySelect?.addEventListener('change', () => {
    const difficulty = syntheticDifficultySelect.value;
    if (SYNTHETIC_DIFFICULTIES.includes(difficulty)) {
      syntheticDocumentState.difficulty = difficulty;
      renderSyntheticGeneratorPanel();
    }
  });

  syntheticCategorySelect?.addEventListener('change', () => {
    const category = syntheticCategorySelect.value;
    const isValid = SYNTHETIC_CATEGORIES.some((item) => item.value === category);
    if (isValid) {
      syntheticDocumentState.category = category;
      renderSyntheticGeneratorPanel();
    }
  });

  syntheticGenerateButton?.addEventListener('click', () => {
    generateSyntheticDocument();
  });

  tutorTopicInput?.addEventListener('input', () => {
    tutorState.topic = tutorTopicInput.value.trim();
    if (tutorState.lessonPlan && tutorState.lessonPlan.topic !== tutorState.topic) {
      tutorState.lessonPlan = null;
    }
    renderTutor();
  });

  tutorTopicChips?.addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-topic-preset]')
      : null;
    if (!(button instanceof HTMLElement) || tutorState.status === 'planning') return;
    const preset = button.dataset.topicPreset || '';
    tutorState.topic = tutorState.topic === preset ? '' : preset;
    if (tutorTopicInput) tutorTopicInput.value = tutorState.topic;
    if (tutorState.lessonPlan && tutorState.lessonPlan.topic !== tutorState.topic) {
      tutorState.lessonPlan = null;
    }
    renderTutor();
  });

  tutorLessonGenerate?.addEventListener('click', () => {
    void generateTutorLessonPlan();
  });

  tutorStart?.addEventListener('click', () => {
    void tutorAvatarController?.prepareAudio();
    void startTutorSession();
  });

  tutorDiagnostic?.addEventListener('click', () => {
    void tutorAvatarController?.prepareAudio();
    void startTutorSession({ diagnostic: true });
  });

  tutorBenchmark?.addEventListener('click', () => {
    tutorState.activeView = 'practice';
    renderTutor();
    void tutorAvatarController?.prepareAudio();
    void startTutorSession({ benchmark: true });
  });

  tutorModeSelector?.addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-tutor-mode]')
      : null;
    if (!(button instanceof HTMLElement) || tutorState.currentSession) return;
    tutorState.mode = normalizeTutorV2Mode(button.dataset.tutorMode);
    tutorState.mission = normalizeTutorV2Mission({
      ...(tutorState.mission || {}),
      mode: tutorState.mode
    });
    saveTutorV2PreferencesToStorage();
    renderTutor();
    void persistTutorV2Preferences();
  });

  tutorViewPractice?.addEventListener('click', () => {
    tutorState.activeView = 'practice';
    renderTutor();
  });

  tutorViewProgress?.addEventListener('click', () => {
    tutorState.activeView = 'progress';
    renderTutor();
    void getTutorV2Progress().then((progress) => {
      tutorState.progress = progress;
      if (progress?.profile) tutorState.speakingProfile = normalizeSpeakingProfile(progress.profile, tutorState.profile);
      renderTutor();
    }).catch(() => {});
  });

  tutorViewSessions?.addEventListener('click', () => {
    tutorState.activeView = 'sessions';
    renderTutor();
    void refreshTutorSessionHistory();
  });

  tutorStop?.addEventListener('click', () => {
    void stopTutorSession();
  });

  tutorMute?.addEventListener('click', () => {
    toggleTutorMute();
  });

  tutorRepeat?.addEventListener('click', () => requestTutorGuidance('repeat'));
  tutorHandoff?.addEventListener('click', handoffTutorTurn);
  tutorHint?.addEventListener('click', () => requestTutorGuidance('hint'));
  tutorExplain?.addEventListener('click', () => requestTutorGuidance('explain'));
  tutorTryAgain?.addEventListener('click', () => requestTutorGuidance('repair'));
  tutorSlower?.addEventListener('click', () => {
    tutorState.speechRate = normalizeTutorSpeechRate(tutorState.speechRate - 0.1);
    applyTutorSpeechRate();
    renderTutorSpeechRateControl(i18n[state.language]);
    void persistTutorV2Preferences();
    if (tutorState.status === 'listening') requestTutorGuidance('repeat');
  });

  tutorTranscript?.addEventListener('scroll', () => {
    tutorState.transcriptShouldAutoScroll = isTutorTranscriptNearBottom(72);
  });

  tutorTranscript?.addEventListener('click', (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('.tutor-turn-translate')
      : null;
    if (!(button instanceof HTMLElement)) return;
    void translateTutorTranscriptTurn(button.dataset.sessionId || '', button.dataset.turnId || '');
  });

  tutorSpeechRateInput?.addEventListener('input', () => {
    tutorState.speechRate = normalizeTutorSpeechRate(tutorSpeechRateInput.value);
    saveTutorSpeechRateToStorage();
    renderTutorSpeechRateControl(i18n[state.language]);
    if (!isTutorLiveModel(tutorState.voiceModel)) applyTutorSpeechRate();
  });
  tutorSpeechRateInput?.addEventListener('change', () => {
    if (isTutorLiveModel(tutorState.voiceModel)) applyTutorSpeechRate();
    void persistTutorV2Preferences();
  });

  tutorVoiceSelect?.addEventListener('change', () => {
    if (isTutorVoiceLocked()) {
      renderTutorVoiceControl(i18n[state.language]);
      return;
    }
    tutorState.voice = normalizeTutorVoice(tutorVoiceSelect.value);
    tutorState.voicePreferenceExplicit = true;
    saveTutorVoiceToStorage();
    renderTutorVoiceControl(i18n[state.language]);
    void persistTutorV2Preferences();
  });

  tutorTranscriptionLanguageSelect?.addEventListener('change', () => {
    tutorState.transcriptionLanguage = normalizeTutorV2TranscriptionMode(tutorTranscriptionLanguageSelect.value);
    saveTutorTranscriptionLanguageToStorage();
    renderTutorTranscriptionLanguageControl(i18n[state.language]);
    if (tutorState.currentSession && tutorState.dataChannel?.readyState === 'open') {
      applyTutorTranscriptionLanguage();
    }
    void persistTutorV2Preferences();
  });

  tutorVocabularyLevelSelect?.addEventListener('change', () => {
    tutorState.vocabularyLevel = normalizeTutorVocabularyLevel(tutorVocabularyLevelSelect.value);
    saveTutorVocabularyLevelToStorage();
    if (!tutorState.currentSession) {
      tutorState.lessonPlan = null;
    }
    renderTutor();
    if (authState.authenticated) {
      void persistTutorState();
    }
    void persistTutorV2Preferences();
  });

  tutorDurationSelect?.addEventListener('change', () => {
    tutorState.durationMinutes = normalizeTutorV2Duration(tutorDurationSelect.value);
    saveTutorV2PreferencesToStorage();
    renderTutor();
    void persistTutorV2Preferences();
  });

  tutorExternalSpeechConsent?.addEventListener('change', () => {
    tutorState.externalSpeechConsent = tutorExternalSpeechConsent.checked;
    saveTutorV2PreferencesToStorage();
    void persistTutorV2Preferences();
  });

  tutorClearLogs?.addEventListener('click', () => {
    const copy = i18n[state.language];
    const hasV2Data = Boolean(tutorState.progress?.recentSessions?.length)
      || Boolean(Object.keys(tutorState.progress?.mastery || {}).length)
      || Boolean(tutorState.speakingProfile?.completedDiagnosticAt);
    if (!tutorState.sessions.length && !tutorState.audioClips.length && !hasV2Data) {
      return;
    }
    if (window.confirm(copy.tutorClearLogsConfirm)) {
      void clearTutorLogs();
    }
  });

  tutorLogList?.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const resume = target.closest('.tutor-session-resume');
    if (resume instanceof HTMLElement) {
      tutorState.activeView = 'practice'; renderTutor();
      void startTutorSession({ diagnostic: true, resumeSessionId: resume.dataset.sessionId }); return;
    }
    const reassess = target.closest('.tutor-session-reassess');
    if (reassess instanceof HTMLElement) { void reEvaluateTutorBaseline(reassess.dataset.sessionId); return; }
    const deleteButton = target.closest('.tutor-session-delete');
    if (deleteButton instanceof HTMLElement) {
      void deleteTutorSpeakingSession(deleteButton.dataset.sessionId || '');
      return;
    }
    const button = target.closest('.tutor-audio-play');
    if (!(button instanceof HTMLElement)) {
      return;
    }
    void playTutorAudioClip(button.dataset.sessionId || '', button.dataset.clipId || '');
  });

  vocabReviewModeSelect?.addEventListener('change', () => {
    const mode = vocabReviewModeSelect.value;
    const nextMode = mode === FLASHCARD_MODES.flashcard ? FLASHCARD_MODES.flashcard : FLASHCARD_MODES.synthetic;
    setFlashcardMode(nextMode);
  });

  flashcardStart?.addEventListener('click', () => {
    startFlashcardReview();
  });

  flashcardExit?.addEventListener('click', () => {
    finalizeFlashcardReview();
  });

  flashcardAnswerForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!flashcardAnswer) {
      return;
    }
    const value = flashcardAnswer.value.trim();
    handleFlashcardAnswerSubmission(value);
    flashcardAnswer.value = '';
  });

  preview.addEventListener('pointerover', (event) => {
    if (state.mode !== 'read') {
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const kanjiTarget = target.classList.contains('kanji')
      ? target
      : target.closest('.kanji');
    if (!(kanjiTarget instanceof HTMLElement)) {
      return;
    }
    const word = kanjiTarget.dataset.word;
    if (!word) {
      return;
    }
    const base = kanjiTarget.closest('.token-base');
    if (base instanceof HTMLElement) {
      setActiveHover(base);
    }
    showTooltip(word, kanjiTarget);
  });

  preview.addEventListener('pointerout', (event) => {
    if (state.mode !== 'read') {
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const kanjiTarget = target.classList.contains('kanji')
      ? target
      : target.closest('.kanji');
    if (!(kanjiTarget instanceof HTMLElement)) {
      return;
    }
    const base = kanjiTarget.closest('.token-base');
    const related = event.relatedTarget;
    if (related instanceof HTMLElement) {
      if (tooltip.contains(related)) {
        return;
      }
      if (base instanceof HTMLElement && base.contains(related)) {
        return;
      }
    }
    clearActiveHover();
  });

  preview.addEventListener('pointerleave', (event) => {
    const related = event.relatedTarget;
    if (related instanceof HTMLElement && tooltip.contains(related)) {
      return;
    }
    clearActiveHover();
  });

  tooltipAdd.addEventListener('click', () => {
    const word = tooltip.dataset.word;
    if (!word) {
      return;
    }
    addToVocab({
      word,
      reading: tooltip.dataset.reading || '',
      meaning: tooltip.dataset.meaning || ''
    });
  });

  if (selectionAddToVocab) {
    selectionAddToVocab.addEventListener('click', async () => {
      const copy = i18n[state.language];
      const text = selectionTooltip.dataset.text?.trim();
      if (!text) {
        return;
      }
      const originalLabel = getElementText(selectionAddToVocab);
      const status = document.createElement('div');
      status.className = 'selection-translation';
      status.textContent = copy.selectionAddToVocabLoading;
      selectionResult.replaceChildren(status);
      selectionTooltip.classList.add('expanded');
      selectionAddToVocab.disabled = true;
      setElementText(selectionAddToVocab, copy.selectionAddToVocabLoading);

      try {
        let entry = null;
        try {
          entry = await resolveSelectionVocabularyEntry(text);
        } catch (error) {
          entry = null;
        }
        const normalizedEntry = normalizeSelectionVocabEntry(entry, text);
        if (!normalizedEntry) {
          status.textContent = copy.selectionAddToVocabError;
          return;
        }
        const added = addToVocab(normalizedEntry);
        status.textContent = added ? copy.selectionAddToVocabSuccess : copy.selectionAddToVocabDuplicate;
      } catch (error) {
        status.textContent = copy.selectionAddToVocabError;
      } finally {
        selectionAddToVocab.disabled = false;
        setElementText(selectionAddToVocab, originalLabel || copy.selectionAddToVocab);
      }
    });
  }

  selectionTranslate.addEventListener('click', async () => {
    const copy = i18n[state.language];
    const text = selectionTooltip.dataset.text?.trim();
    if (!text) {
      return;
    }
    if (selectionTranslationController) {
      selectionTranslationController.abort();
    }
    const controller = new AbortController();
    selectionTranslationController = controller;
    selectionTranslate.disabled = true;
    selectionResult.replaceChildren();
    const loading = document.createElement('div');
    loading.textContent = copy.selectionLoading;
    selectionResult.appendChild(loading);
    selectionTooltip.classList.add('expanded');
    try {
      const result = await requestTranslation(text, { signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      const translation = decodeHtml(result?.translation || '');
      selectionResult.replaceChildren();
      if (!translation) {
        selectionResult.textContent = copy.selectionError;
      } else {
        const translationLine = document.createElement('div');
        translationLine.className = 'selection-translation';
        translationLine.textContent = translation;
        selectionResult.appendChild(translationLine);

        if (result?.targetLanguage === 'ja') {
          const romaji = await buildRomajiForText(translation);
          if (romaji) {
            const romajiLine = document.createElement('div');
            romajiLine.className = 'selection-romaji';
            romajiLine.textContent = `${copy.selectionRomaji}: ${romaji}`;
            selectionResult.appendChild(romajiLine);
          }
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        selectionResult.textContent = copy.selectionError;
      }
    } finally {
      if (selectionTranslationController === controller) {
        selectionTranslationController = null;
      }
      selectionTranslate.disabled = false;
    }
  });

  selectionAsk.addEventListener('click', () => {
    const isOpen = selectionTooltip.classList.toggle('ask-open');
    if (isOpen) {
      selectionAskInput.focus();
    }
  });

  selectionAskForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const copy = i18n[state.language];
    const text = selectionTooltip.dataset.text?.trim();
    const question = selectionAskInput.value.trim();
    if (!text) {
      return;
    }
    if (!question) {
      selectionResult.textContent = copy.selectionAskMissing;
      selectionTooltip.classList.add('expanded');
      return;
    }

    selectionResult.replaceChildren();
    const loading = document.createElement('div');
    loading.textContent = copy.selectionAskLoading;
    selectionResult.appendChild(loading);
    selectionTooltip.classList.add('expanded');
    selectionAskSubmit.disabled = true;
    selectionAskInput.disabled = true;

    try {
      const result = await requestAsk(text, question);
      const output = typeof result?.output === 'string' ? result.output.trim() : '';
      if (!output) {
        throw new Error(copy.selectionAskError);
      }
      selectionResult.textContent = output;
      state.questions.unshift({
        selectedText: text,
        question,
        answer: output,
        createdAt: Date.now()
      });
      saveQuestions();
      renderQuestions();
      selectionAskInput.value = '';
    } catch (error) {
      selectionResult.textContent = error?.message || copy.selectionAskError;
    } finally {
      selectionAskSubmit.disabled = false;
      selectionAskInput.disabled = false;
    }
  });

  selectionCopy.addEventListener('click', async () => {
    const copy = i18n[state.language];
    const text = selectionTooltip.dataset.text?.trim();
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setElementText(selectionCopy, copy.selectionCopied);
      setTimeout(() => {
        setElementText(selectionCopy, copy.selectionCopy);
      }, 1200);
    } catch (error) {
      setElementText(selectionCopy, copy.selectionError);
      setTimeout(() => {
        setElementText(selectionCopy, copy.selectionCopy);
      }, 1200);
    }
  });

  imageLightboxClose?.addEventListener('click', () => {
    closeImageLightbox();
  });

  imageLightboxBackdrop?.addEventListener('click', () => {
    closeImageLightbox();
  });

  document.addEventListener('pointerdown', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    if (!selectionTooltip.contains(target)) {
      hideSelectionTooltip();
    }
    if (!tooltip.contains(target)) {
      clearActiveHover();
      hideTooltip();
    }
  });

  window.addEventListener('scroll', () => {
    clearActiveHover();
  }, true);

  window.addEventListener('pointermove', (event) => {
    if (!composeSidebarResizeState.active) {
      return;
    }
    if (composeSidebarResizeState.pointerId !== null && event.pointerId !== composeSidebarResizeState.pointerId) {
      return;
    }
    updateComposeSidebarWidthFromPointer(event.clientX);
  });

  window.addEventListener('pointerup', (event) => {
    if (!composeSidebarResizeState.active) {
      return;
    }
    if (composeSidebarResizeState.pointerId !== null && event.pointerId !== composeSidebarResizeState.pointerId) {
      return;
    }
    stopComposeSidebarResize({ persist: true });
  });

  window.addEventListener('pointercancel', () => {
    stopComposeSidebarResize({ persist: true });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {
      return;
    }
    closeImageLightbox();
    clearActiveHover();
    hideTooltip();
    hideSelectionTooltip();
    stopComposeSidebarResize({ persist: true });
  });

  window.addEventListener('resize', () => {
    if (!isComposeDesktopLayout()) {
      stopComposeSidebarResize({ persist: false });
    }
    applyComposeSidebarWidth();
  });

  window.addEventListener('focus', () => {
    requestWorkspaceRefreshFromActivity();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestWorkspaceRefreshFromActivity();
    }
  });

  window.addEventListener('beforeunload', () => {
    cleanupTutorConnection();
    void tutorAvatarController?.dispose();
  });
}

async function init() {
  textSizeControls = createTextSizeControls({
    root: document.documentElement,
    group: document.querySelector('#text-size-controls'),
    decrease: document.querySelector('#text-size-decrease'),
    increase: document.querySelector('#text-size-increase'),
    reset: document.querySelector('#text-size-reset'),
    status: document.querySelector('#text-size-status'),
    read: safeStorageGet, write: safeStorageSet,
    onChange: () => { hideTooltip(); hideSelectionTooltip(); window.dispatchEvent(new Event('resize')); }
  });
  window.addEventListener('storage', (event) => textSizeControls.sync(event));
  readingPageController = createReadingPage({
    root: document.querySelector('#reading-root'),
    translate: async (selected, options) => decodeHtml((await requestTranslation(selected, options))?.translation || '').trim(),
    annotateTitle: async (title) => {
      await initKuromoji();
      return applyReadingOverrides(tokenizeLineWithKuromoji(title))?.map((token) => ({
        text: token.text, reading: /[\u3400-\u9fff]/.test(token.text) ? toHiragana(token.reading || '') : ''
      }));
    },
    lookup: async (selected) => {
      const english = englishLookupQuery(selected);
      if (!english) await initKuromoji();
      const normalized = english || normalizeLookupWord(selected);
      const target = english || readingLookupTarget(normalized, kuromojiTokenizer?.tokenize(normalized) || []);
      const cached = lookupCache.get(target);
      if (cached) return { status: 'hit', entry: cached };
      const outcome = await lookupDictionaryEntry(target);
      if (outcome.entry) lookupCache.set(target, outcome.entry);
      return outcome;
    }
  });
  authState.notice = consumeAuthResultFromUrl();
  applyTheme();
  hydrateLayoutPreferences();
  bindEvents();
  const canRenderWorkspace = await hydrateAuthAndWorkspace();
  if (!canRenderWorkspace) {
    return;
  }
  if (!authState.authenticated && !authState.required) {
    void hydrateVocabFromApi();
  }
  void hydrateTutorState();
}

void init();

function updateReadingPage() {
  readingPageController?.update({
    active: state.activePage === 'reading', language: state.language,
    owner: authState.loading || (authState.required && !authState.authenticated)
      ? null : (authState.authenticated ? authState.user?.id : 'guest')
  });
}
