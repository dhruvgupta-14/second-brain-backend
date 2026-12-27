import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { catalogRouter } from '../src/routes/catalog.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const app = (token = 'test-token') => express().use(catalogRouter(token)).use(errorHandler);
const mock = (data) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
afterEach(() => vi.unstubAllGlobals());

describe('catalog', () => {
  it('retries a reset connection once', async () => {
    mock({results:[]});
    fetch.mockRejectedValueOnce({ cause:{ code:'ECONNRESET' } });
    await request(app()).get('/search?q=test').expect(200);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('encodes queries, omits people and keeps the credential out of responses', async () => {
    mock({results:[{id:3,media_type:'person'}, {id:4,name:'A & B',media_type:'tv',poster_path:'/abc.jpg'}]});
    const r = await request(app()).get('/search?q=A%20%26%20B').expect(200);
    expect(r.body.data).toHaveLength(1);
    expect(r.text).not.toContain('test-token');
    expect(fetch.mock.calls[0][0]).toContain('query=A+%26+B&include_adult=false');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer test-token');
  });
  it('returns season-specific images, episode counts and a runtime estimate', async () => {
    mock({id:4,name:'Series',seasons:[{season_number:0,episode_count:3,poster_path:'/p.jpg'}],episode_run_time:[43]});
    const r = await request(app()).get('/tv/4').expect(200);
    expect(r.body.data).toMatchObject({runtime:43,seasons:[{season:0,poster:'/p.jpg',episodes:3}]});
  });
  it('rejects invalid paths, missing tokens and provider failures safely', async () => {
    mock({});
    await request(app()).get('/other/2').expect(400);
    await request(app('')).get('/movie/1').expect(503);
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRejectedValue(new Error('private'));
    const r = await request(app()).get('/tv/3').expect(503);
    expect(r.text).not.toContain('private');
  });
});
