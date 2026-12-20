import { RE2JS } from "re2js";
import type { CustomFormat, CustomFormatSpec } from "../../entities/customFormat.entity.js";
import type { QualityProfile } from "../../entities/qualityProfile.entity.js";
import type { ReleaseProfile } from "../../entities/releaseProfile.entity.js";
import type { ReleaseCandidate } from "../indexers/types.js";
import { parseReleaseTitle, type ParsedRelease } from "../parser/releaseParser.js";

export interface ScoredRelease {
	candidate: ReleaseCandidate;
	parsed: ParsedRelease;
	allowed: boolean;
	qualityRank: number;
	customFormatScore: number;
	matchedFormats: string[];
	rejections: string[];
}

function safeRegexTest(pattern: string, input: string): boolean {
	try {
		const re = RE2JS.compile(pattern, RE2JS.CASE_INSENSITIVE);
		return re.matcher(input).find();
	} catch {
		return false;
	}
}

function matchesSpec(spec: CustomFormatSpec, parsed: ParsedRelease, candidate: ReleaseCandidate): boolean {
	const value = String(spec.fields.value ?? "");
	let matched = false;

	switch (spec.implementation) {
		case "ReleaseTitleSpecification":
			matched = safeRegexTest(value, candidate.title);
			break;
		case "ReleaseGroupSpecification":
			matched = parsed.releaseGroup ? safeRegexTest(value, parsed.releaseGroup) : false;
			break;
		case "SourceSpecification":
			matched = parsed.source ? parsed.source.toLowerCase() === value.toLowerCase() : false;
			break;
		case "ResolutionSpecification":
			matched = parsed.resolution ? parsed.resolution.toLowerCase() === value.toLowerCase() : false;
			break;
		case "EditionSpecification":
			matched = parsed.edition ? safeRegexTest(value, parsed.edition) : false;
			break;
		case "AudioCodecSpecification":
			matched = parsed.audioCodec ? safeRegexTest(value, parsed.audioCodec) : false;
			break;
		case "IndexerFlagSpecification":
			matched = candidate.flags.some((f) => f.toLowerCase() === value.toLowerCase());
			break;
		case "SizeSpecification": {
			const minBytes = Number(spec.fields.min ?? 0) * 1024 ** 3;
			const maxBytes = Number(spec.fields.max ?? Number.POSITIVE_INFINITY) * 1024 ** 3;
			matched = candidate.sizeBytes >= minBytes && candidate.sizeBytes <= maxBytes;
			break;
		}
		default:
			matched = safeRegexTest(value, candidate.title);
	}

	return spec.negate ? !matched : matched;
}

export function matchesCustomFormat(cf: CustomFormat, parsed: ParsedRelease, candidate: ReleaseCandidate): boolean {
	if (!cf.specifications || cf.specifications.length === 0) return false;

	const requiredSpecs = cf.specifications.filter((s) => s.required);
	const optionalSpecs = cf.specifications.filter((s) => !s.required);

	for (const spec of requiredSpecs) {
		if (!matchesSpec(spec, parsed, candidate)) return false;
	}
	if (optionalSpecs.length > 0) {
		return optionalSpecs.some((spec) => matchesSpec(spec, parsed, candidate));
	}
	return requiredSpecs.length > 0;
}

export function qualityOrderIndex(profile: QualityProfile, quality: string): number {
	const item = profile.items.find((i) => i.quality.toLowerCase() === quality.toLowerCase());
	if (!item || !item.allowed) return -1;
	return item.order;
}

