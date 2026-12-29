import type {
	EpistemicGrade,
	EventKind,
	MediaCategory,
	ResearchStatus,
	SourceTier
} from '@found/core/schema';
import type { Tier } from '$lib/ui/format';
import {
	DEFAULT_LOCALE,
	SUPPORTED_LOCALES,
	formatKinshipLabel,
	resolveLocale,
	translate,
	type LocaleCode,
	type MessageKey
} from './index';

const STORAGE_KEY = 'found_locale';

function detectBrowserLocale(): LocaleCode {
	if (typeof window === 'undefined') return DEFAULT_LOCALE;
	try {
		const urlLang = new URL(window.location.href).searchParams.get('lang');
		if (urlLang) {
			const resolved = resolveLocale(urlLang);
			window.localStorage.setItem(STORAGE_KEY, resolved);
			return resolved;
		}
		const saved = window.localStorage.getItem(STORAGE_KEY);
		if (saved) return resolveLocale(saved);
	} catch {
		// Ignore storage or URL errors in restricted contexts
	}
	return DEFAULT_LOCALE;
}

class I18nStore {
	locale = $state<LocaleCode>(DEFAULT_LOCALE);
	private initialized = false;

	init(): void {
		if (this.initialized) return;
		this.initialized = true;
		this.locale = detectBrowserLocale();
		if (typeof document !== 'undefined') {
			document.documentElement.lang = this.locale;
		}
	}

	setLocale(next: LocaleCode): void {
		this.locale = next;
		if (typeof document !== 'undefined') {
			document.documentElement.lang = next;
		}
		if (typeof window !== 'undefined') {
			try {
				window.localStorage.setItem(STORAGE_KEY, next);
			} catch {
				// Ignore storage failures in restricted contexts
			}
		}
	}
}

export const i18n = new I18nStore();
export { SUPPORTED_LOCALES, type LocaleCode, type MessageKey };

export function t(key: MessageKey, params?: Record<string, string | number>): string {
	return translate(i18n.locale, key, params);
}

export function tGrade(grade: EpistemicGrade): string {
	return t(`grade.${grade}` as MessageKey);
}

export function tGradeShort(grade: EpistemicGrade): string {
	return t(`gradeShort.${grade}` as MessageKey);
}

export function tGradeNote(grade: EpistemicGrade): string {
	return t(`gradeNote.${grade}` as MessageKey);
}

export function tStatus(status: ResearchStatus): string {
	return t(`status.${status}` as MessageKey);
}

export function tTier(tier: Tier) {
	return {
		numeral: tier === 1 ? 'I' : tier === 2 ? 'II' : tier === 3 ? 'III' : 'IV',
		label: t(`tier.${tier}.label` as MessageKey),
		plural: t(`tier.${tier}.plural` as MessageKey),
		note: t(`tier.${tier}.note` as MessageKey),
		tab: t(`tier.${tier}.tab` as MessageKey)
	};
}

export function tEvent(kind: EventKind): string {
	return t(`event.${kind}` as MessageKey);
}

export function tMedia(category: MediaCategory): string {
	return t(`media.${category}` as MessageKey);
}

export function tSourceTier(tier: SourceTier): string {
	return t(`sourceTier.${tier}` as MessageKey);
}

export function tKinship(englishLabel: string): string {
	return formatKinshipLabel(i18n.locale, englishLabel);
}
