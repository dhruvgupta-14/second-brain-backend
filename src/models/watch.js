import { model, Schema } from 'mongoose';
import { baseOptions, calendarDay } from './common.js';

export const WATCH_TYPES = ['MOVIE', 'SERIES', 'STANDUP', 'DOCUMENTARY', 'OTHER'];
export const WATCH_STATUSES = ['WATCHLIST', 'WATCHING', 'WATCHED'];

export function watchTitle(item) {
  return item.type === 'SERIES' && item.season != null
    ? item.title + ' · ' + (item.season === 0 ? 'Specials' : 'Season ' + item.season)
    : item.title;
}

const watchEntrySchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 240 },
    type: { type: String, enum: WATCH_TYPES, default: 'MOVIE' },
    status: { type: String, enum: WATCH_STATUSES, default: 'WATCHLIST' },
    watchedOn: calendarDay,
    startedOn: calendarDay,
    season: { type: Number, min: 0, default: null },
    episodes: { type: Number, min: 1, default: null },
    progress: { type: Number, min: 0, default: 0 },
    episodeLog: { type: [new Schema({ date: calendarDay, count: Number }, { _id: false })], default: undefined },
    runtime: { type: Number, min: 1, default: null },
    platform: String,
    favorite: Boolean,
    review: String,
    rewatch: Boolean,
    hasCover: Boolean,
    cover: { type:String, select:false, maxlength:160000 },
    tmdb: {
      type: new Schema({
        id: Number, kind: String, poster: String, seasonPoster: String, year: Number,
        language: String, genres: [String], overview: String, score: Number, seasons: Number, seasonYear: Number,
      }, { _id: false }),
      default: null,
    },
    rating: { type: Number, default: null, min: 1, max: 5 },
    notes: { type: String, default: null, maxlength: 10_000 },
  },
  baseOptions,
);
watchEntrySchema.index({ status: 1, watchedOn: -1, createdAt: -1 });
watchEntrySchema.index({ title: 1 });
export const WatchEntry = model('WatchEntry', watchEntrySchema);
