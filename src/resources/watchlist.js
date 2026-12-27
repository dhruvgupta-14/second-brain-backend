import { z } from 'zod';
import { combine, textFilter } from '../lib/filters.js';
import { WATCH_STATUSES, WATCH_TYPES, WatchEntry } from '../models/watch.js';
import { serverToday } from '../utils/dates.js';
import { day, idParams, nameField, partialNonEmpty, searchText, shortText } from '../validators/common.js';
import { Errors } from '../utils/errors.js';
import { sendOk } from '../utils/response.js';
import { validate } from '../middleware/validate.js';
import { Router } from 'express';

const poster = z.string().regex(/^\/[\w-]{1,128}\.(jpg|png|webp)$/i).nullish();
export const metadata = z.object({
  id: z.int().positive(), kind: z.enum(['tv', 'movie']), poster, seasonPoster: poster,
  seasonYear: z.int().min(1800).max(9999).nullish(),
  year: z.int().min(1800).max(9999).nullish(), language: shortText(16).nullish(),
  genres: z.array(shortText(80)).max(30).optional(), overview: shortText(4000).nullish(),
  score: z.number().min(0).max(10).nullish(), seasons: z.int().nonnegative().nullish(),
});

const fields = {
  title: nameField('title', 240),
  type: z.enum(WATCH_TYPES).optional(),
  status: z.enum(WATCH_STATUSES).optional(),
  watchedOn: day.nullish(),
  startedOn: day.nullish(),
  progressOn: day.optional(),
  season: z.int().min(0).max(9999).nullish(),
  episodes: z.int().min(1).max(100000).nullish(),
  progress: z.int().min(0).max(100000).optional(),
  runtime: z.int().min(1).max(10080).nullish(),
  tmdb: metadata.nullish(),
  platform: shortText(80).nullish(),
  favorite: z.boolean().optional(),
  review: shortText(4000).nullish(),
  rewatch: z.boolean().optional(),
  cover: z.string().max(160000).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/)
    .refine((s) => Buffer.from(s, 'base64').subarray(-2).toString('hex') === 'ffd9', 'Invalid JPEG.').nullish(),
  rating: z.number().int().min(1).max(5).nullish(),
  notes: shortText(10_000).nullish(),
};

// Increasing progress adds only the new episodes. Corrections undo latest logs first.
function episodeHistory(log, progress, date) {
  const rows = (log ?? []).map(({ date, count }) => ({ date, count }));
  let delta = progress - rows.reduce((sum, row) => sum + row.count, 0);
  if (delta > 0) {
    if (rows.at(-1)?.date === date) rows.at(-1).count += delta;
    else rows.push({ date, count: delta });
  }
  while (delta < 0 && rows.length) {
    const row = rows.at(-1);
    const removed = Math.min(-delta, row.count);
    row.count -= removed;
    delta += removed;
    if (!row.count) rows.pop();
  }
  return rows;
}

export function normalizeWatchEntry(patch, existing) {
  const { progressOn, ...out } = patch;
  if (Object.hasOwn(out, 'cover')) out.hasCover = Boolean(out.cover);
  const item = { status: 'WATCHLIST', ...existing, ...out };
  const series = item.type === 'SERIES';
  const watched = item.status === 'WATCHED';
  if (watched) out.watchedOn = item.watchedOn ?? progressOn ?? serverToday();
  else {
    out.watchedOn = null;
    out.rating = null;
  }
  if (item.status === 'WATCHLIST') out.startedOn = null;
  if (watched && item.startedOn && item.startedOn > out.watchedOn)
    throw Errors.validation({ startedOn: ['Start date must be on or before completion.'] });
  if (!series) {
    out.season = out.episodes = null;
    if (item.tmdb?.seasonPoster || item.tmdb?.seasonYear)
      out.tmdb = { ...item.tmdb, seasonPoster:null, seasonYear:null };
  }
  out.progress = !series || item.status === 'WATCHLIST' ? 0 :
    watched && item.episodes ? item.episodes : item.progress ?? 0;
  if (item.episodes && out.progress > item.episodes)
    throw Errors.validation({ progress: ['Progress cannot exceed the episode count.'] });
  const loggedOn = watched ? out.watchedOn : progressOn ?? serverToday();
  out.episodeLog = episodeHistory(existing?.episodeLog, out.progress, loggedOn);
  // Moving a completion date also moves the episodes credited on that date.
  if (watched && existing?.watchedOn && existing.watchedOn !== out.watchedOn) {
    for (const row of out.episodeLog) if (row.date === existing.watchedOn) row.date = out.watchedOn;
  }
  if (out.episodeLog.some((row) => (item.startedOn && row.date < item.startedOn) || (watched && row.date > out.watchedOn)))
    throw Errors.validation({ progress: ['Episode dates must fall between start and completion.'] });
  return out;
}

