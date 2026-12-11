import type { Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { ActivitiesUpSchema, ChallengersUpSchema, DeviceUpSchema, DistanceRankUpSchema, FeedScrubUpSchema, InboxUpSchema, MediaUpSchema, ProfileImageUpSchema, ProfileUpSchema, RankUpSchema, PlanUpSchema, PostsUpSchema, StateUpSchema, StreakConfigUpSchema, StreakLeadersUpSchema, StreakUpSchema, SyncBodySchema, WalkUpSchema, WatchNamesUpSchema } from '../schemas/index.js';
import type { AuthInfo } from './auth.js';

// The unified sync call (docs/data/sync.md). The envelope is checked by the route; each section is checked here, by the section itself, so that one bad section does not refuse the others.
// (This is the one place in `types` with a little code: the services may not import the schemas, and a section must check its own part.)
export type SyncBody = Static<typeof SyncBodySchema>;
export type WalkUp = Static<typeof WalkUpSchema>;
export type InboxUp = Static<typeof InboxUpSchema>;
export const isInboxUp = (value: unknown): value is InboxUp => Value.Check(InboxUpSchema, value);
export type StateUp = Static<typeof StateUpSchema>;
export const isStateUp = (value: unknown): value is StateUp => Value.Check(StateUpSchema, value);
export type RankUp = Static<typeof RankUpSchema>;
export const isRankUp = (value: unknown): value is RankUp => Value.Check(RankUpSchema, value);
export type ChallengersUp = Static<typeof ChallengersUpSchema>;
export const isChallengersUp = (value: unknown): value is ChallengersUp => Value.Check(ChallengersUpSchema, value);
export type WatchNamesUp = Static<typeof WatchNamesUpSchema>;
export const isWatchNamesUp = (value: unknown): value is WatchNamesUp => Value.Check(WatchNamesUpSchema, value);
export type StreakUp = Static<typeof StreakUpSchema>;
export const isStreakUp = (value: unknown): value is StreakUp => Value.Check(StreakUpSchema, value);
export type DistanceRankUp = Static<typeof DistanceRankUpSchema>;
export const isDistanceRankUp = (value: unknown): value is DistanceRankUp => Value.Check(DistanceRankUpSchema, value);
export type PlanUp = Static<typeof PlanUpSchema>;
export const isPlanUp = (value: unknown): value is PlanUp => Value.Check(PlanUpSchema, value);
export type StreakConfigUp = Static<typeof StreakConfigUpSchema>;
export const isStreakConfigUp = (value: unknown): value is StreakConfigUp => Value.Check(StreakConfigUpSchema, value);
export type StreakLeadersUp = Static<typeof StreakLeadersUpSchema>;
export const isStreakLeadersUp = (value: unknown): value is StreakLeadersUp => Value.Check(StreakLeadersUpSchema, value);
export type FeedScrubUp = Static<typeof FeedScrubUpSchema>;
export const isFeedScrubUp = (value: unknown): value is FeedScrubUp => Value.Check(FeedScrubUpSchema, value);
export type ProfileUp = Static<typeof ProfileUpSchema>;
export const isProfileUp = (value: unknown): value is ProfileUp => Value.Check(ProfileUpSchema, value);
export type DeviceUp = Static<typeof DeviceUpSchema>;
export const isDeviceUp = (value: unknown): value is DeviceUp => Value.Check(DeviceUpSchema, value);
export type ProfileImageUp = Static<typeof ProfileImageUpSchema>;
export const isProfileImageUp = (value: unknown): value is ProfileImageUp => Value.Check(ProfileImageUpSchema, value);
export type MediaUp = Static<typeof MediaUpSchema>;
export const isMediaUp = (value: unknown): value is MediaUp => Value.Check(MediaUpSchema, value);
export type PostsUp = Static<typeof PostsUpSchema>;
export const isPostsUp = (value: unknown): value is PostsUp => Value.Check(PostsUpSchema, value);
export type ActivitiesUp = Static<typeof ActivitiesUpSchema>;
export const isActivitiesUp = (value: unknown): value is ActivitiesUp => Value.Check(ActivitiesUpSchema, value);
export const isWalkUp = (value: unknown): value is WalkUp => Value.Check(WalkUpSchema, value);

/** A section's answer: `ok`, and when it failed a `code` (an `ErrorCode`, or `UNHANDLED`). A section may add its own detail (the walk section says what became of `history` and `today`). */
export type SectionResult = { ok: boolean; code?: string; [detail: string]: unknown };
/** Who a sync call is for: the user, and the token's device (an activity records which device sent it). */
export type SyncContext = { userid: string; auth: AuthInfo; ip: string | undefined };
export type SyncReply = { results: Record<string, SectionResult>; down: Record<string, unknown>; more: boolean };
