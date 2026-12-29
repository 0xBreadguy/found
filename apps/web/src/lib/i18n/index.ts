import en from './locales/en.json';
import de from './locales/de.json';

export type MessageKey = keyof typeof en;
export type LocaleDictionary = Record<MessageKey, string>;

export interface LocaleMeta {
	code: LocaleCode;
	label: string;
	nativeLabel: string;
}

export type LocaleCode = 'en' | 'de';

export const DEFAULT_LOCALE: LocaleCode = 'en';

export const SUPPORTED_LOCALES: readonly LocaleMeta[] = [
	{ code: 'en', label: 'English', nativeLabel: 'English' },
	{ code: 'de', label: 'German', nativeLabel: 'Deutsch' }
] as const;

export const LOCALES: Record<LocaleCode, Partial<LocaleDictionary>> = {
	en,
	de
};

const SUPPORTED_SET = new Set<string>(SUPPORTED_LOCALES.map((l) => l.code));

/**
 * Resolves a locale code from a URL `?lang=` parameter, `Accept-Language` header,
 * or browser locale string, always falling back to `DEFAULT_LOCALE` (`'en'`).
 */
export function resolveLocale(candidate?: string | null): LocaleCode {
	if (!candidate) return DEFAULT_LOCALE;
	const parts = candidate.split(',');
	for (const part of parts) {
		const tag = part.split(';')[0]?.trim().toLowerCase();
		if (!tag) continue;
		const primary = tag.split(/[-_]/)[0];
		if (primary && SUPPORTED_SET.has(primary)) {
			return primary as LocaleCode;
		}
	}
	return DEFAULT_LOCALE;
}

/**
 * Translates a typed message key for `locale`, automatically falling back to
 * English (`en.json`) when a key is absent in a partial locale, and interpolates
 * `{param}` placeholders.
 */
export function translate(
	locale: LocaleCode,
	key: MessageKey,
	params?: Record<string, string | number>,
	dictionaries: Record<LocaleCode, Partial<LocaleDictionary>> = LOCALES
): string {
	const raw = dictionaries[locale]?.[key] ?? en[key] ?? key;
	if (!params) return raw;
	return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
	);
}

/** Extracts sorted unique `{placeholder}` names from a message template. */
export function extractPlaceholders(template: string): string[] {
	const names = new Set<string>();
	for (const match of template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
		if (match[1]) names.add(match[1]);
	}
	return [...names].sort();
}

const DIRECT_KIN_MAP: Record<string, MessageKey> = {
	Self: 'kin.self',
	Father: 'kin.father',
	Mother: 'kin.mother',
	Parent: 'kin.parent',
	Son: 'kin.son',
	Daughter: 'kin.daughter',
	Child: 'kin.child',
	Brother: 'kin.brother',
	Sister: 'kin.sister',
	Sibling: 'kin.sibling',
	Husband: 'kin.husband',
	Wife: 'kin.wife',
	Spouse: 'kin.spouse',
	Partner: 'kin.partner',
	Grandfather: 'kin.grandfather',
	Grandmother: 'kin.grandmother',
	Grandparent: 'kin.grandparent',
	'Great-Grandfather': 'kin.greatGrandfather',
	'Great-Grandmother': 'kin.greatGrandmother',
	'Great-Grandparent': 'kin.greatGrandparent',
	Grandson: 'kin.grandson',
	Granddaughter: 'kin.granddaughter',
	Grandchild: 'kin.grandchild',
	'Great-Grandson': 'kin.greatGrandson',
	'Great-Granddaughter': 'kin.greatGranddaughter',
	'Great-Grandchild': 'kin.greatGrandchild',
	Uncle: 'kin.uncle',
	Aunt: 'kin.aunt',
	"Parent's Sibling": 'kin.parentsSibling',
	'Great-Uncle': 'kin.greatUncle',
	'Great-Aunt': 'kin.greatAunt',
	Nephew: 'kin.nephew',
	Niece: 'kin.niece',
	Nibling: 'kin.nibling',
	'Father-in-law': 'kin.fatherInLaw',
	'Mother-in-law': 'kin.motherInLaw',
	'Brother-in-law': 'kin.brotherInLaw',
	'Sister-in-law': 'kin.sisterInLaw',
	'Son-in-law': 'kin.sonInLaw',
	'Daughter-in-law': 'kin.daughterInLaw',
	'No recorded connection': 'kin.noConnection',
	'No path found': 'kin.noPath'
};

const GREAT_ROLE_MAP: Record<string, MessageKey> = {
	grandfather: 'kin.grandfather',
	grandmother: 'kin.grandmother',
	grandparent: 'kin.grandparent',
	grandson: 'kin.grandson',
	granddaughter: 'kin.granddaughter',
	grandchild: 'kin.grandchild',
	uncle: 'kin.greatUncle',
	aunt: 'kin.greatAunt',
	nephew: 'kin.nephew',
	niece: 'kin.niece',
	nibling: 'kin.nibling'
};

/**
 * Localizes English kinship strings produced by `findRelationshipPath` while
 * keeping English output verbatim when `locale === 'en'`.
 */
export function formatKinshipLabel(locale: LocaleCode, englishLabel: string): string {
	if (locale === 'en') return englishLabel;
	const raw = englishLabel.trim();
	if (!raw) return raw;

	const spouseOf = raw.match(/^Spouse of (.+)$/i);
	if (spouseOf?.[1]) {
		return translate(locale, 'kin.spouseOf', { role: formatKinshipLabel(locale, spouseOf[1]) });
	}

	let side: 'paternal' | 'maternal' | null = null;
	let rest = raw;
	if (rest.startsWith('Paternal ')) {
		side = 'paternal';
		rest = rest.slice('Paternal '.length);
	} else if (rest.startsWith('Maternal ')) {
		side = 'maternal';
		rest = rest.slice('Maternal '.length);
	}

	const wrapSide = (role: string) =>
		side ? translate(locale, side === 'paternal' ? 'kin.paternal' : 'kin.maternal', { role }) : role;

	const directKey = DIRECT_KIN_MAP[rest];
	if (directKey) return wrapSide(translate(locale, directKey));

	if (rest.startsWith('Adoptive ')) {
		const inner = formatKinshipLabel(locale, rest.slice('Adoptive '.length));
		return wrapSide(translate(locale, 'kin.adoptive', { role: inner }));
	}
	if (rest.startsWith('Step-')) {
		const inner = formatKinshipLabel(locale, rest.slice('Step-'.length));
		return wrapSide(translate(locale, 'kin.step', { role: inner }));
	}

	const nthGreat = rest.match(
		/^(\d+)(?:st|nd|rd|th) Great-(Grandfather|Grandmother|Grandparent|Grandson|Granddaughter|Grandchild|Uncle|Aunt|Nephew|Niece|Nibling)$/i
	);
	if (nthGreat?.[1] && nthGreat[2]) {
		const baseKey = GREAT_ROLE_MAP[nthGreat[2].toLowerCase()];
		if (baseKey) {
			const role = translate(locale, 'kin.nthGreat', {
				n: nthGreat[1],
				role: translate(locale, baseKey)
			});
			return wrapSide(role);
		}
	}

	if (/cousin/i.test(rest)) {
		return wrapSide(translate(locale, 'kin.cousin'));
	}

	return wrapSide(rest);
}
