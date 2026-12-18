/**
 * The date the commercial plan was received, suggested from the latest MRP load when an SC or a PO is created
 * (docs/superpowers/specs/2026-12-18-mrp-plan-load-design.md). The API answers one entry per number asked and
 * found; the SC wins and its POs come next, as in the historical load. Pure functions: no screen text here.
 */
/** `ambiguous`: the SC has more than one date because its POs differ; the PO's own date is the right one. */
export type MrpPlanDate = { source: "SC" | "PO"; number: string; receivedDate: string; ambiguous?: boolean };
export type MrpPlanLoad = { id: string; fileName: string; loadedAt: string };
export type MrpPlanLookup = { load: MrpPlanLoad | null; dates: MrpPlanDate[] };
export type MrpPlanSuggestion = { receivedDate: string; fileName: string; source: "SC" | "PO" };

const maxNumbersPerQuery = 200; // the API refuses more

/** Same comparison as the API: no spaces, upper case, no zeros on the left. */
export const mrpNumberKey = (value: string): string => value.trim().toLocaleUpperCase("en-US").replace(/^0+/u, "");

function uniqueNumbers(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return values.map(value => value.trim()).filter(value => {
    const key = mrpNumberKey(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Query strings (`?sc=…&po=…`) for the lookup route, in parts of at most 200 numbers. */
export function mrpPlanQueries(scNumbers: readonly string[], poNumbers: readonly string[]): string[] {
  const entries = [...uniqueNumbers(scNumbers).map(number => ["sc", number] as const),
    ...uniqueNumbers(poNumbers).map(number => ["po", number] as const)];
  const queries: string[] = [];
  for (let start = 0; start < entries.length; start += maxNumbersPerQuery) {
    queries.push(`?${entries.slice(start, start + maxNumbersPerQuery)
      .map(([name, number]) => `${name}=${encodeURIComponent(number)}`).join("&")}`);
  }
  return queries;
}

export function mergeMrpPlanLookups(lookups: readonly MrpPlanLookup[]): MrpPlanLookup {
  return { load: lookups.find(lookup => lookup.load)?.load ?? null, dates: lookups.flatMap(lookup => lookup.dates) };
}

/**
 * The suggested date of an SC, or, when the SC is not in the load, of the first of its POs that is. An SC with two dates
 * (SC 019725, two POs) yields to the date of its own PO and keeps its own answer only when no PO is found.
 */
export function mrpPlanDateFor(lookup: MrpPlanLookup | null, scNumber: string, poNumbers: readonly string[] = []):
  MrpPlanSuggestion | null {
  if (!lookup?.load) return null;
  const fileName = lookup.load.fileName;
  const find = (source: "SC" | "PO", number: string) => number.trim()
    ? lookup.dates.find(date => date.source === source && mrpNumberKey(date.number) === mrpNumberKey(number)) : undefined;
  const sc = find("SC", scNumber);
  if (sc && !sc.ambiguous) return { receivedDate: sc.receivedDate, fileName, source: "SC" };
  for (const number of poNumbers) {
    const po = find("PO", number);
    if (po) return { receivedDate: po.receivedDate, fileName, source: "PO" };
  }
  return sc ? { receivedDate: sc.receivedDate, fileName, source: "SC" } : null;
}

/** A suggestion fills only an empty field: what the analyst typed stays. `suggestedFrom` is the file the date came from. */
export function applyMrpSuggestion(current: string, suggestion: MrpPlanSuggestion | null): { value: string; suggestedFrom: string | null } {
  if (current || !suggestion) return { value: current, suggestedFrom: null };
  return { value: suggestion.receivedDate, suggestedFrom: suggestion.fileName };
}

/**
 * The lookup through the caller's fetch (the screens pass `apiFetch`). Any failure — no load, no permission, offline, a
 * route not published yet — answers null: the suggestion is a help and never blocks creating an SC or a PO.
 */
export async function loadMrpPlanLookup(fetcher: (path: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>,
  scNumbers: readonly string[], poNumbers: readonly string[]): Promise<MrpPlanLookup | null> {
  const queries = mrpPlanQueries(scNumbers, poNumbers);
  if (queries.length === 0) return null;
  try {
    const answers: MrpPlanLookup[] = [];
    for (const query of queries) {
      const response = await fetcher(`/api/v1/reference-loads/mrp-plan${query}`);
      if (!response.ok) return null;
      answers.push(await response.json() as MrpPlanLookup);
    }
    return mergeMrpPlanLookups(answers);
  } catch { return null; }
}

/** One suggestion per SC of the Protheus listing: by the SC, then by the POs the listing names for it. */
export function mrpSuggestionsForImport(requests: readonly { scNumber: string; poNumbers: readonly string[] }[],
  lookup: MrpPlanLookup | null): Map<string, MrpPlanSuggestion> {
  const suggestions = new Map<string, MrpPlanSuggestion>();
  for (const request of requests) {
    const suggestion = mrpPlanDateFor(lookup, request.scNumber, request.poNumbers);
    if (suggestion) suggestions.set(request.scNumber, suggestion);
  }
  return suggestions;
}