export function scoreRelease(
	candidate: ReleaseCandidate,
	profile: QualityProfile,
	customFormats: CustomFormat[],
	releaseProfiles: ReleaseProfile[] = [],
): ScoredRelease {
	const parsed = parseReleaseTitle(candidate.title, profile.mediaType);
	const rejections: string[] = [];

	const qualityRank = qualityOrderIndex(profile, parsed.quality);
	if (qualityRank < 0) {
		rejections.push(`Quality '${parsed.quality}' is not allowed in profile '${profile.name}'`);
	}

	let customFormatScore = 0;
	const matchedFormats: string[] = [];
	for (const cf of customFormats) {
		if (cf.mediaType !== profile.mediaType) continue;
		if (matchesCustomFormat(cf, parsed, candidate)) {
			matchedFormats.push(cf.name);
			customFormatScore += profile.formatScores[cf.id] ?? profile.formatScores[cf.name] ?? 0;
		}
	}

	if (customFormatScore < profile.minFormatScore) {
		rejections.push(`Custom format score ${customFormatScore} is below minimum ${profile.minFormatScore}`);
	}

	const sizeMb = (candidate.sizeBytes || 0) / (1024 * 1024);
	for (const rp of releaseProfiles) {
		if (!rp.enabled || rp.mediaType !== profile.mediaType) continue;
		for (const req of rp.requiredTerms ?? []) {
			if (req && !safeRegexTest(req, candidate.title)) {
				rejections.push(`Missing required term '${req}' (${rp.name})`);
			}
		}
		for (const ign of rp.ignoredTerms ?? []) {
			if (ign && safeRegexTest(ign, candidate.title)) {
				rejections.push(`Contains ignored term '${ign}' (${rp.name})`);
			}
		}
		if (rp.minSizeMb != null && rp.minSizeMb > 0 && sizeMb > 0 && sizeMb < rp.minSizeMb) {
			rejections.push(`Size ${Math.round(sizeMb)} MB is below minimum ${rp.minSizeMb} MB (${rp.name})`);
		}
		if (rp.maxSizeMb != null && rp.maxSizeMb > 0 && sizeMb > rp.maxSizeMb) {
			rejections.push(`Size ${Math.round(sizeMb)} MB exceeds maximum ${rp.maxSizeMb} MB (${rp.name})`);
		}
		for (const pref of rp.preferredTerms ?? []) {
			if (pref.term && safeRegexTest(pref.term, candidate.title)) {
				customFormatScore += pref.score || 0;
			}
		}
	}

	return {
		candidate,
		parsed,
		allowed: rejections.length === 0,
		qualityRank,
		customFormatScore,
		matchedFormats,
		rejections,
	};
}

export function rankScoredReleases(scored: ScoredRelease[]): ScoredRelease[] {
	return [...scored].sort((a, b) => {
		if (a.allowed !== b.allowed) return a.allowed ? -1 : 1;
		// Lower order index in QualityProfile.items means higher priority (order 1 is best)
		if (a.qualityRank !== b.qualityRank) return a.qualityRank - b.qualityRank;
		if (a.customFormatScore !== b.customFormatScore) return b.customFormatScore - a.customFormatScore;
		if (a.candidate.seeders !== b.candidate.seeders) return b.candidate.seeders - a.candidate.seeders;
		return b.candidate.sizeBytes - a.candidate.sizeBytes;
	});
}

export function isUpgradeCandidate(
	currentQuality: string | null,
	currentFormatScore: number,
	candidate: ScoredRelease,
	profile: QualityProfile,
): boolean {
	if (!profile.upgradeAllowed || !candidate.allowed) return false;
	if (!currentQuality) return true;

	const currentRank = qualityOrderIndex(profile, currentQuality);
	const cutoffRank = qualityOrderIndex(profile, profile.cutoffQuality);

	// Already at or above quality cutoff and format score cutoff
	if (currentRank !== -1 && cutoffRank !== -1 && currentRank <= cutoffRank && currentFormatScore >= profile.cutoffFormatScore) {
		return false;
	}

	if (currentRank === -1 || candidate.qualityRank < currentRank) {
		return true;
	}
	if (candidate.qualityRank === currentRank && candidate.customFormatScore > currentFormatScore) {
		return true;
	}
	return false;
}
