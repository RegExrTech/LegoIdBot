/**
 * RedditPort implementation backed by Devvit's Reddit API client (`@devvit/web/server`).
 */

import { reddit } from '@devvit/web/server';

import type { CommentData, PostData, RedditPort } from '../core/services';
import { commentFullname, errorMessage, postFullname } from '../core/util';

type CommentId = Parameters<typeof reddit.getCommentById>[0];
type PostId = Parameters<typeof reddit.getPostById>[0];
type ThingId = Parameters<typeof reddit.submitComment>[0]['id'];

function isNotFound(error: unknown): boolean {
  return /not.?found|404|does ?n[o']t exist/i.test(errorMessage(error));
}

export class DevvitRedditPort implements RedditPort {
  async getAppUsername(): Promise<string> {
    const user = await reddit.getAppUser();
    if (!user) {
      throw new Error('getAppUser() returned no user');
    }
    return user.username.toLowerCase();
  }

  async getCurrentUsername(): Promise<string | undefined> {
    try {
      return (await reddit.getCurrentUsername())?.toLowerCase();
    } catch {
      return undefined;
    }
  }

  async getModerators(subredditName: string): Promise<string[]> {
    const moderators = await reddit.getModerators({ subredditName }).all();
    return moderators.map((user) => user.username.toLowerCase());
  }

  async getComment(id: string): Promise<CommentData | undefined> {
    try {
      const comment = await reddit.getCommentById(commentFullname(id) as CommentId);
      return {
        id: comment.id,
        authorName: comment.authorName || '[deleted]',
        body: comment.body ?? '',
        removed: comment.removed,
        spam: comment.spam,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async getPost(id: string): Promise<PostData | undefined> {
    try {
      const post = await reddit.getPostById(postFullname(id) as PostId);
      return {
        id: post.id,
        authorName: post.authorName || '[deleted]',
        title: post.title ?? '',
        body: post.body ?? '',
        removed: post.removed,
        spam: post.spam,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async reply(parentId: string, text: string): Promise<void> {
    await reddit.submitComment({
      id: parentId as ThingId,
      text,
      runAs: 'APP',
    });
  }
}
