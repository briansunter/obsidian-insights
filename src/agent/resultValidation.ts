import type { Insight, ReviseOps } from '../types';
import { InsightSchema, RevisedInsightsParams } from './schema';

/**
 * Pure model-output normalization and the citation-provenance rule citation-provenance helpers.
 * Extracted from AgentClient so it stays focused on stream/run orchestration.
 * These are re-exported from AgentClient for callers and tests.
 */

export function cleanInsights(raw: unknown[], provenance?: Set<string>): Insight[] {
	const out: Insight[] = [];
	for (const item of raw) {
		// 1. Try full parse as-is.
		let parsed = InsightSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data as unknown as Insight);
			continue;
		}
		if (!(item && typeof item === 'object')) {
			console.warn('[insights] dropped non-object insight');
			continue;
		}
		const obj: Record<string, unknown> = { ...(item as Record<string, unknown>) };

		// 2. Try coercing source (fix stays).
		const coercedSource = coerceSource(obj.source);
		if (coercedSource) {
			const withCoerce = { ...obj, source: coercedSource };
			parsed = InsightSchema.safeParse(withCoerce);
			if (parsed.success) {
				out.push(parsed.data as unknown as Insight);
				continue;
			}
		}

		// 3. Drop fix and retry plain.
		const withoutFix = { ...obj };
		delete withoutFix.fix;
		parsed = InsightSchema.safeParse(withoutFix);
		if (parsed.success) {
			out.push(parsed.data as unknown as Insight);
			continue;
		}

		// 4. Drop fix AND coerce source.
		if (coercedSource) {
			const withoutFixCoerced = { ...withoutFix, source: coercedSource };
			parsed = InsightSchema.safeParse(withoutFixCoerced);
			if (parsed.success) {
				out.push(parsed.data as unknown as Insight);
				continue;
			}
		}

		console.warn('[insights] dropped malformed insight:', parsed.error.issues, item);
	}
	return provenance ? filterVaultNoteProvenance(out, provenance) : out;
}

function coerceSource(src: unknown): unknown {
	if (!src || typeof src !== 'object') return null;
	const o = src as Record<string, unknown>;
	const fromRaw = o.from ?? o.start ?? o.line ?? o.lineFrom;
	const toRaw = o.to ?? o.end ?? o.lineTo ?? fromRaw;
	const from = typeof fromRaw === 'number' ? Math.max(1, Math.floor(fromRaw)) : null;
	const to = typeof toRaw === 'number' ? Math.max(from ?? 1, Math.floor(toRaw)) : from;
	if (from === null || to === null) return null;
	const path = typeof o.path === 'string' ? o.path : null;
	if (path && path.length > 0) {
		return { kind: 'vault-note', path, from, to };
	}
	return { kind: 'current-note', from, to };
}

const UpdateSchema = RevisedInsightsParams.shape.update.unwrap().element;

export function cleanUpdates(raw: unknown[], provenance?: Set<string>): ReviseOps['update'] {
	const out: ReviseOps['update'] = [];
	for (const item of raw) {
		const result = UpdateSchema.safeParse(item);
		if (result.success) {
			const u = result.data;
			// the citation-provenance rule: an update that sets an explicit vault-note source must cite
			// a path observed in a tool result this turn. An update without a source
			// preserves the existing insight's source (handled in commitRevise) and
			// is left through untouched.
			if (
				provenance &&
				u.source?.kind === 'vault-note' &&
				!provenance.has(u.source.path)
			) {
				console.warn(
					'[insights] dropped revise update: vault-note path not returned by a vault tool this turn',
					u.source.path,
				);
				continue;
			}
			out.push(u);
		} else {
			console.warn('[insights] dropped malformed update op:', result.error.issues);
		}
	}
	return out;
}

/**
 * the citation-provenance rule provenance: collect every vault-relative path a successful vault-tool
 * result exposed to the model this turn. Only results with `ok: true` count; a
 * failed result carries no grounded paths.
 *
 * Recognized result shapes (see src/agent/tools/*):
 *   - `path`              read_note, list_backlinks, list_outgoing_links, get_note_metadata
 *   - `hits[].path`       search_vault (local search)
 *   - `notes[].path`      find_notes_by_tag, list_recent_notes
 *   - `backlinks[].path`  list_backlinks
 *   - `links[].target`    list_outgoing_links (may include unresolved links; the
 *                         commit-time TFile existence check is the backstop for those)
 */
export function extractObservedPaths(result: unknown): string[] {
	if (!result || typeof result !== 'object') return [];
	const r = result as Record<string, unknown>;
	// the citation-provenance rule: only a confirmed-success result (`ok === true`) establishes
	// provenance. Missing ok, false, or any other value yields nothing.
	if (r.ok !== true) return [];
	const paths = new Set<string>();
	const add = (p: unknown): void => {
		if (typeof p === 'string' && p.length > 0) paths.add(p);
	};
	add(r.path);
	if (Array.isArray(r.hits)) {
		for (const h of r.hits) {
			if (h && typeof h === 'object') add((h as Record<string, unknown>).path);
		}
	}
	if (Array.isArray(r.notes)) {
		for (const n of r.notes) {
			if (n && typeof n === 'object') add((n as Record<string, unknown>).path);
		}
	}
	if (Array.isArray(r.backlinks)) {
		for (const b of r.backlinks) {
			if (b && typeof b === 'object') add((b as Record<string, unknown>).path);
		}
	}
	if (Array.isArray(r.links)) {
		for (const l of r.links) {
			if (l && typeof l === 'object') add((l as Record<string, unknown>).target);
		}
	}
	return [...paths];
}

/**
 * Drop vault-note insights whose path was not observed in a tool result this turn
 * (the citation-provenance rule). current-note insights are never affected.
 */
function filterVaultNoteProvenance(insights: Insight[], provenance: Set<string>): Insight[] {
	const out: Insight[] = [];
	for (const ins of insights) {
		if (ins.source.kind === 'vault-note' && !provenance.has(ins.source.path)) {
			console.warn(
				'[insights] dropped vault-note insight: path not returned by a vault tool this turn',
				ins.source.path,
			);
			continue;
		}
		out.push(ins);
	}
	return out;
}