// Keep manual entries discoverable after linking a show. Distinct TMDB IDs can share a title.
function sameTitle(item) {
  const type = item.type ?? 'MOVIE';
  if (!item.tmdb) return { type, title:item.title };
  return { type, $or:[
    { 'tmdb.id':item.tmdb.id, 'tmdb.kind':item.tmdb.kind },
    { 'tmdb.id':null, title:item.title },
  ] };
}

async function prepare(patch, existing) {
  const out = normalizeWatchEntry(patch, existing);
  const item = { ...existing, ...out };
  const identityChanged = !existing || ['title', 'type', 'season'].some((key) =>
    (item[key] ?? null) !== (existing[key] ?? null)) || item.tmdb?.id !== existing.tmdb?.id;
  if (identityChanged || (existing.status === 'WATCHED' && item.status !== 'WATCHED')) {
    const matches = await WatchEntry.find({ ...sameTitle(item), season: item.season ?? null })
      .collation({ locale: 'en', strength: 2 }).select('status').lean();
    if (matches.some((m) => String(m._id) !== existing?.id && (!item.rewatch || m.status !== 'WATCHED')))
      throw Errors.conflict('WATCH_DUPLICATE', 'Already saved. Open the existing entry or use Rewatch on a completed title.');
  }
  return out;
}

export const watchResource = {
  name: 'Watchlist item',
  decorate: (docs) => docs.map(({ cover, ...doc }) => doc),
  model: WatchEntry,
  createSchema: z.object(fields),
  updateSchema: partialNonEmpty(fields),
  listQuery: z.object({
    status: z.enum(WATCH_STATUSES).optional(),
    type: z.enum(WATCH_TYPES).optional(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    q: searchText,
    limit: z.coerce.number().int().min(1).max(2000).optional(),
  }),
  sort: (q) => q.status === 'WATCHED' ? { watchedOn: -1, createdAt: -1 } : { createdAt: -1 },
  buildFilter: (q) => combine(
    q.status ? { status: q.status } : {},
    q.type ? { type: q.type } : {},
    q.month ? { watchedOn: new RegExp(`^${q.month}-`) } : {},
    q.q ? textFilter(q.q, ['title', 'notes', 'review', 'platform']) : {},
  ),
  beforeCreate: (data) => prepare(data, null),
  beforeUpdate: (_id, patch, existing) => prepare(patch, existing),
};

export function watchExtrasRouter() {
  const router = Router();
  router.get('/:id/seasons', validate({ params:idParams }), async (_req, res) => {
    const item = await WatchEntry.findById(res.locals.params.id).lean();
    if (item?.type !== 'SERIES') throw Errors.notFound('Series');
    const rows = await WatchEntry.find(sameTitle(item)).collation({ locale:'en', strength:2 })
      .sort({ season:1, watchedOn:1 }).select('season episodes progress watchedOn rating rewatch status -_id').lean();
    sendOk(res, rows);
  });
  // Personal artwork is served only to the signed-in owner. Lists omit image bytes.
  router.get('/:id/cover', validate({ params:idParams }), async (_req, res) => {
    const row = await WatchEntry.findById(res.locals.params.id).select('cover').lean();
    if (!row?.cover) throw Errors.notFound('Poster');
    res.type('image/jpeg').send(Buffer.from(row.cover, 'base64'));
  });
  return router;
}

