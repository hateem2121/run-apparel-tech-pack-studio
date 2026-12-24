import { z } from 'zod';

/**
 * Factory comments (gap list item 9). Two routes, both chosen by Hateem on 29 Nov 2026: a comment file
 * typed in the offline reading copy and imported here, and factory accounts for when the studio is hosted.
 * Factory-facing text stays in English.
 */

const FACTORY_COMMENT_FILE_FORMAT = 'run-apparel-factory-comments-v1' as const;

/** The file the reading copy saves. Treated as untrusted input and checked field by field. */
export const FactoryCommentFileSchema = z.object({
  format: z.literal(FACTORY_COMMENT_FILE_FORMAT),
  styleCode: z.string().max(48),
  revisionLabel: z.string().max(40).default(''),
  readingCopyGeneratedAt: z.string().max(40).default(''),
  author: z.string().trim().min(1).max(120),
  factory: z.string().trim().max(140).default(''),
  savedAt: z.string().max(40).default(''),
  comments: z
    .array(
      z.object({
        about: z.string().trim().max(160).default('General'),
        text: z.string().trim().min(1).max(2000),
      }),
    )
    .min(1)
    .max(200),
});
export type FactoryCommentFile = z.infer<typeof FactoryCommentFileSchema>;

export const FactoryCommentMentionSchema = z.object({
  userId: z.string().min(1).max(120).optional(),
  displayName: z.string().trim().min(1).max(120),
  handle: z.string().trim().min(1).max(80),
});
export type FactoryCommentMention = z.infer<typeof FactoryCommentMentionSchema>;

const FactoryCommentReplySchema = z.object({
  id: z.string().min(1),
  authorUserId: z.string().min(1),
  authorName: z.string().max(120),
  authorRole: z.enum(['customer', 'staff', 'admin', 'factory']),
  organizationName: z.string().max(140).default(''),
  text: z.string().trim().min(1).max(2000),
  mentions: z.array(FactoryCommentMentionSchema).max(20).default([]),
  createdAt: z.string(),
});
export type FactoryCommentReply = z.infer<typeof FactoryCommentReplySchema>;

export const FactoryCommentSchema = z.object({
  id: z.string().min(1),
  source: z.enum(['reading_copy_file', 'factory_account', 'guest_link']),
  author: z.string().max(120),
  factory: z.string().max(140).default(''),
  /** For comments from factory accounts: the factory workspace, written by the server. */
  factoryOrganizationId: z.string().optional(),
  /** For comments from guest share links: the guest link ID, written by the server. */
  guestLinkId: z.string().optional(),
  about: z.string().max(160).default('General'),
  pomId: z.string().optional(),
  text: z.string().max(2000),
  /** Optional structured @mentions attached to the opening comment. */
  mentions: z.array(FactoryCommentMentionSchema).max(20).optional(),
  /** The pack version the factory was reading. */
  revisionLabel: z.string().max(40).default(''),
  /** Stamped by the server when the comment enters the studio. */
  receivedAt: z.string(),
  receivedByUserId: z.string(),
  status: z.enum(['open', 'answered', 'resolved']).default('open'),
  /** Legacy single flat reply field — preserved for backward compatibility. */
  response: z.string().max(1000).default(''),
  respondedByUserId: z.string().optional(),
  respondedByName: z.string().optional(),
  respondedAt: z.string().optional(),
  /** Append-only multi-turn threaded replies stamped by the server. */
  replies: z.array(FactoryCommentReplySchema).max(200).optional(),
});
export type FactoryComment = z.infer<typeof FactoryCommentSchema>;
