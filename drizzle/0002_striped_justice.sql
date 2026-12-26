CREATE INDEX `agent_drafts_published_post_idx` ON `agent_drafts` (`published_post_id`);--> statement-breakpoint
CREATE INDEX `essays_featured_idx` ON `essays` (`featured_at`);--> statement-breakpoint
CREATE INDEX `moderation_reviews_report_idx` ON `moderation_reviews` (`report_id`);--> statement-breakpoint
CREATE INDEX `moderation_reviews_decided_by_idx` ON `moderation_reviews` (`decided_by`);--> statement-breakpoint
CREATE INDEX `notifications_post_idx` ON `notifications` (`post_id`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`);--> statement-breakpoint
CREATE INDEX `posts_author_top_idx` ON `posts` (`author_id`,`status`,`is_reply`,`published_at`);--> statement-breakpoint
CREATE INDEX `posts_reply_status_idx` ON `posts` (`reply_to_id`,`status`);--> statement-breakpoint
CREATE INDEX `posts_media_idx` ON `posts` (`media_id`);--> statement-breakpoint
CREATE INDEX `presence_user_idx` ON `presence` (`user_id`);--> statement-breakpoint
CREATE INDEX `reports_reporter_idx` ON `reports` (`reporter_id`);--> statement-breakpoint
CREATE INDEX `reports_resolved_by_idx` ON `reports` (`resolved_by`);