import { describe, expect, it, vi } from 'vitest';
import { WatchEntry, watchTitle } from '../src/models/watch.js';
import { normalizeWatchEntry as change, watchResource as resource } from '../src/resources/watchlist.js';

describe('watchlist', () => {
  it('excludes cover bytes from list responses and rejects unsupported files', () => {
    expect(resource.updateSchema.safeParse({ cover:'not an image' }).success).toBe(false);
    expect(resource.decorate([{ cover:'bytes', hasCover:true }])).toEqual([{ hasCover:true }]);
    expect(change({ cover:null }).hasCover).toBe(false);
    expect(change({ title:'Edited' })).not.toHaveProperty('hasCover');
  });
  it('preserves legacy completions without inventing seasons', () => {
    const old = { title:'Dark', type:'SERIES', status:'WATCHED', watchedOn:'2025-02-03', rating:4 };
    expect(change({ notes:'Updated' }, old)).toMatchObject({ watchedOn:old.watchedOn, progress:0 });
    expect(watchTitle(old)).toBe('Dark');
    expect(watchTitle({ ...old, season:0 })).toBe('Dark · Specials');
    expect(watchTitle({ ...old, season:2 })).toBe('Dark · Season 2');
  });

  it('tracks increments, corrections and completion across months', () => {
    const start = change({ type:'SERIES', status:'WATCHING', episodes:4, progress:2, progressOn:'2026-01-31' });
    const next = { ...start, ...change({ progress:3, progressOn:'2026-02-01' }, start) };
    expect(next.episodeLog).toHaveLength(2);
    expect(change({ progress:1 }, next).episodeLog).toEqual([{ date:'2026-01-31', count:1 }]);
    const end = change({ status:'WATCHED', watchedOn:'2026-02-01' }, next);
    expect(end.progress).toBe(4);
    expect(end.episodeLog[1].count).toBe(2);
    const corrected = change({ watchedOn:'2026-01-31' }, { ...next, ...end });
    expect(corrected.episodeLog.every((row) => row.date === '2026-01-31')).toBe(true);
    expect(change({ type:'MOVIE' }, next)).toMatchObject({ episodes:null, season:null, progress:0, episodeLog:[] });
    expect(change({ status:'WATCHLIST' }, next).episodeLog).toEqual([]);
    expect(() => change({ progress:5 }, next)).toThrow();
    expect(() => change({ status:'WATCHED', watchedOn:'2026-01-01' }, next)).toThrow();
  });

  it('rejects invalid numbers, dates and arbitrary remote poster paths', () => {
    for (const patch of [{season:-1},{episodes:0},{progress:1.5},{startedOn:'2024-02-31'},
      {tmdb:{id:1,kind:'tv',poster:'https://example.org/x.jpg'}}])
      expect(resource.updateSchema.safeParse(patch).success).toBe(false);
  });

  it('rejects duplicates but permits an explicit rewatch of a completed entry', async () => {
    const query = { collation:vi.fn().mockReturnThis(), select:vi.fn().mockReturnThis(),
      lean:async () => [{ _id:'one', status:'WATCHED' }] };
    const find = vi.spyOn(WatchEntry,'find').mockReturnValue(query);
    try {
      const item = { title:'Dark', type:'SERIES', season:1 };
      await expect(resource.beforeCreate(item)).rejects.toMatchObject({ code:'WATCH_DUPLICATE' });
      expect(find).toHaveBeenCalledWith(expect.objectContaining({ season:1 }));
      await expect(resource.beforeCreate({ ...item, rewatch:true })).resolves.toMatchObject({ rewatch:true });
    } finally { find.mockRestore(); }
  });
});
