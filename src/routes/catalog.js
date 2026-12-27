import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';
import { sendOk } from '../utils/response.js';
import { metadata } from '../resources/watchlist.js';

const search = z.object({ q:z.string().trim().min(1).max(120) });
const detail = z.object({ kind:z.enum(['movie','tv']), id:z.coerce.number().int().positive() });
const unavailable = () => new AppError(503, 'CATALOG_OFFLINE', 'TMDB is unavailable. Try again later or enter the title manually.');

async function request(path, token) {
  if (!token) throw new AppError(503, 'CATALOG_DISABLED', 'TMDB is not configured. Manual entry is available.');
  try {
    const options = {
      headers: { Authorization: 'Bearer ' + token, Accept:'application/json' },
      signal: AbortSignal.timeout(8000), redirect:'error',
    };
    // Retry an interrupted GET within the original deadline, never a provider rejection.
    const get = () => fetch('https://api.themoviedb.org/3/' + path, options);
    const response = await get().catch((error) => {
      if (!['ECONNRESET', 'UND_ERR_SOCKET'].includes(error.cause?.code)) throw error;
      return get();
    });
    if (response.status === 401 || response.status === 403)
      throw new AppError(503, 'CATALOG_AUTH', 'Check the TMDB read token on the server.');
    if (!response.ok) throw unavailable();
    return await response.json();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unavailable();
  }
}

const image = (path) => /^\/[\w-]{1,128}\.(jpg|png|webp)$/i.test(path) ? path : null;
function summary(row, kind) {
  return {
    title: (row.title || row.name || '').slice(0,240),
    tmdb: metadata.parse({
      id:row.id, kind, year:Number((row.release_date || row.first_air_date)?.slice(0,4)) || null,
      language:row.original_language, poster:image(row.poster_path),
      score:row.vote_average ? Math.round(row.vote_average * 10) / 10 : null,
    }),
  };
}

export function catalogRouter(token = env.tmdbToken) {
  const router = Router();
  router.get('/search', validate({ query:search }), async (_req, res) => {
    const data = await request('search/multi?' + new URLSearchParams({ query:res.locals.query.q, include_adult:'false' }), token);
    const matches = data.results.filter((row) => !row.adult && ['tv','movie'].includes(row.media_type))
      .slice(0,10).map((row) => summary(row, row.media_type));
    sendOk(res, matches);
  });
  router.get('/:kind/:id', validate({ params:detail }), async (_req, res) => {
    const { kind, id } = res.locals.params;
    const row = await request(kind + '/' + id, token);
    const result = summary(row, kind);
    result.tmdb = metadata.parse({
      ...result.tmdb, genres:(row.genres ?? []).map((g) => g.name),
      overview:row.overview?.slice(0,4000), seasons:row.number_of_seasons,
    });
    result.runtime = row.runtime || row.episode_run_time?.[0] || row.last_episode_to_air?.runtime || null;
    result.seasons = (row.seasons ?? []).map((s) => ({
      season:s.season_number, episodes:s.episode_count || null, poster:image(s.poster_path),
      name:s.name, airDate:s.air_date,
    }));
    sendOk(res, result);
  });
  return router;
}
