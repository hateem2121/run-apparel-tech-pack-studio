import crypto from 'node:crypto';
import { z } from 'zod';
import {
  type PortalLanguageCode,
  protectTranslationTokens,
  restoreTranslationTokens,
} from '../domain/factoryTranslation';
import type { ActorIdentity } from '../services/contracts';
import type { ID1CompatibleSqlDriver } from './cloudStorageAbstraction';
import { AuthRateLimiter } from './securityService';

const FactoryCommentTranslationRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Comment text is required for translation.')
    .max(2000, 'Translation text must be 2000 characters or fewer.'),
  targetLanguage: z.enum(['en', 'zh', 'vi', 'tr', 'ur', 'es']),
  projectId: z.string().trim().min(1).max(120).optional(),
});

interface FactoryCommentTranslationResponse {
  available: boolean;
  reason: 'unconfigured' | 'provider_error' | null;
  translatedText: string | null;
  targetLanguage: PortalLanguageCode;
  detectedSourceLanguage: string | null;
  cached: boolean;
  provider: string;
}

interface TranslationProviderResult {
  translatedText: string;
  detectedSourceLanguage?: string | null;
}

export interface FactoryCommentTranslationProvider {
  readonly name: string;
  readonly isConfigured: boolean;
  translate(params: {
    text: string;
    targetLanguage: PortalLanguageCode;
    signal?: AbortSignal;
  }): Promise<TranslationProviderResult>;
}

const DEEPL_TARGET_MAP: Record<PortalLanguageCode, string> = {
  en: 'EN',
  zh: 'ZH',
  vi: 'VI',
  tr: 'TR',
  ur: 'UR',
  es: 'ES',
};

class UnconfiguredTranslationProvider implements FactoryCommentTranslationProvider {
  public readonly name = 'unconfigured';
  public readonly isConfigured = false;

  async translate(): Promise<TranslationProviderResult> {
    throw new Error('Machine translation provider is not configured.');
  }
}

class HttpTranslationProvider implements FactoryCommentTranslationProvider {
  public readonly isConfigured = true;

  constructor(
    public readonly name: string,
    private readonly mode: 'generic' | 'deepl' | 'google' | 'libretranslate',
    private readonly endpointUrl: string,
    private readonly apiKey: string | null,
    private readonly timeoutMs = 10_000,
  ) {}

  async translate(params: {
    text: string;
    targetLanguage: PortalLanguageCode;
    signal?: AbortSignal;
  }): Promise<TranslationProviderResult> {
    const signal = params.signal ?? AbortSignal.timeout(this.timeoutMs);
    if (this.mode === 'deepl') {
      const res = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { Authorization: `DeepL-Auth-Key ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          text: [params.text],
          target_lang: DEEPL_TARGET_MAP[params.targetLanguage],
        }),
        signal,
      });
      if (!res.ok) throw new Error(`DeepL translation failed (${res.status})`);
      const data = (await res.json()) as {
        translations?: Array<{ text?: string; detected_source_language?: string }>;
      };
      const first = data.translations?.[0];
      if (!first?.text) throw new Error('DeepL response missing translated text.');
      return {
        translatedText: first.text,
        detectedSourceLanguage: first.detected_source_language?.toLowerCase() ?? null,
      };
    }

    if (this.mode === 'google') {
      const url = new URL(this.endpointUrl);
      if (this.apiKey && !url.searchParams.has('key')) {
        url.searchParams.set('key', this.apiKey);
      }
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          q: params.text,
          target: params.targetLanguage,
          format: 'text',
        }),
        signal,
      });
      if (!res.ok) throw new Error(`Google translation failed (${res.status})`);
      const data = (await res.json()) as {
        data?: { translations?: Array<{ translatedText?: string; detectedSourceLanguage?: string }> };
      };
      const first = data.data?.translations?.[0];
      if (!first?.translatedText) throw new Error('Google Translate response missing translated text.');
      return {
        translatedText: first.translatedText,
        detectedSourceLanguage: first.detectedSourceLanguage?.toLowerCase() ?? null,
      };
    }

    if (this.mode === 'libretranslate') {
      const res = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          q: params.text,
          source: 'auto',
          target: params.targetLanguage,
          format: 'text',
          ...(this.apiKey ? { api_key: this.apiKey } : {}),
        }),
        signal,
      });
      if (!res.ok) throw new Error(`LibreTranslate failed (${res.status})`);
      const data = (await res.json()) as {
        translatedText?: string;
        detectedLanguage?: { language?: string };
      };
      if (!data.translatedText) throw new Error('LibreTranslate response missing translated text.');
      return {
        translatedText: data.translatedText,
        detectedSourceLanguage: data.detectedLanguage?.language?.toLowerCase() ?? null,
      };
    }

    // Generic JSON webhook contract: POST { text, targetLanguage } -> { translatedText, detectedSourceLanguage? }
    const res = await fetch(this.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        text: params.text,
        targetLanguage: params.targetLanguage,
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Translation provider failed (${res.status})`);
    const data = (await res.json()) as { translatedText?: string; detectedSourceLanguage?: string };
    if (!data.translatedText) throw new Error('Translation provider response missing translatedText.');
    return {
      translatedText: data.translatedText,
      detectedSourceLanguage: data.detectedSourceLanguage?.toLowerCase() ?? null,
    };
  }
}

function createTranslationProviderFromEnv(env: NodeJS.ProcessEnv = process.env): FactoryCommentTranslationProvider {
  const providerKind = (env.TRANSLATION_PROVIDER ?? '').trim().toLowerCase();
  const apiUrl = (env.TRANSLATION_API_URL ?? '').trim();
  const apiKey = (env.TRANSLATION_API_KEY ?? '').trim() || null;

  if (providerKind === 'deepl' || (!providerKind && env.DEEPL_API_KEY)) {
    const key = apiKey ?? (env.DEEPL_API_KEY ?? '').trim();
    if (key) {
      const defaultUrl = key.endsWith(':fx')
        ? 'https://api-free.deepl.com/v2/translate'
        : 'https://api.deepl.com/v2/translate';
      return new HttpTranslationProvider('deepl', 'deepl', apiUrl || defaultUrl, key);
    }
  }

  if (providerKind === 'google' || (!providerKind && env.GOOGLE_TRANSLATE_API_KEY)) {
    const key = apiKey ?? (env.GOOGLE_TRANSLATE_API_KEY ?? '').trim();
    if (key) {
      return new HttpTranslationProvider(
        'google',
        'google',
        apiUrl || 'https://translation.googleapis.com/language/translate/v2',
        key,
      );
    }
  }

  if (providerKind === 'libretranslate' || (!providerKind && env.LIBRETRANSLATE_URL)) {
    const url = apiUrl || (env.LIBRETRANSLATE_URL ?? '').trim();
    if (url) {
      return new HttpTranslationProvider('libretranslate', 'libretranslate', url, apiKey);
    }
  }

  if (apiUrl) {
    return new HttpTranslationProvider(providerKind || 'http', 'generic', apiUrl, apiKey);
  }

  return new UnconfiguredTranslationProvider();
}

export class FactoryTranslationService {
  private readonly rateLimiter: AuthRateLimiter;
  private readonly provider: FactoryCommentTranslationProvider;

