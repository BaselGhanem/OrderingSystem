// Current names for display, filters and grouping only. Never use for authorization
// or persist these derived labels into orders, audit records or actor fields.
const clean = value => value == null ? '' : String(value).trim();
const nameKey = value => clean(value).normalize('NFC').replace(/\s+/gu, ' ').toLowerCase();
const idOf = row => clean(row?.repId ?? row?.rep_id ?? row?.representativeId);
const storedName = row => clean(row?.repName || row?.representativeName || row?.rep_name);
const putUnique = (map, key, id) => {
  if (!key) return;
  if (!map.has(key)) map.set(key, id);
  else if (map.get(key) !== id) map.set(key, null);
};

// Reporting attribution applies to the entire order history, effective at cutover.
// It does not grant access to an order or change the actor/owner fields on disk.
const cutovers = [
  { from: 'مراد عمر', to: 'محمد ابو لحية', effectiveFrom: '2026-12-21T00:00:00+03:00' },
  { from: 'محمد الفاعوري', to: 'محمد قطيشات', effectiveFrom: '2026-12-21T00:00:00+03:00' }
];
export function currentReportingRepresentative(name, now = Date.now()) {
  const match = cutovers.find(change => nameKey(change.from) === nameKey(name)
    && now >= Date.parse(change.effectiveFrom));
  return match?.to || name;
}

export function createRepresentativeLabels(directory = []) {
  const names = new Map();
  const namesById = new Map();
  for (const entry of directory) {
    const id = clean(entry?.id);
    const name = clean(entry?.name);
    if (!id || !name) continue;
    putUnique(namesById, id, name);
    putUnique(names, nameKey(name), id);
    for (const alias of Array.isArray(entry.historicalNames) ? entry.historicalNames : []) {
      putUnique(names, nameKey(alias), id);
    }
  }
  return Object.freeze({
    nameFor(order, fallback = '') {
      const saved = storedName(order);
      const id = idOf(order);
      // An explicit but unknown ID must not be reassigned using a similar name.
      const currentId = id || names.get(nameKey(saved));
      return currentReportingRepresentative((currentId && namesById.get(currentId)) || saved) || fallback;
    }
  });
}
