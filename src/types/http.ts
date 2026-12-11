import type { Static } from '@sinclair/typebox';
import type { RedeemBodySchema, PurchaseIosBodySchema, PurchaseAndroidBodySchema, PlayNotificationBodySchema, AppStoreNotificationBodySchema, StateQuerySchema, DeleteCodeBodySchema, LoginBodySchema, ProfileBodySchema, UserFeedQuerySchema, UserIdParamsSchema, WeatherBodySchema, PostContentSchema, PostsQuerySchema, PutPostBodySchema } from '../schemas/index.js';
import type { WalkHistoryBodySchema, WalkTodayBodySchema } from '../schemas/index.js';
import type { DeviceInfoSchema, InstallBodySchema, WatchTokenBodySchema } from '../schemas/index.js';
import type { ActivityIdParamsSchema, BatchBodySchema, DevLoginBodySchema, FeedQuerySchema, CommitBodySchema, ProfileCommitBodySchema, ProfileImageParamsSchema, ProfilePresignBodySchema, LogoutBodySchema, MediaParamsSchema, PresignBodySchema, RefreshBodySchema, RestoreActivitiesQuerySchema, RestoreSnapshotQuerySchema, RestoreQuerySchema, WearableRestoreQuerySchema, LocationBodySchema } from '../schemas/index.js';

// Request bodies, queries and params come from the schemas (src/schemas): one definition for the check and the type.
export type WalkTodayBody = Static<typeof WalkTodayBodySchema>;
export type WalkHistoryBody = Static<typeof WalkHistoryBodySchema>;
export type RefreshBody = Static<typeof RefreshBodySchema>;
export type LogoutBody = Static<typeof LogoutBodySchema>;
export type DevLoginBody = Static<typeof DevLoginBodySchema>;
export type BatchBody = Static<typeof BatchBodySchema>;
export type ActivityIdParams = Static<typeof ActivityIdParamsSchema>;
export type LocationBody = Static<typeof LocationBodySchema>;
export type RestoreQuery = Static<typeof RestoreQuerySchema>;
export type PresignBody = Static<typeof PresignBodySchema>;
export type CommitBody = Static<typeof CommitBodySchema>;
export type ProfilePresignBody = Static<typeof ProfilePresignBodySchema>;
export type ProfileCommitBody = Static<typeof ProfileCommitBodySchema>;
export type ProfileImageParams = Static<typeof ProfileImageParamsSchema>;
export type MediaParams = Static<typeof MediaParamsSchema>;
export type PostContent = Static<typeof PostContentSchema>;
export type PutPostBody = Static<typeof PutPostBodySchema>;
export type PostsQuery = Static<typeof PostsQuerySchema>;
export type FeedQuery = Static<typeof FeedQuerySchema>;
export type StateQuery = Static<typeof StateQuerySchema>;
export type RedeemBody = Static<typeof RedeemBodySchema>;
export type PurchaseIosBody = Static<typeof PurchaseIosBodySchema>;
export type PurchaseAndroidBody = Static<typeof PurchaseAndroidBodySchema>;
export type PlayNotificationBody = Static<typeof PlayNotificationBodySchema>;
export type AppStoreNotificationBody = Static<typeof AppStoreNotificationBodySchema>;
export type RestoreSnapshotQuery = Static<typeof RestoreSnapshotQuerySchema>;
export type RestoreActivitiesQuery = Static<typeof RestoreActivitiesQuerySchema>;
export type WearableRestoreQuery = Static<typeof WearableRestoreQuerySchema>;

// Replies.
export interface DevLoginResponse {
  accessToken: string;
  refreshToken: string;
  userid: string;
  downloadid: string;
}

/** The answer to `POST /auth/watch-token`: the watch's tokens, and the name of its model when the server knows the identifier it gave ("Apple Watch Ultra 2"). The phone keeps the name; it never goes on to the watch. */
export interface WatchTokenResponse extends DevLoginResponse {
  modelName?: string;
}

export interface LoginResponse extends DevLoginResponse {
  email: string | null;
  /** From the provider, to start the profile's name with (Apple: only on the first sign-in, as the app sent it). */
  givenName: string | null;
  familyName: string | null;
  /** The first-run journey: `SETUP_DONE` (4) is finished, so the app restores; else it reads the profile and goes on from there (docs/data/api.md section 1b). */
  stage: number;
}

export interface LogoutResponse {
  revoked: number;
}

export interface AckResponse {
  acked: string[];
}

/** The place as saved, with the country's name from the server's list. `state` is null where there is none. */
export interface LocationResponse {
  lat: number;
  lon: number;
  city: string;
  state: string | null;
  iso: string;
  country: string;
}

export type WeatherBody = Static<typeof WeatherBodySchema>;
export type UserIdParams = Static<typeof UserIdParamsSchema>;
export type UserFeedQuery = Static<typeof UserFeedQuerySchema>;
export type ProfileBody = Static<typeof ProfileBodySchema>;
export type LoginBody = Static<typeof LoginBodySchema>;
export type DeviceInfo = Static<typeof DeviceInfoSchema>;
export type InstallBody = Static<typeof InstallBodySchema>;
export type WatchTokenBody = Static<typeof WatchTokenBodySchema>;
export type DeleteCodeBody = Static<typeof DeleteCodeBodySchema>;
