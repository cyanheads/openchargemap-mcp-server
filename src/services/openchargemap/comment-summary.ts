/**
 * @fileoverview Summarize a verbose station's comment list without retaining bodies or authors.
 * @module services/openchargemap/comment-summary
 */
import { z } from '@cyanheads/mcp-ts-core';
import type { RawPoi, RawUserComment } from './types.js';

/** A null count means the batch could not establish whether the station has any comments. */
export interface CommentSummary {
  commentCount: number | null;
  latestCheckinStatus: string | null;
  latestCommentDate: string | null;
}

const timestamp = z.iso.datetime({ offset: true });

/** Only an explicit null or empty list in a matched verbose record establishes zero. */
export function commentSummary(comments: RawPoi['UserComments']): CommentSummary {
  const unknown: CommentSummary = {
    commentCount: null,
    latestCommentDate: null,
    latestCheckinStatus: null,
  };
  if (comments === null) return { ...unknown, commentCount: 0 };
  if (!Array.isArray(comments)) return unknown;
  let newest: RawUserComment | undefined;
  let newestMs = Number.NEGATIVE_INFINITY;
  let newestFraction = '';
  for (const comment of comments) {
    if (!comment || typeof comment !== 'object' || Array.isArray(comment)) {
      return unknown;
    }
    // Date.parse alone accepts impossible calendar dates and timezone-less local times.
    const date = timestamp.safeParse(comment.DateCreated);
    if (!date.success) continue;
    const instantMs = Date.parse(date.data);
    // Date.parse discards sub-millisecond precision. Trim trailing zeroes so equal instants tie.
    const fraction = /\.(\d*[1-9])/.exec(date.data)?.[1] ?? '';
    if (instantMs > newestMs || (instantMs === newestMs && fraction > newestFraction)) {
      newestFraction = fraction;
      newestMs = instantMs;
      newest = comment;
    }
  }
  const title = newest?.CheckinStatusType?.Title;
  return {
    commentCount: comments.length,
    latestCommentDate: newest?.DateCreated ?? null,
    latestCheckinStatus: typeof title === 'string' && title.trim() ? title : null,
  };
}