  constructor(
    private readonly driver: ID1CompatibleSqlDriver,
    options?: {
      provider?: FactoryCommentTranslationProvider;
      env?: NodeJS.ProcessEnv;
      maxRequestsPerMinutePerWorkspace?: number;
    },
  ) {
    this.provider = options?.provider ?? createTranslationProviderFromEnv(options?.env ?? process.env);
    const maxRequests = options?.maxRequestsPerMinutePerWorkspace ?? 60;
    this.rateLimiter = new AuthRateLimiter(
      maxRequests,
      60_000,
      10_000,
      (retrySeconds, limit) =>
        `Translation rate limit exceeded (${limit} requests/min per workspace). Please wait ${retrySeconds}s and try again.`,
    );
  }

  async translateFactoryComment(actor: ActorIdentity, rawInput: unknown): Promise<FactoryCommentTranslationResponse> {
    const input = FactoryCommentTranslationRequestSchema.parse(rawInput ?? {});
    const workspaceKey = `translate:${actor.organizationId || actor.userId}`;
    this.rateLimiter.checkAndRecordAttempt(workspaceKey);

    const sourceHash = crypto.createHash('sha256').update(input.text, 'utf8').digest('hex');

    // 1. Check SQLite cache keyed by (source_text_sha256, target_language)
    const cachedRow = await this.driver
      .prepare(
        `SELECT detected_source_language, translated_text, provider_name
         FROM factory_comment_translations
         WHERE source_text_sha256 = ? AND target_language = ?`,
      )
      .bind(sourceHash, input.targetLanguage)
      .first<{
        detected_source_language: string;
        translated_text: string;
        provider_name: string;
      }>();

    if (cachedRow) {
      return {
        available: true,
        reason: null,
        translatedText: cachedRow.translated_text,
        targetLanguage: input.targetLanguage,
        detectedSourceLanguage:
          cachedRow.detected_source_language && cachedRow.detected_source_language !== 'unknown'
            ? cachedRow.detected_source_language
            : null,
        cached: true,
        provider: cachedRow.provider_name,
      };
    }

    // 2. If provider is not configured, return graceful unavailable notice without mutating or prefixing text
    if (!this.provider.isConfigured) {
      return {
        available: false,
        reason: 'unconfigured',
        translatedText: null,
        targetLanguage: input.targetLanguage,
        detectedSourceLanguage: null,
        cached: false,
        provider: this.provider.name,
      };
    }

    // 3. Protect @mentions, POM-* codes, and numeric measurement tokens before provider call
    const { protectedText, tokens } = protectTranslationTokens(input.text);

    try {
      const result = await this.provider.translate({
        text: protectedText,
        targetLanguage: input.targetLanguage,
      });
      const restored = restoreTranslationTokens(result.translatedText, tokens).trim();
      if (!restored) {
        return {
          available: false,
          reason: 'provider_error',
          translatedText: null,
          targetLanguage: input.targetLanguage,
          detectedSourceLanguage: null,
          cached: false,
          provider: this.provider.name,
        };
      }

      const detectedSource = result.detectedSourceLanguage?.trim().toLowerCase() || 'unknown';
      const nowIso = new Date().toISOString();

      await this.driver
        .prepare(
          `INSERT OR REPLACE INTO factory_comment_translations (
            source_text_sha256, target_language, detected_source_language,
            translated_text, provider_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(sourceHash, input.targetLanguage, detectedSource, restored, this.provider.name, nowIso)
        .run();

      return {
        available: true,
        reason: null,
        translatedText: restored,
        targetLanguage: input.targetLanguage,
        detectedSourceLanguage: detectedSource !== 'unknown' ? detectedSource : null,
        cached: false,
        provider: this.provider.name,
      };
    } catch {
      return {
        available: false,
        reason: 'provider_error',
        translatedText: null,
        targetLanguage: input.targetLanguage,
        detectedSourceLanguage: null,
        cached: false,
        provider: this.provider.name,
      };
    }
  }
}
